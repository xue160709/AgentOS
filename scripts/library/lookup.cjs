// 单次调用，只连接本轮本机 IPC，不直接读取资料或数据库，也不依赖系统 node。
const { readFileSync } = require('node:fs')
const { createConnection } = require('node:net')
const path = require('node:path')

function request() {
  const [, , directory, ...args] = process.argv
  if (!directory || !path.isAbsolute(directory) || args.length < 1 || args.length > 4) throw Error()
  const { endpoint, token, timeoutMs } = JSON.parse(readFileSync(path.join(directory, 'ticket'), 'utf8'))
  // 永远只使用显式 path 的 Unix socket 或命名管道，拒绝 host / port 选项对象。
  if (typeof endpoint !== 'string' || !/^[0-9a-f]{64}$/.test(token)) throw Error()
  if (process.platform === 'win32'
    ? !/^\\\\\.\\pipe\\aglib-[0-9a-f]{48}$/.test(endpoint)
    : endpoint !== path.join(directory, 'rpc')) throw Error()
  const frame = JSON.stringify({ token, args }) + '\n'
  if (Buffer.byteLength(frame) > 4096) throw Error()
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path: endpoint }, () => socket.write(frame))
    const timeout = setTimeout(() => socket.destroy(), timeoutMs === 120000 ? 121000 : 16000)
    const parts = []
    let size = 0
    socket.on('data', chunk => {
      size += chunk.length
      if (size > 256 * 1024) socket.destroy()
      else parts.push(chunk)
    })
    socket.on('error', reject)
    socket.on('close', () => { clearTimeout(timeout); reject() })
    socket.on('end', () => {
      try {
        const response = JSON.parse(Buffer.concat(parts).toString('utf8'))
        if (response.ok === true && response.data !== undefined) resolve(response.data)
        else reject()
      } catch { reject() }
    })
  })
}

Promise.resolve().then(request).then(data => {
  process.stdout.write(JSON.stringify(data) + '\n')
}).catch(() => {
  process.stderr.write('资料库或项目对话查询失败，请核实本轮权限、参数和资料状态。\n')
  process.exitCode = 1
})
