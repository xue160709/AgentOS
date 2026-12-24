import { basename, join, resolve } from 'node:path'
import { realpath, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { children, database, databaseStamp, fileStamp, inside, validId } from './files'
import { label, readSource, sourceKey, type Source } from './transcript'
import { count } from './usage'
import type { ToolId } from '../../src/cli-activity'

type Catalog = { sources: Source[]; partial: boolean }
export type Homes = Record<ToolId, string>
export function activityHomes(home: string, env: NodeJS.ProcessEnv): Homes {
  return {
    codex: env.CODEX_HOME || join(home, '.codex'),
    'claude-code': env.CLAUDE_CONFIG_DIR || join(home, '.claude'),
    antigravity: join(home, '.gemini', 'antigravity-cli'),
    'deepseek-harness': env.DSH_HOME || join(home, '.dsh'),
  }
}
async function each<T>(items: T[], action: (item: T) => Promise<void>, concurrency = 8) {
  let index = 0
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (index < items.length) await action(items[index++])
    }),
  )
}
export { each }
export async function present(dir: string) {
  try {
    return (await stat(dir)).isDirectory()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}
// 只在同一个工作线程内复用标题和归属，不将对话内容写入统计缓存。
type Previous = ReadonlyMap<string, Source>
async function readHeader(record: Source, previous?: Previous) {
  const old = previous?.get(sourceKey(record))
  if (old && old.file === record.file && old.stamp === record.stamp) {
    return { ...old, children: undefined }
  }
  return (await readSource(record, false, true)).source
}

async function claude(root: string, previous?: Previous): Promise<Catalog> {
  const sources: Source[] = []
  let partial = false
  const base = join(root, 'projects')
  if (!(await present(base))) return { sources, partial }
  for (const name of await children(root, base, true)) {
    const dir = join(base, name)
    const files = (await children(root, dir, false)).filter((n) => n.endsWith('.jsonl') && validId(n.slice(0, -6)))
    await each(files, async (n) => {
      try {
        const file = join(dir, n),
          id = n.slice(0, -6)
        const { stamp, time } = await fileStamp(root, file)
        const record: Source = {
          tool: 'claude-code',
          id,
          root,
          file,
          time,
          stamp,
          project: '',
          model: '',
          title: '',
        }
        const parsed = await readHeader(record, previous)
        if (!parsed.hidden) sources.push(parsed)
        const sub = join(dir, id, 'subagents')
        if (!(await present(sub))) return
        for (const child of await children(root, sub, false)) {
          if (!/^agent-[\w-]+\.jsonl$/.test(child)) continue
          const file = join(sub, child),
            stamp = await fileStamp(root, file)
          sources.push({
            ...record,
            id: child.slice(6, -6),
            parent: id,
            project: parsed.project,
            file,
            time: stamp.time,
            stamp: stamp.stamp,
            hidden: true,
          })
        }
      } catch {
        partial = true
      }
    })
  }
  return { sources, partial }
}

async function deepseek(root: string, previous?: Previous): Promise<Catalog> {
  const sources: Source[] = []
  let partial = false
  const base = join(root, 'sessions')
  if (!(await present(base))) return { sources, partial }
  for (const name of await children(root, base, true)) {
    const dir = join(base, name)
    await each(
      (await children(root, dir, true)).filter(validId),
      async (id) => {
        try {
          const folder = join(dir, id)
          const latest = (await children(root, folder, false))
            .filter((n) => /^session(?:\.v\d+)?\.jsonl(?:\.zstd)?$/.test(n))
            .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0]
          if (!latest) return
          const file = join(folder, latest)
          const { stamp, time } = await fileStamp(root, file)
          const parsed = await readHeader(
            {
              tool: 'deepseek-harness',
              root,
              file,
              time,
              id,
              stamp,
              project: '',
              model: '',
              title: '',
            },
            previous,
          )
          if (!parsed.start) {
            partial = true
            return
          }
          sources.push(parsed)
        } catch {
          partial = true
        }
      },
      3,
    )
  }
  return { sources, partial }
}

const indexes = { antigravity: /^conversation_summaries\.db$/, codex: /^state_\d+\.sqlite$/ }
export async function indexStamp(tool: ToolId, dir: string) {
  if (tool !== 'codex' && tool !== 'antigravity') return
  try {
    return await databaseStamp(await realpath(dir), indexes[tool])
  } catch {
    return undefined
  }
}

type AgyRow = { id: string; title: string; time: string; parent: string; nested: number; role: string; uris: string }
async function agy(root: string): Promise<Catalog> {
  const query = await database(root, indexes.antigravity)
  const rows = await query<AgyRow>(`SELECT conversation_id id, substr(title,1,150) title,
    last_modified_time time, coalesce(nullif(parent_conversation_id,''),nullif(spawner_conversation_id,'')) parent,
    agent_name role, workspace_uris uris,
    (coalesce(non_top_level,0) OR coalesce(nesting_depth,0)>0 OR coalesce(spawner_conversation_id,'')<>'') nested
    FROM conversation_summaries WHERE step_count>0`)
  const sources: Source[] = []
  for (const row of rows) {
    if (!validId(row.id)) continue
    let project = ''
    try {
      project = label(basename(fileURLToPath(JSON.parse(row.uris)[0])))
    } catch {
      /* 无工作区的 CLI 对话 */
    }
    const file = join(root, 'brain', row.id, '.system_generated', 'logs', 'transcript.jsonl')
    const time = Date.parse(row.time)
    if (!Number.isFinite(time)) continue
    sources.push({
      tool: 'antigravity',
      root,
      file,
      id: row.id,
      parent: row.parent || undefined,
      role: label(row.role),
      hidden: Boolean(row.parent || row.nested),
      title: label(row.title),
      time,
      project,
      model: '',
    })
  }
  return { sources, partial: false }
}

