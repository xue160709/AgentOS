import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { waitAtMost } from '../shutdown'

// 允许模型回包和附件回显，限制永远不换行的异常进程。诊断只保留尾部。
const MAX_FRAME = 48 * 1024 * 1024
export const DIAGNOSTIC_LIMIT = 4096

/** 只在新分块里找换行。不能反复扫描上次未完成的长帧。 */
export class CliLines {
  private tail = ''

  constructor(private readonly line: (text: string) => void, private readonly diagnostic = false) {}

  push(chunk: string) {
    let offset = 0
    while (offset < chunk.length) {
      const end = chunk.indexOf('\n', offset)
      this.tail += chunk.slice(offset, end === -1 ? chunk.length : end)
      if (this.diagnostic) {
        if (this.tail.length > DIAGNOSTIC_LIMIT) this.tail = this.tail.slice(-DIAGNOSTIC_LIMIT)
      } else if (this.tail.length > MAX_FRAME) {
        this.tail = ''
        throw new Error('工具返回的单条消息过长。')
      }
      if (end === -1) return
      this.end()
      offset = end + 1
    }
  }

  end() {
    const text = this.tail.trim()
    this.tail = ''
    if (text) this.line(text)
  }
}

type Child = ChildProcessWithoutNullStreams

/** 进程退了仍可能有后代持有管道。短暂排空末帧后释放本端句柄，不等待后代结束。 */
export function watchCliProcess(child: Child, handlers: {
  output(line: string): void
  diagnostic(line: string): void
  failed(error: Error): void
}): Promise<void> {
  return new Promise(resolve => {
    let finished = false
    let broken = false
    let grace: ReturnType<typeof setTimeout> | undefined
    const fail = (error: Error) => {
      if (finished || broken) return
      broken = true
      handlers.failed(error)
    }
    const stdout = new CliLines(handlers.output)
    const stderr = new CliLines(handlers.diagnostic, true)
    const drain = (lines: CliLines) => {
      if (finished || broken) return
      try { lines.end() } catch { fail(new Error('工具返回的最后一条消息无法处理。')) }
    }
    const finish = () => {
      if (finished) return
      // An inherited pipe might never emit 'end'. Flush the bytes we already have once.
      drain(stdout)
      drain(stderr)
      finished = true
      clearTimeout(grace)
      child.stdin.destroy()
      child.stdout.destroy()
      child.stderr.destroy()
      resolve()
    }
    const attach = (stream: Child['stdout'], lines: CliLines) => {
      stream.setEncoding('utf8')
      stream.on('data', (chunk: string) => {
        if (finished || broken) return
        try { lines.push(chunk) } catch { fail(new Error('工具返回的消息无法处理。')) }
      })
      stream.once('end', () => drain(lines))
      stream.on('error', fail)
    }
    attach(child.stdout, stdout)
    attach(child.stderr, stderr)
    child.stdin.on('error', fail)
    child.on('error', fail)
    child.once('close', finish)
    child.once('exit', () => {
      clearTimeout(grace)
      grace = setTimeout(finish, 150)
    })
    // 对端可单独关闭输出并保持进程存活。先给正常退出及 stderr 留出排空时间。
    child.stdout.once('close', () => {
      if (finished || grace) return
      grace = setTimeout(() => fail(new Error('工具的输出已断开。')), 100)
    })
  })
}

/** 审批回复需要让对端读完。退出时间有上限，正常完成立即回收计时器。 */
export async function closeCliProcess(child: Child, ended: Promise<void>, eofMs: number, killMs: number) {
  if (!child.stdin.destroyed) child.stdin.end()
  if (await waitAtMost(ended, eofMs)) return
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
  if (await waitAtMost(ended, killMs)) return
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  if (!await waitAtMost(ended, 500)) {
    child.stdin.destroy()
    child.stdout.destroy()
    child.stderr.destroy()
  }
}
