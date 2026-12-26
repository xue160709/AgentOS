import { columnHandlers } from './columns.mjs'
import { Library, ReaderLimit } from './library.mjs'
import { calendar } from './calendar.mjs'
import { reportQueries } from './reports.mjs'
import { linkQueries } from './links.mjs'
import { deliveryQueries } from './delivery.mjs'
import { encodeStructured } from './structured-wire.mjs'

function handlers(library) {
  const reader = library.forSource('reader') ?? library
  return {
    ...columnHandlers(library),
    'runs.calendar': () => calendar(reader),
    ...reportQueries(reader),
    ...deliveryQueries(reader),
    ...linkQueries(reader),
  }
}

// Snapshot discovery stays on the host/worker channel. Queries only expose
// the usual unavailable response if run standalone without an image provider.
export const snapshotRequest = Symbol('snapshotRequest')
function requestImage(library) {
  const needed = library.snapshotRequests()
  return needed.length ? { ok:false, status:503, error:'资料正在更新，请稍后重新读取。', [snapshotRequest]:needed } : null
}

// Every source in a batch shares one read transaction per database. If any
// member or evidence record changes, discard the whole batch.
export function createReader(root, snapshotRoot, agentRoot, agentSnapshotRoot, sources, prefixStats) {
  const open = () => new Library(root, snapshotRoot, agentRoot, agentSnapshotRoot, sources, prefixStats)
  return {
    readerStatus() {
      const library = open()
      try { return library.status() } finally { library.close() }
    },
    async readerQuery(request) {
      const batched = Array.isArray(request?.batch)
      const calls = batched ? request.batch : [request]
      if (calls.length === 0 || calls.length > 32 || (batched && Object.keys(request).length !== 1)) {
        return { ok:false, status:400, error:'批量查询数量或格式无效。' }
      }
      for (let pass = 0; pass < 3; pass++) {
        const library = open()
        const status = library.status()
        try {
          if (!status.rootExists) return { ...status, unavailable:true, status:503, title:'资料目录不可用' }
          const methods = handlers(library)
          if (calls.some(q => typeof q?.method !== 'string' || !Object.hasOwn(methods, q.method) ||
              Object.keys(q).some(key => key !== 'method' && key !== 'args') ||
              (q.args !== undefined && (!Array.isArray(q.args) || q.args.length > 8)))) {
            return { ok:false, status:400, error:'不支持的只读查询方法或参数。' }
          }
          const wires = []
          let bytes = 0
          for (const {method,args=[]} of calls) {
            const wire = encodeStructured(await methods[method](...args))
            bytes += Buffer.byteLength(JSON.stringify(wire))
            if (bytes > 24 * 1024 * 1024) return {ok:false, status:413, error:'请缩小查询范围。'}
            wires.push(wire)
          }
          const image = requestImage(library)
          if (image) return image
          if (status.libraryRevision !== library.status().libraryRevision || library.recordsChanged()) continue
          return { ok:true, status:200, ...(batched ? {wires} : {wire:wires[0]}) }
        } catch (error) {
          if (error instanceof ReaderLimit) return {ok:false, status:413, error:'请缩小查询范围。'}
          const image = requestImage(library)
          if (image) return image
          if (status.libraryRevision !== library.status().libraryRevision || library.recordsChanged()) continue
          const busy = /locked|busy|incomplete_snapshot/i.test(String(error.message))
          return { ok:false, status:busy ? 503 : 500,
            error:busy ? '资料正在更新，请稍后重新读取。' : '读取资料失败，请检查项目内的目录、文件格式和读取权限。' }
        } finally {
          library.close()
        }
      }
      return { ok:false, status:503, error:'资料正在更新，请稍后重试。' }
    },
  }
}