type CodexRow = {
  id: string
  f: string
  c: number
  t: number
  p: string
  n: number
  s: string
  h: number
  a: string
  m: string
  r: string
  cursor: number
  paginated: number
  fork: number
}
async function codex(root: string, recentOnly = false): Promise<Catalog> {
  const query = await database(root, indexes.codex)
  const cols = new Set((await query<{ name: string }>('pragma table_info(threads)')).map((x) => x.name))
  const edges = Boolean(
    (await query("select name from sqlite_master where type='table' and name='thread_spawn_edges'")).length,
  )
  // 子线程必须在构建索引时归属父线程；不能靠标题、时间接近或会话是否归档猜测。
  const extra = cols.has('attached_thread_parent_id') ? 't.attached_thread_parent_id' : 'NULL'
  const role = cols.has('agent_role') ? 't.agent_role' : 'NULL'
  const model = cols.has('model') ? 't.model' : 'NULL'
  const relation = edges ? 'e.parent_thread_id' : 'NULL'
  const kind = cols.has('thread_source') ? "coalesce(t.thread_source,'')" : "''"
  const nested =
    '(' +
    relation +
    ' IS NOT NULL OR ' +
    kind +
    " IN ('subagent','guardian_review') OR coalesce(t.source,'') LIKE '%subagent%' OR coalesce(" +
    extra +
    ",'')<>'' OR coalesce(" +
    role +
    ",'')<>'')"
  const from = ' FROM threads t ' + (edges ? 'LEFT JOIN thread_spawn_edges e ON e.child_thread_id=t.id ' : '')
  const columns =
    'SELECT t.rowid cursor,t.id id, t.rollout_path f,t.created_at c,t.updated_at t,t.cwd p,t.tokens_used n,' +
    ' coalesce(' +
    relation +
    ",CASE WHEN json_valid(t.source) THEN json_extract(t.source,'$.subagent.thread_spawn.parent_thread_id') END) s," +
    ' (t.archived OR ' +
    nested +
    ') h,CASE WHEN ' +
    nested +
    " THEN '' ELSE substr(t.title,1,140) END a," +
    model +
    ' m,' +
    role +
    ' r,(' +
    kind +
    "='agent_forked_thread') fork," +
    (cols.has('history_mode') ? "t.history_mode='paginated'" : '0') +
    ' paginated'
  const sources: Source[] = []
  // 侧栏首屏只索引最近的主会话和它们实际关联的子树。旧库没有关系表时仍按完整 source 解析。
  const fast = recentOnly && edges
  const tree = fast
    ? 'WITH RECURSIVE recent(id) AS (SELECT t.id' +
      from +
      'WHERE t.archived=0 AND NOT ' +
      nested +
      ' ORDER BY t.updated_at DESC LIMIT 128), ' +
      'family(id) AS (SELECT id FROM recent UNION SELECT child_thread_id FROM thread_spawn_edges JOIN family ON parent_thread_id=family.id) '
    : ''
  // 大库分批读取，避免暂存整库的 SQL 输出、JSON 字符串和反序列化对象。
  let cursor = 0
  for (;;) {
    const rows = await query<CodexRow>(
      tree +
        columns +
        from +
        (fast ? 'WHERE t.id IN (SELECT id FROM family)' : 'WHERE t.rowid>' + cursor + ' ORDER BY t.rowid LIMIT 8192'),
    )
    for (const row of rows) {
      if (!validId(row.id)) continue
      let file = resolve(root, row.f || '.')
      if (!inside(join(root, 'sessions'), file) && !inside(join(root, 'archived_sessions'), file)) file = ''
      const total = count(row.n)
      sources.push({
        tool: 'codex',
        id: row.id,
        root,
        file,
        project: label(basename(row.p || '')),
        title: label(row.a),
        model: label(row.m),
        role: label(row.r),
        start: row.c * 1000,
        time: row.t * 1000,
        forked: Boolean(row.fork),
        paginated: Boolean(row.paginated),
        parent: row.s || undefined,
        hidden: Boolean(row.h || row.s),
        counts: total ? { total } : undefined,
      })
    }
    if (fast || rows.length < 8192) break
    const next = rows[rows.length - 1].cursor
    if (!Number.isSafeInteger(next) || next <= cursor) throw new Error('invalid index page')
    cursor = next
  }
  return { sources, partial: false }
}

export async function discover(tool: ToolId, dir: string, recentOnly = false, previous?: Previous): Promise<Catalog> {
  if (!(await present(dir))) return { sources: [], partial: false }
  const root = await realpath(dir)
  const result =
    tool === 'codex'
      ? await codex(root, recentOnly)
      : tool === 'antigravity'
        ? await agy(root)
        : await (tool === 'claude-code' ? claude : deepseek)(root, previous)
  const map = new Map(result.sources.map((s) => [sourceKey(s), s]))
  for (const source of map.values()) {
    if (!source.parent) continue
    const parent = map.get(tool + ':' + source.parent)
    if (parent && parent !== source) (parent.children ??= []).push(source)
  }
  return { sources: [...map.values()], partial: result.partial }
}
