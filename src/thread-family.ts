import type { ThreadMetadata, ProjectThreadCreationSource } from './components/types'

export type ThreadLink = { parentThreadId?: string; originThreadId?: string }

export function familyLink(source?: ProjectThreadCreationSource): ThreadLink {
  if (source?.kind !== 'user') return {}
  if (source.parentThreadId) return { parentThreadId: source.parentThreadId }
  if (source.originThreadId) return { originThreadId: source.originThreadId }
  return {}
}

// 恢复旧快照时检查整个关系图。移除环上的边，保留每条对话及指向它的正常分支。
// 每个节点最多一条上游引用，逐条沿链检查并标为完成，长链也不递归。
export function normalizeThreadLinks<T extends ThreadMetadata>(threads: T[]): T[] {
  const byId = new Map(threads.map((t) => [t.id, t]))
  const links = new Map<string, string>()
  const invalid = new Set<string>()
  for (const t of threads) {
    const { parentThreadId, originThreadId } = familyLink(t.creationSource)
    const id = parentThreadId ?? originThreadId
    if (!id) continue
    const upstream = byId.get(id)
    // 归档或暂未载入的上游仍可保留标识，绝不由标题推测替代者。
    if (
      t.purpose ||
      upstream?.purpose ||
      (upstream && (t.projectId === upstream.projectId) !== !!parentThreadId)
    ) {
      invalid.add(t.id)
    } else if (upstream) links.set(t.id, id)
  }
  const checked = new Set<string>()
  for (const start of links.keys()) {
    if (checked.has(start)) continue
    const path = new Map<string, number>()
    let id: string | undefined = start
    while (id !== undefined && links.has(id) && !checked.has(id)) {
      const prior = path.get(id)
      if (prior !== undefined) {
        for (const [member, index] of path) if (index >= prior) invalid.add(member)
        break
      }
      path.set(id, path.size)
      id = links.get(id)
    }
    for (const member of path.keys()) checked.add(member)
  }
  return invalid.size
    ? threads.map((t) => (invalid.has(t.id) ? { ...t, creationSource: { kind: 'user' as const } } : t))
    : threads
}

// 输入已由项目按置顶和更新时间排序。只改变父子相邻性，兄弟之间维持原顺序。
// 不用递归，损坏的环或被归档的父项不能让存续对话消失。
export function orderedFamily<T extends ThreadMetadata>(threads: T[]) {
  const byId = new Map(threads.map((t) => [t.id, t]))
  const children = new Map<string, T[]>()
  const roots: T[] = []
  for (const thread of threads) {
    const id = familyLink(thread.creationSource).parentThreadId
    const parent = id ? byId.get(id) : undefined
    if (
      !parent ||
      parent === thread ||
      parent.purpose ||
      thread.purpose ||
      parent.projectId !== thread.projectId ||
      parent.archivedAt
    )
      roots.push(thread)
    else {
      const list = children.get(parent.id) ?? []
      list.push(thread)
      children.set(parent.id, list)
    }
  }
  const seen = new Set<string>()
  const result: { thread: T; depth: number }[] = []
  for (const root of [...roots, ...threads]) {
    const stack = [{ thread: root, depth: 0 }]
    while (stack.length) {
      const entry = stack.pop()!
      if (seen.has(entry.thread.id)) continue
      seen.add(entry.thread.id)
      result.push(entry)
      const list = children.get(entry.thread.id) ?? []
      for (let i = list.length - 1; i >= 0; i--) stack.push({ thread: list[i], depth: entry.depth + 1 })
    }
  }
  return result
}
