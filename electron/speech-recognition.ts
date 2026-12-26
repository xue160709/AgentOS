/**
 * macOS Apple Speech helper process manager.
 * Spawns the Swift helper and translates its NDJSON protocol into Electron IPC events.
 */

import { app, BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import net, { type Server, type Socket } from 'node:net'
import path from 'node:path'
import { DESKTOP_EVENT_CHANNELS } from '../src/desktop-seam'
import type {
  SpeechRecognitionConsumer,
  SpeechRecognitionCommandResult,
  SpeechRecognitionEvent,
  SpeechRecognitionSnapshot,
  SpeechRecognitionStatus,
} from '../src/desktop-types'

type SpeechStartOptions = {
  locale?: string
  requiresOnDevice?: boolean
  consumer?: SpeechRecognitionConsumer
}

type HelperEvent = {
  type?: unknown
  status?: unknown
  text?: unknown
  code?: unknown
  message?: unknown
  locale?: unknown
  supportsOnDevice?: unknown
  requiresOnDevice?: unknown
  generation?: unknown
}

const HELPER_APP_NAME = 'AgentOS Speech Helper.app'
const HELPER_DEV_APP_PATH = path.join('native', 'speech-cli', 'build', HELPER_APP_NAME)
const HELPER_PACKAGED_APP_PATH = path.join('speech', HELPER_APP_NAME)
const SPEECH_STATUSES = new Set<SpeechRecognitionStatus>([
  'unsupported',
  'idle',
  'starting',
  'requesting_permission',
  'listening',
  'transcribing',
  'error',
])

type HelperSession = {
  process: ChildProcess
  server: Server
  socket: Socket
  socketPath: string
  closed: boolean
}

export class MacSpeechRecognitionService {
  private helper: HelperSession | null = null
  private stdoutBuffer = ''
  private status: SpeechRecognitionStatus = process.platform === 'darwin' ? 'idle' : 'unsupported'
  private generation = 0
  private activeConsumerWindowId: number | null = null
  private activeConsumer: SpeechRecognitionConsumer | null = null

  private launching?: Promise<HelperSession>
  private disposed = false
  private captureStarted = false
  private finalReceived = false
  private stopTimer?: ReturnType<typeof setTimeout>
  private cancellation?: { done: (result: SpeechRecognitionCommandResult) => void; promise: Promise<SpeechRecognitionCommandResult> }
  private commandCapture?: {
    id: string
    owner: number
    generation: number
    ready?: (accepted: boolean) => void
    finalized: boolean
    finalText?: string
  }

  constructor(private readonly notifyMain?: (captureId: string) => boolean) {}

  // 只让主窗口的 Provider 记录界面版本。命令窗与原生助手都不提供目标或版本。
  private prepareVoiceCapture(owner: number, generation: number) {
    this.invalidateVoiceCapture()
    const id = randomUUID()
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => this.acknowledgeVoiceCapture(id, false), 3000)
      const ready = (accepted: boolean) => {
        clearTimeout(timer)
        resolve(accepted)
      }
      this.commandCapture = { id, owner, generation, ready, finalized: false }
      if (!this.notifyMain?.(id)) this.acknowledgeVoiceCapture(id, false)
    })
  }

  acknowledgeVoiceCapture(id: string, accepted: boolean) {
    const capture = this.commandCapture
    if (!capture?.ready || capture.id !== id) return false
    capture.ready(accepted)
    capture.ready = undefined
    if (!accepted) this.commandCapture = undefined
    return true
  }

  revokeCommandContext() {
    if (!this.commandCapture) return
    this.invalidateVoiceCapture()
    if (this.activeConsumer !== 'voice-command') return
    this.emitError('voice_context_lost', '主窗口已隐藏或重载，请重新录音。')
    void this.cancelOwned()
  }

  private invalidateVoiceCapture() {
    this.commandCapture?.ready?.(false)
    this.commandCapture = undefined
  }

  // 只有原始听写可用导航纠错。编辑后的命令继续按用户提交的字面值处理。
  isOriginalVoiceFinal(owner: number, id: string | undefined, text: string, transcriptEdited?: true) {
    const capture = this.commandCapture
    if (!capture?.finalized || capture.owner !== owner || capture.id !== id) return false
    // 只撤销原文资格，保留 capture 的归属校验和单次消费。
    if (transcriptEdited) capture.finalText = undefined
    return capture.finalText !== undefined && capture.finalText === text
  }

  // 终稿可以编辑，归属只消费一次。即使录音已回到 idle，关窗仍会吊销它。
  consumeVoiceCapture(owner: number, id: string) {
    const capture = this.commandCapture
    if (!capture?.finalized || capture.owner !== owner || capture.id !== id) return false
    this.commandCapture = undefined
    return true
  }

  get occupied() { return this.activeConsumerWindowId !== null }

  getSnapshot(targetWindow?: BrowserWindow | null): SpeechRecognitionSnapshot {
    return {
      supported: process.platform === 'darwin',
      status: this.activeConsumerWindowId && targetWindow?.id !== this.activeConsumerWindowId ? 'idle' : this.status,
      generation: this.generation,
    }
  }

  async start(target: BrowserWindow | null, options: SpeechStartOptions = {}): Promise<SpeechRecognitionCommandResult> {
    if (process.platform !== 'darwin') {
      return { ok: false, status: 'unsupported', message: 'Apple Speech recognition is only available on macOS.' }
    }
    if (this.disposed || !target || target.isDestroyed() || !target.isVisible()) {
      return { ok: false, status: 'idle', message: '语音输入窗口不可用。' }
    }
    if (this.activeConsumerWindowId !== null) {
      return {
        ok: false,
        status: this.getSnapshot(target).status,
        message: this.activeConsumer === 'voice-command' ? '请先结束命令窗口的录音。' : '请先结束主窗口的录音。',
        generation: this.generation,
      }
    }

    // 先占用窗口和代次，再等待原生助手；期间关窗或取消必须使启动失效。
    this.activeConsumerWindowId = target.id
    this.activeConsumer = options.consumer ?? 'composer'
    const generation = ++this.generation
    this.finalReceived = false
    this.emitStatus('starting')
    try {
      if (this.activeConsumer === 'voice-command') {
        const accepted = await this.prepareVoiceCapture(target.id, generation)
        if (!accepted || this.commandCapture?.generation !== generation || generation !== this.generation) {
          if (generation === this.generation) this.emitStatus('idle')
          return { ok: false, status: 'idle', message: '主窗口尚未就绪或录音已取消，请重试。', generation }
        }
      }
      const helper = await this.ensureChild()
      if (generation !== this.generation || this.activeConsumerWindowId !== target.id || this.disposed ||
          (this.activeConsumer === 'voice-command' && this.commandCapture?.generation !== generation) ||
          target.isDestroyed() || !target.isVisible()) {
        if (generation === this.generation) {
          if (this.commandCapture?.generation === generation) this.invalidateVoiceCapture()
          this.emitStatus('idle')
        }
        return { ok: false, status: 'idle', message: '录音已取消。', generation }
      }
      this.captureStarted = true
      this.writeCommand(helper, {
        command: 'start', generation,
        locale: typeof options.locale === 'string' ? options.locale : undefined,
        requiresOnDevice: options.requiresOnDevice !== false,
      })
      return { ok: true, status: this.status, generation }
    } catch {
      const message = '无法启动语音识别助手，请重试。'
      if (generation === this.generation) this.failSession('helper_start_failed', message)
      return { ok: false, status: 'error', message, generation }
    }
  }

  async stop(targetWindow: BrowserWindow | null): Promise<SpeechRecognitionCommandResult> {
    if (!this.isAuthorizedConsumer(targetWindow)) return this.notOwner()
    if (this.cancellation) return this.cancellation.promise
    if (!this.captureStarted || this.status === 'requesting_permission' || this.status === 'starting') {
      return this.cancelOwned()
    }
    if (this.helper && this.status === 'listening') {
      this.emitStatus('transcribing')
      this.armTimeout(12_000)
      try {
        this.writeCommand(this.helper, { command: 'stop' })
      } catch {
        return this.failSession('helper_stop_failed', '无法停止语音识别，请重试。')
      }
    }
    return { ok: true, status: this.status, generation: this.generation }
  }

  async cancel(targetWindow: BrowserWindow | null): Promise<SpeechRecognitionCommandResult> {
    if (targetWindow && this.commandCapture?.owner === targetWindow.id) {
      this.invalidateVoiceCapture()
      // 终稿可在空闲后清空。另一窗口此时可能已开始普通听写。
      if (this.activeConsumerWindowId !== targetWindow.id) return { ok: true, status: 'idle', generation: this.generation }
    }
    if (this.activeConsumerWindowId === null) return { ok: true, status: this.status, generation: this.generation }
    if (!this.isAuthorizedConsumer(targetWindow)) return this.notOwner()
    return this.cancelOwned()
  }

  releaseWindow(id: number) {
    if (this.commandCapture?.owner === id) this.invalidateVoiceCapture()
    if (this.activeConsumerWindowId === id) return this.cancelOwned()
  }

  private notOwner(): SpeechRecognitionCommandResult {
    return { ok: false, status: 'idle', message: '此窗口未在录音。', generation: this.generation }
  }

  private async cancelOwned(): Promise<SpeechRecognitionCommandResult> {
    if (this.cancellation) return this.cancellation.promise
    if (this.activeConsumer === 'voice-command') this.invalidateVoiceCapture()
    // Swift 取消时先推进代次，只有这个 idle 才能释放占用，旧 final 不投递。
    ++this.generation
    if (!this.captureStarted || !this.helper) {
      this.emitStatus('idle')
      return { ok: true, status: this.status, generation: this.generation }
    }
    let finish!: (result: SpeechRecognitionCommandResult) => void
    const promise = new Promise<SpeechRecognitionCommandResult>((done) => { finish = done })
    this.cancellation = { done: finish, promise }
    this.armTimeout(3000)
    try {
      this.writeCommand(this.helper, { command: 'cancel' })
    } catch {
      this.failSession('helper_cancel_failed', '录音连接中断，请检查麦克风状态。')
    }
    return promise
  }

  private armTimeout(ms: number) {
    clearTimeout(this.stopTimer)
    this.stopTimer = setTimeout(() => this.failSession('helper_timeout', '未收到停录回执，请检查麦克风状态。'), ms)
  }

  private resetOwner() {
    clearTimeout(this.stopTimer)
    this.activeConsumerWindowId = null
    this.activeConsumer = null
    this.captureStarted = false
    this.cancellation = undefined
  }

  private failSession(code: string, message: string): SpeechRecognitionCommandResult {
    const result = { ok: false, status: 'error', message, generation: this.generation } as const
    this.emitError(code, message)
    this.cancellation?.done(result)
    this.resetOwner()
    this.disconnectHelper()
    this.status = 'idle'
    return result
  }

  dispose() {
    this.invalidateVoiceCapture()
    this.disposed = true
    ++this.generation
    this.cancellation?.done(this.notOwner())
    this.resetOwner()
    this.disconnectHelper()
  }

  private disconnectHelper() {
    const helper = this.helper
    if (!helper) return
    this.helper = null
    this.stdoutBuffer = ''
    helper.closed = true
    // 断开套接字也会触发原生助手 shutdown，open -W 本身不是录音进程。
    if (helper.socket.writable) helper.socket.end('{"command":"quit"}\n')
    helper.socket.destroy()
    helper.server.close()
    this.cleanupSocketPath(helper.socketPath)
  }

  private async ensureChild(): Promise<HelperSession> {
    if (this.helper && !this.helper.socket.destroyed) return this.helper
    if (!this.launching) this.launching = this.connectChild().finally(() => { this.launching = undefined })
    return this.launching
  }

  private async connectChild(): Promise<HelperSession> {
    const helper = await launchHelperApp(await resolveHelperAppPath())
    this.attachHelper(helper)
    return helper
  }

  private attachHelper(helper: HelperSession) {
    this.helper = helper
    this.stdoutBuffer = ''
    const closeHelper = () => {
      if (this.helper !== helper || helper.closed) return
      if (this.activeConsumerWindowId !== null) {
        this.failSession('helper_exited', '语音识别助手已退出，请重新开始。')
      } else this.disconnectHelper()
    }
    helper.socket.setEncoding('utf8')
    helper.socket.on('data', (chunk) => {
      if (this.helper === helper) this.handleStdout(String(chunk))
    })
    helper.socket.on('error', closeHelper)
    helper.socket.on('close', closeHelper)
    helper.process.stderr?.resume()
    helper.process.on('error', closeHelper)
    helper.process.on('exit', closeHelper)
    if (this.disposed) this.disconnectHelper()
  }

  private handleStdout(chunk: string) {
    this.stdoutBuffer += chunk
    let newlineIndex = this.stdoutBuffer.indexOf('\n')
    while (newlineIndex >= 0) {
      const line = this.stdoutBuffer.slice(0, newlineIndex).trim()
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1)
      if (line) this.handleHelperLine(line)
      newlineIndex = this.stdoutBuffer.indexOf('\n')
    }
  }

  private handleHelperLine(line: string) {
    let payload: HelperEvent
    try {
      payload = JSON.parse(line) as HelperEvent
      if (!payload || typeof payload !== 'object' || typeof payload.type !== 'string') throw new Error()
    } catch {
      this.failSession('helper_bad_json', '语音识别助手返回了无效数据，请重新开始。')
      return
    }

    if (payload.type === 'ready' || this.activeConsumerWindowId === null) return
    if (normalizeGeneration(payload.generation) !== this.generation) return
    if (this.cancellation && !(payload.type === 'status' && payload.status === 'idle')) return
    if (this.status === 'error' && payload.type !== 'status') return
    if (!this.cancellation && (payload.type === 'partial' || payload.type === 'final') &&
        !this.resolveEventTarget()?.isVisible()) {
      void this.cancelOwned()
      return
    }

    if (payload.type === 'status') {
      const status = normalizeStatus(payload.status)
      if (!status) return
      this.emitStatus(status, payload)
      return
    }

    // 一个录音代次只交付首个终稿，重复回调不能把用户的编辑改回去。
    if ((payload.type === 'partial' || payload.type === 'final') && (this.finalReceived || !this.captureStarted)) return
    if (payload.type === 'partial' && typeof payload.text === 'string') {
      const generation = normalizeGeneration(payload.generation)
      if (generation !== undefined) this.generation = generation
      this.emit({ type: 'partial', text: payload.text, generation })
      return
    }

    if (payload.type === 'final' && typeof payload.text === 'string' && payload.text.trim()) {
      const generation = normalizeGeneration(payload.generation)
      if (generation !== undefined) this.generation = generation
      this.finalReceived = true
      const capture = this.activeConsumer === 'voice-command' ? this.commandCapture : undefined
      if (this.activeConsumer === 'voice-command' && (!capture || capture.generation !== generation)) return
      if (capture) {
        capture.finalized = true
        capture.finalText = payload.text
      }
      this.emit({ type: 'final', text: payload.text, generation, captureId: capture?.id })
      return
    }

    if (payload.type === 'error') {
      const code = typeof payload.code === 'string' ? payload.code : 'speech_error'
      const message = typeof payload.message === 'string' ? payload.message : 'Apple Speech recognition failed.'
      this.emitError(code, message, normalizeGeneration(payload.generation))
      // A healthy helper sends idle immediately after an error. If it goes
      // silent, release the owner instead of keeping the microphone locked.
      this.armTimeout(3000)
    }
  }

  private writeCommand(helper: HelperSession, command: Record<string, unknown>) {
    if (!helper.socket.writable) {
      throw new Error('Apple Speech helper is not writable.')
    }
    helper.socket.write(`${JSON.stringify(command)}\n`)
  }

  private emitStatus(status: SpeechRecognitionStatus, raw?: HelperEvent) {
    const generation = normalizeGeneration(raw?.generation)
    if (generation !== undefined) this.generation = generation
    this.status = status
    this.emit({
      type: 'status',
      status,
      locale: typeof raw?.locale === 'string' ? raw.locale : undefined,
      supportsOnDevice: typeof raw?.supportsOnDevice === 'boolean' ? raw.supportsOnDevice : undefined,
      requiresOnDevice: typeof raw?.requiresOnDevice === 'boolean' ? raw.requiresOnDevice : undefined,
      generation: generation ?? this.generation,
    })
    if (status === 'idle' || status === 'unsupported') {
      if (this.commandCapture?.generation === this.generation && !this.commandCapture.finalized) this.invalidateVoiceCapture()
      this.cancellation?.done({ ok: true, status, generation: this.generation })
      this.resetOwner()
    }
  }

  private emitError(code: string, message: string, generation?: number) {
    if (this.activeConsumer === 'voice-command') this.invalidateVoiceCapture()
    if (generation !== undefined) this.generation = generation
    this.status = 'error'
    console.warn('[speech-recognition]', { code, generation: this.generation })
    this.emit({ type: 'error', code, message, generation: generation ?? this.generation })
  }

  private emit(event: SpeechRecognitionEvent) {
    const target = this.resolveEventTarget()
    if (!target || target.isDestroyed()) return
    target.webContents.send(DESKTOP_EVENT_CHANNELS.onSpeechRecognitionEvent, event)
  }

  private resolveEventTarget(): BrowserWindow | null {
    if (this.activeConsumerWindowId) {
      const target = BrowserWindow.fromId(this.activeConsumerWindowId)
      if (target && !target.isDestroyed()) return target
    }
    return null
  }

  private isAuthorizedConsumer(targetWindow: BrowserWindow | null): boolean {
    return Boolean(targetWindow && !targetWindow.isDestroyed() && targetWindow.id === this.activeConsumerWindowId)
  }

  private cleanupSocketPath(socketPath: string) {
    void fs.rm(socketPath, { force: true }).catch(() => {
      /* The socket file may already be gone. */
    })
  }
}

