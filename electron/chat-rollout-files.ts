import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, realpath, unlink } from 'node:fs/promises'
import path from 'node:path'
import { settleInactiveTasks } from '../src/project-chat-reducer'
import type { ChatState } from '../src/components/types'

type Row = { id: string; createdAt: number }

async function forEachBatch<T>(items: T[], operation: (value: T) => Promise<void>) {
  // 历史很长时限制同时打开的文件数，且先等本批结束，再清理失败的批次。
  for (let index = 0; index < items.length; index += 8) {
    const results = await Promise.allSettled(items.slice(index, index + 8).map(operation))
    const failure = results.find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
  }
}

/** 只回收本存储目录内生成的正文。旧数据库里的绝对路径可能来自迁移前的另一份工作区。 */
async function retire(root: string, files: string[]) {
  if (!files.length) return
  const base = await realpath(root).catch(() => undefined)
  if (!base) return
  await forEachBatch(files, async file => {
    try {
      const parts = path.relative(root, file).split(path.sep)
      if (parts.length !== 4 || !/^\d{4}$/.test(parts[0]) || !/^\d{2}$/.test(parts[1]) ||
          !/^\d{2}$/.test(parts[2]) || !/^rollout-[\w.:-]+\.jsonl$/.test(parts[3])) return
      if (await realpath(path.dirname(file)) !== path.join(base, ...parts.slice(0, 3))) return
      await unlink(file)
    } catch { /* 清理失败不回滚已提交的索引。 */ }
  })
}

/** 新正文写完后才切换 SQLite 指针。失败不影响旧版，JSON 镜像可以独立提交。 */
export async function commitRollouts<T extends Row>(
  root: string,
  threads: T[],
  previous: ReadonlyMap<string, string>,
  serialize: (thread: T) => string,
  commit: (files: ReadonlyMap<string, string>) => boolean,
): Promise<boolean> {
  const files = new Map<string, string>()
  const created: string[] = []
  let committed = false
  try {
    await forEachBatch(threads, async thread => {
      const date = new Date(thread.createdAt || Date.now())
      const dir = path.join(root, String(date.getFullYear()), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0'))
      const stamp = date.toISOString().slice(0,19).replace(/:/g,'-')
      const text = serialize(thread)
      const id = thread.id.replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,80)
      const hash = createHash('sha256').update(text).digest('hex')
      const prefix = path.join(dir, 'rollout-' + stamp + '-' + id + '-' + hash + '-')
      const old = previous.get(thread.id)
      if (old?.startsWith(prefix) && path.dirname(old) === dir) {
        try {
          if ((await lstat(old)).isFile() && await readFile(old,'utf8') === text) {
            files.set(thread.id, old)
            return
          }
        } catch { /* 旧文件已损坏或丢失，生成新副本。 */ }
      }
      await mkdir(dir, {recursive:true})
      const file = prefix + randomUUID() + '.jsonl'
      // 路径尚未发布，独占创建即可。即使相同 revision 重试也不会覆盖旧记录。
      const handle = await open(file, 'wx', 0o600)
      created.push(file)
      try { await handle.writeFile(text, 'utf8') } finally { await handle.close() }
      files.set(thread.id, file)
    })
    committed = commit(files)
    return committed
  } catch {
    return false
  } finally {
    const kept = new Set(files.values())
    await retire(root, committed ? [...previous.values()].filter(file => !kept.has(file)) : created)
  }
}

/** 冷启动时原请求已经不存在。热读不得改变同进程内正在生成的内容。 */
export function interruptOrphans(state: ChatState) {
  state.items.forEach(interruptOrphan)
  state.tasks = settleInactiveTasks(state.tasks)
}

function interruptOrphan(item: ChatState['items'][number]) {
  if (item.type === 'subagent') {
    for (const step of item.steps) interruptOrphan(step)
  }
  if (item.type === 'message' && item.role === 'assistant' && item.status === 'streaming') item.status = 'cancelled'
  if ((item.type === 'subagent' || item.type === 'thinking' || item.type === 'tool') && item.status === 'running') {
    item.status = 'cancelled'
  }
  if (item.type === 'activity' && item.status === 'running') item.status = 'info'
  if (item.type === 'context_compaction' && item.status === 'running') item.status = 'error'
}
