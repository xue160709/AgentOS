import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { join } from 'node:path'
import type { Discussion } from '../../src/collaboration'

export type Saved = { discussions: Discussion[]; commands: Record<string, string> }
// 只验证记录可读性。卸载 CLI 或修改模型配置不能令既有来信失效。
const peer = z.object({
  threadId: z.string(),
  projectId: z.string(),
  title: z.string(),
  project: z.string(),
  pick: z.object({ providerId: z.string(), anthropicModel: z.string(), backendId: z.string().optional() }).optional(),
})
const record = z.object({
  id: z.string().uuid(),
  mode: z.enum(['mail', 'ask', 'team']),
  owner: peer,
  peers: z.array(peer).min(1).max(3),
  lines: z.array(z.object({ kind: z.string(), from: z.string(), text: z.string() })).min(1),
  state: z.enum(['running', 'delivered', 'done', 'stopped', 'decision']),
  unread: z.array(z.string()),
  active: z.array(z.string()),
  spent: z.number(),
  budget: z.number(),
  calls: z.number(),
  revisions: z.number(),
  created: z.number(),
})
const document = z.object({ discussions: z.array(record), commands: z.record(z.string(), z.string()) })

// 保留协作收件及幂等回执。临时旁聊、私有上下文、运行目录、原生 session 均不落入该文件。
export class DiscussionStore {
  private path: string
  constructor(dir: string) {
    this.path = join(dir, 'thread-collaboration-v1.json')
  }
  load(): Saved {
    if (!existsSync(this.path)) return { discussions: [], commands: {} }
    let data: Saved
    try {
      data = JSON.parse(readFileSync(this.path, 'utf8')) as Saved
      document.parse(data)
    } catch {
      throw new Error('storage')
    }
    let interrupted = false
    for (const run of data.discussions) {
      if (run.state === 'running') {
        interrupted = true
        run.state = 'decision'
        run.active = []
        run.reason = 'interrupted'
        run.unread = [...new Set([...run.unread, run.owner.threadId])]
      }
    }
    if (interrupted) this.save(data)
    return data
  }
  save(data: Saved) {
    const temp = this.path + '.tmp'
    try {
      writeFileSync(temp, JSON.stringify(data), { mode: 0o600 })
      renameSync(temp, this.path)
    } catch {
      throw new Error('storage')
    }
  }
}
