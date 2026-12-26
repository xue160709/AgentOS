import { execFile } from 'node:child_process'
import { readdir, readFile, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { buildAllowedRuntimeEnv } from '../local-app-runtime/child-process'

const execute = promisify(execFile)

// 端口预检和启动之间有间隙，HTTP 200 也可能来自别的本机应用。发送数据前核对
// 清单中这一项的直接子进程和回环监听地址；无法核实时停止自己的进程，保留外部程序。
export async function ownsListener(pid: number, port: number, signal: AbortSignal) {
  if (!Number.isSafeInteger(pid) || pid < 1 || !Number.isSafeInteger(port) || port < 1024 || port > 65535) return false
  const options = { env: buildAllowedRuntimeEnv(), windowsHide: true, signal, timeout: 4_000 }
  try {
    if (process.platform === 'win32') {
      const ps = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      const { stdout } = await execute(ps, ['-NoProfile', '-NonInteractive', '-Command',
        `(Get-NetTCPConnection -State Listen -LocalPort ${port} -OwningProcess ${pid}).LocalAddress`], options)
      return stdout.trim() === '127.0.0.1'
    }
    if (process.platform === 'linux') {
      const processDir = '/proc/' + pid
      const addr = '0100007F:' + port.toString(16).padStart(4, '0').toUpperCase()
      const sockets = new Set((await readFile(join(processDir, 'net/tcp'), 'utf8')).split('\n')
        .map(line => line.trim().split(/\s+/)).filter(parts => parts[1] === addr && parts[3] === '0A')
        .map(parts => 'socket:[' + parts[9] + ']'))
      if (!sockets.size) return false
      const fd = join(processDir, 'fd')
      for (const item of await readdir(fd)) {
        signal.throwIfAborted()
        if (sockets.has(await readlink(join(fd, item)).catch(() => ''))) return true
      }
      return false
    }
    const { stdout } = await execute('/usr/sbin/lsof', [
      '-nP', '-a', '-p', String(pid), '-iTCP:' + port, '-sTCP:LISTEN', '-Fn',
    ], options)
    return stdout.split('\n').includes('n127.0.0.1:' + port)
  } catch { return false }
}
