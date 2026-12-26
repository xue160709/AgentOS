import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { createReader, snapshotRequest } from './service.mjs'

// The host fixes the root at process creation. IPC accepts only a request ID and
// one of two business calls. There is no root override, SQL, sync or mutation RPC.
const prefixStats = new Map(JSON.parse(process.env.AGENTOS_READER_PREFIX_STATS ?? '[]').map(
  ([path,info]) => [path,{ ...info, isDirectory:() => true }],
))
const reader = createReader(
  process.env.AGENTOS_READER_ROOT, process.env.AGENTOS_READER_SNAPSHOT_ROOT,
  process.env.AGENTOS_READER_AGENT_ROOT, process.env.AGENTOS_READER_AGENT_SNAPSHOT_ROOT,
  process.env.AGENTOS_READER_SOURCES ? JSON.parse(process.env.AGENTOS_READER_SOURCES) : undefined, prefixStats,
)
async function request(line) {
  let id = null
  try {
    if (Buffer.byteLength(line) > 256 * 1024) throw new Error()
    const msg = JSON.parse(line)
    if (!(Number.isSafeInteger(msg?.id) || (typeof msg?.id === 'string' && msg.id.length <= 128))) throw new Error()
    id = msg.id
    if (!Array.isArray(msg.args) || typeof msg.method !== 'string' || !Object.hasOwn(reader, msg.method) ||
        msg.args.length !== (msg.method === 'readerQuery' ? 1 : 0) ||
        Object.keys(msg).some(k => !['id','method','args'].includes(k))) {
      return { id, ok:false, error:'无效的只读请求。' }
    }
    const value = await reader[msg.method](...msg.args)
    return value[snapshotRequest] ? { id, ok:true, snapshots:value[snapshotRequest] } : { id, ok:true, value }
  } catch {
    return { id, ok:false, error:'无法处理此读取请求。' }
  }
}

async function serve() {
  const input = createInterface({ input:process.stdin, crlfDelay:Infinity })
  for await (const line of input) {
    if (!line.trim()) continue
    const result = await request(line)
    let body = JSON.stringify(result)
    if (Buffer.byteLength(body) > 24 * 1024 * 1024) body = JSON.stringify({ id:result.id, ok:false, error:'请缩小查询范围。' })
    if (!process.stdout.write(body.replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029') + '\n')) {
      await once(process.stdout,'drain')
    }
  }
}
serve().catch(() => { process.exitCode = 1 })