async function resolveHelperAppPath(): Promise<string> {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, HELPER_PACKAGED_APP_PATH)]
    : [
        path.join(process.env.APP_ROOT ?? app.getAppPath(), HELPER_DEV_APP_PATH),
        path.join(app.getAppPath(), HELPER_DEV_APP_PATH),
      ]

  for (const candidate of candidates) {
    try {
      await fs.access(candidate)
      return candidate
    } catch {
      /* Try the next candidate. */
    }
  }

  throw new Error('Apple Speech helper app is missing. Run `npm run build:speech-cli` and try again.')
}

async function launchHelperApp(helperAppPath: string): Promise<HelperSession> {
  const socketPath = path.join('/private/tmp', `agentos-speech-${process.pid}-${randomUUID().slice(0, 8)}.sock`)
  await fs.rm(socketPath, { force: true }).catch(() => {
    /* Ignore stale socket cleanup failures before listen. */
  })

  const server = net.createServer()
  server.maxConnections = 1

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      server.off('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(socketPath)
  })

  let connected = false
  let openExitedBeforeConnect = false
  const openProcess = spawn('/usr/bin/open', ['-n', '-W', helperAppPath, '--args', '--socket', socketPath], {
    cwd: path.dirname(helperAppPath),
    stdio: ['ignore', 'ignore', 'pipe'],
  })

  const socket = await new Promise<Socket>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('Timed out waiting for Apple Speech helper to connect.'))
    }, 10_000)

    const cleanup = () => {
      clearTimeout(timeout)
      server.off('connection', onConnection)
      server.off('error', onServerError)
      openProcess.off('error', onProcessError)
      openProcess.off('exit', onProcessExit)
    }

    const onConnection = (client: Socket) => {
      connected = true
      cleanup()
      resolve(client)
    }
    const onServerError = (error: Error) => {
      cleanup()
      reject(error)
    }
    const onProcessError = (error: Error) => {
      cleanup()
      reject(error)
    }
    const onProcessExit = (code: number | null, signal: NodeJS.Signals | null) => {
      if (connected) return
      openExitedBeforeConnect = true
      cleanup()
      const reason = signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`
      reject(new Error(`Apple Speech helper launcher exited before connecting with ${reason}.`))
    }

    server.once('connection', onConnection)
    server.once('error', onServerError)
    openProcess.once('error', onProcessError)
    openProcess.once('exit', onProcessExit)
  }).catch((error) => {
    server.close()
    if (!openExitedBeforeConnect) openProcess.kill()
    void fs.rm(socketPath, { force: true })
    throw error
  })

  return {
    process: openProcess,
    server,
    socket,
    socketPath,
    closed: false,
  }
}

function normalizeStatus(value: unknown): SpeechRecognitionStatus | null {
  return typeof value === 'string' && SPEECH_STATUSES.has(value as SpeechRecognitionStatus)
    ? (value as SpeechRecognitionStatus)
    : null
}

function normalizeGeneration(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}
