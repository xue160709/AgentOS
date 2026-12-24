import { parentPort, workerData } from 'node:worker_threads'
import { ActivityCatalog, type LocalThread } from './catalog'
import { activityHomes } from './sources'
import type { ActivityPeriod, RecentQuery } from '../../src/cli-activity'
import type { Receipt } from './usage'

export type ActivityRequest =
  | { kind: 'list'; query: RecentQuery; threads: LocalThread[] }
  | { kind: 'read'; key: string; threads: LocalThread[] }
  | { kind: 'overview'; period: ActivityPeriod; refresh: boolean }
  | { kind: 'thread'; row: LocalThread }
  | { kind: 'record'; receipt: Receipt }

// 文件解压、数据库查询、排序和聚合在专用线程运行，工作区正文不进入此线程。
const { home, dir, ledger } = workerData
const catalog = new ActivityCatalog(activityHomes(home, process.env), dir)
const ready = catalog.load(ledger)
async function run(request: ActivityRequest) {
  await ready
  switch (request.kind) {
    case 'record':
      return catalog.record(request.receipt)
    case 'list':
      return catalog.list(request.query, request.threads)
    case 'read':
      return catalog.read(request.key, request.threads)
    case 'overview':
      return catalog.overview(request.period, request.refresh)
    case 'thread':
      return catalog.thread(request.row)
  }
}
parentPort!.on('message', ({ id, request }: { id: number; request: ActivityRequest }) => {
  run(request).then(
    (value) => parentPort!.postMessage({ id, value }),
    () => parentPort!.postMessage({ id, failed: true }),
  )
})
