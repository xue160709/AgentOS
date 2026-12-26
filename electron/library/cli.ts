import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseLibraryCommand, type LibraryCommand } from './command'
export { parseLibraryCommand, type LibraryCommand } from './command'

const position = /^[1-9]\d{0,6}$/
const failed = '{"ok":false}\n'
const unavailable = () => Error('本轮资料库查询不可用。')

// 应用在请求结束前退出时也要同步撤销临时凭据。多个并行会话只共享一个退出监听器。
const active = new Set<() => void>()
function closeActive() {
  for (const close of active) close()
}

// 只接受四条位置参数命令。客户端不可信，所有小容量限制和参数校验都在宿主重复执行。
function decode<T>(frame: Buffer, token: Buffer, parse: (args: string[]) => T | undefined): T | undefined {
  const { token: secret, args } = JSON.parse(frame.toString('utf8'))
  if (typeof secret !== 'string' || !/^[0-9a-f]{64}$/.test(secret) ||
    !timingSafeEqual(token, Buffer.from(secret, 'hex'))) return
  if (!Array.isArray(args) || args.length > 4 || !args.every(v => typeof v === 'string' && !/[\x00-\x1f\x7f]/.test(v))) return
  return parse(args)
}

function libraryArgs(args: string[]): LibraryCommand | undefined {
  const [op, value, from, to] = args
  if (op === 'list' && args.length === 1) return parseLibraryCommand({ op })
  if (op === 'search' && args.length >= 2 && args.length <= 3) return parseLibraryCommand({ op, query: value, groupId: from })
  if (op === 'info' && args.length === 2) return parseLibraryCommand({ op, id: value })
  if (op === 'read' && (from === undefined || position.test(from)) && (to === undefined || position.test(to))) {
    return parseLibraryCommand({ op, id: value, start: from && Number(from), end: to && Number(to) })
  }
}

// 命令仅指向本应用的程序、包外 helper 与本轮私有目录。凭据和资料路径不写进命令。
function prefix(directory: string) {
  const packaged = Boolean(process.versions.electron && !process.defaultApp)
  const root = process.env.APP_ROOT || (process.versions.electron ? '' : process.cwd())
  if (!packaged && !root) throw unavailable()
  const script = packaged
    ? path.join(process.resourcesPath, 'library', 'lookup.cjs')
    : path.join(root, 'scripts', 'library', 'lookup.cjs')
  if (!existsSync(script)) throw unavailable()
  const paths = [process.execPath, script, directory]
  if (paths.some(file => !path.isAbsolute(file) || /[\r\n\0]/.test(file))) throw unavailable()
  if (process.platform === 'win32') {
    const args = paths.map(file => "'" + file.replace(/'/g, "''") + "'").join(' ')
    return "& { $old = $env:ELECTRON_RUN_AS_NODE; try { $env:ELECTRON_RUN_AS_NODE='1'; & " +
      args + ' @args } finally { $env:ELECTRON_RUN_AS_NODE=$old } }'
  }
  return 'ELECTRON_RUN_AS_NODE=1 NODE_OPTIONS= NODE_PATH= ' +
    paths.map(file => "'" + file.replace(/'/g, "'\\''") + "'").join(' ')
}

export async function openLibraryCli({ signal, dispatch }: {
  signal: AbortSignal
  dispatch: (command: LibraryCommand) => Promise<unknown>
}): Promise<{ command: string; close: () => void }> {
  return openTurnCli({ signal, dispatch, parse: libraryArgs })
}

export async function openTurnCli<T>({ signal, dispatch, parse, timeoutMs = 15000 }: {
  signal: AbortSignal
  dispatch: (command: T) => Promise<unknown>
  parse: (args: string[]) => T | undefined
  timeoutMs?: number
}) {
  if (signal.aborted) throw unavailable()
  // macOS 的 sockaddr_un 路径上限较短。私有目录权限 0700，凭据仅当前用户可读。
  const base = process.platform !== 'win32' && Buffer.byteLength(tmpdir()) > 72 ? '/tmp' : tmpdir()
  let directory: string
  try {
    directory = mkdtempSync(path.join(base, 'aglib-'))
  } catch { throw unavailable() }
  const ticket = path.join(directory, 'ticket')
  const endpoint = process.platform === 'win32'
    ? '\\\\.\\pipe\\aglib-' + randomBytes(24).toString('hex') : path.join(directory, 'rpc')
  const token = randomBytes(32)
  const sockets = new Set<Socket>()
  const server = createServer()
  let closed = false
  let remaining = 32
  let running = 0
  const lifetime = setTimeout(close, 60 * 60 * 1000)
  lifetime.unref()
  function close() {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', close)
    if (active.delete(close) && !active.size) process.off('exit', closeActive)
    clearTimeout(lifetime)
    for (const socket of sockets) socket.destroy()
    server.close()
    try { unlinkSync(ticket) } catch { /* 尚未发布或已清理 */ }
    try { rmdirSync(directory) } catch { /* 仅移除本轮空目录 */ }
  }

  server.maxConnections = 4
  server.on('connection', socket => {
    if (closed) { socket.destroy(); return }
    sockets.add(socket)
    const timeout = setTimeout(() => socket.destroy(), timeoutMs)
    socket.once('close', () => {
      clearTimeout(timeout)
      sockets.delete(socket)
    })
    socket.on('error', () => socket.destroy())
    let pending = Buffer.alloc(0)
    let used = false
    socket.on('data', async chunk => {
      if (closed || used || pending.length + chunk.length > 4096) { socket.destroy(); return }
      pending = Buffer.concat([pending, chunk])
      const eol = pending.indexOf(10)
      if (eol < 0) return
      used = true
      try {
        const operation = decode(pending, token, parse)
        if (eol !== pending.length - 1 || !operation || remaining <= 0 || running >= 4 || signal.aborted) {
          socket.end(failed)
          return
        }
        remaining--
        // dispatch 每次重新核对授权。取消或查阅超时后丢弃尚未交付的内容。
        running++
        let data: unknown
        try { data = await dispatch(operation) } finally { running-- }
        if (closed || socket.destroyed || signal.aborted) return
        const response = JSON.stringify({ ok: true, data }) + '\n'
        socket.end(data !== undefined && Buffer.byteLength(response) <= 256 * 1024 ? response : failed)
      } catch {
        if (!closed && !socket.destroyed) socket.end(failed)
      }
    })
  })
  try {
    const command = prefix(directory)
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(endpoint, () => {
        server.off('error', reject)
        server.on('error', close)
        resolve()
      })
    })
    if (signal.aborted || closed) throw unavailable()
    writeFileSync(ticket, JSON.stringify({ endpoint, timeoutMs, token: token.toString('hex') }), { mode: 0o600, flag: 'wx' })
    signal.addEventListener('abort', close, { once: true })
    if (!active.size) process.once('exit', closeActive)
    active.add(close)
    server.unref()
    return { command, close }
  } catch {
    close()
    throw unavailable()
  }
}
