import { useState, useMemo } from 'react'
import { Check, Copy, Link2, ShieldCheck } from 'lucide-react'
import type { MemoryNote as Note, MemorySnapshot, MemoryContent, MemorySeed } from '../../memory-contract'
import { active, call, Dialog, keyOf, message, sources, types, useCopy } from './common'

type Base = { close: () => void }
type Refresh = Base & { reload: () => Promise<void> }
function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(task: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await task()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return { busy, run, error: error ? <div role="alert">{error}</div> : null }
}

export function Editor({
  note,
  data,
  seed,
  scope,
  close,
  saved,
}: Base & {
  note?: Note
  data: MemorySnapshot
  seed?: MemorySeed
  scope: string
  saved: (c: Note) => Promise<void>
}) {
  const { tr, label } = useCopy()
  const review = note?.status === 'pending'
  const forget = review && note.action === 'forget'
  const base = review && note.target ? data.cards.find((c) => c.id === note.target && c.scopeId === note.scopeId) : note
  const [scopeId, setScope] = useState(note?.scopeId ?? seed?.scopeId ?? (note || seed ? '' : scope))
  const [draft, setDraft] = useState<MemoryContent>({
    title: note?.title ?? seed?.title ?? '',
    body: note?.body ?? seed?.body ?? '',
    kind: note?.kind ?? seed?.kind ?? 'note',
    project: note?.project ?? seed?.project ?? '',
  })
  const [shared, setShare] = useState(base?.status === 'shared' || (!seed && !note && !!scopeId))
  const [pinned, setPin] = useState(!!base?.pinned)
  const [links, setLinks] = useState<string[]>(base?.links ?? seed?.links ?? [])
  const [confirmedScope, confirmScope] = useState(false)
  const changedScope = !!seed && scopeId !== (seed.scopeId ?? '')
  const [dirty, setDirty] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [lookup, setLookup] = useState('')
  const { busy, run, error } = useAction()
  const submit = () =>
    void run(async () => {
      const change = {
        op: review ? 'approve' : note ? 'edit' : 'create',
        id: note?.id,
        revision: note?.revision,
        content: draft,
        shared,
        pinned,
        links,
      }
      const result = await call<Note>('memory_change', { scopeId, change })
      await saved({ ...result, scopeId: scopeId || undefined })
    })
  function cancel() {
    if (!busy) {
      if (dirty) setDiscard(true)
      else close()
    }
  }
  const invalid =
    (changedScope && !confirmedScope) ||
    !draft.body.trim() ||
    !draft.title.trim() ||
    new TextEncoder().encode(draft.body).length > 65536
  return (
    <Dialog
      title={
        review
          ? tr('审阅建议', 'Review suggestion')
          : note
            ? tr('编辑记忆', 'Edit memory')
            : tr('新建长期记忆', 'New long-term memory')
      }
      close={cancel}
    >
      <form
        className="mem-form"
        onChange={() => setDirty(true)}
        onSubmit={(e) => {
          e.preventDefault()
          if (!discard && !invalid) submit()
        }}
      >
        {review && (
          <p>
            {label(note.action)} · {label(note.author)} {note.reason}
          </p>
        )}
        {review && note.target && base && (
          <details>
            <summary data-mm-sensitive="true" data-mm-label={tr('原版本', 'Original')}>
              {tr('原版本', 'Original')}
            </summary>
            <p>{base.body}</p>
          </details>
        )}
        <fieldset disabled={busy || forget}>
          <input
            data-mm-sensitive="true"
            data-mm-label={tr('标题', 'Title')}
            aria-label={tr('标题', 'Title')}
            autoFocus
            required
            maxLength={120}
            placeholder={tr('标题', 'Title')}
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
          <div className="mem-buttons">
            <select
              data-mm-sensitive="true"
              data-mm-label={tr('保存范围', 'Scope')}
              aria-label={tr('保存范围', 'Scope')}
              value={scopeId}
              disabled={!!note}
              onChange={(e) => {
                setScope(e.target.value)
                confirmScope(false)
                setShare(false)
                setLinks([])
              }}
            >
              <option value="">{label('bank')}</option>
              {data.access.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              data-mm-sensitive="true"
              data-mm-label={tr('分类', 'Type')}
              aria-label={tr('分类', 'Type')}
              value={draft.kind}
              onChange={(e) => setDraft({ ...draft, kind: e.target.value })}
            >
              {types.map((k) => (
                <option key={k} value={k}>
                  {label(k)}
                </option>
              ))}
            </select>
            <input
              data-mm-sensitive="true"
              data-mm-label={tr('项目标签', 'Project label')}
              maxLength={80}
              placeholder={tr('项目标签（可选）', 'Project label')}
              value={draft.project}
              onChange={(e) => setDraft({ ...draft, project: e.target.value })}
            />
          </div>
          <textarea
            data-mm-sensitive="true"
            data-mm-label={tr('正文', 'Body')}
            required
            rows={9}
            aria-label={tr('正文', 'Body')}
            value={draft.body}
            placeholder={tr('用 Markdown 记录…', 'Write Markdown…')}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          />
          <div className="mem-buttons">
            <label>
              <input
                data-mm-sensitive="true"
                data-mm-label={tr('共享版本', 'Share version')}
                type="checkbox"
                checked={shared}
                onChange={(e) => setShare(e.target.checked)}
              />
              {scopeId
                ? tr('写入项目并共享此版本', 'Share this version in project files')
                : tr('向本机 Agent 共享此版本', 'Share this version with agents')}
            </label>
            <label>
              <input
                data-mm-sensitive="true"
                data-mm-label={tr('置顶', 'Pin')}
                type="checkbox"
                checked={pinned}
                onChange={(e) => setPin(e.target.checked)}
              />
              {tr('置顶', 'Pin')}
            </label>
          </div>
          <details>
            <summary data-mm-sensitive="true" data-mm-label={tr('关联资料', 'Related material')}>
              {tr('关联资料', 'Related material')} · {links.length}
            </summary>
            <input
              data-mm-sensitive="true"
              data-mm-label={tr('搜索标题', 'Find by title')}
              value={lookup}
              placeholder={tr('搜索标题', 'Find by title')}
              onChange={(e) => setLookup(e.target.value)}
            />
            {data.cards
              .filter(
                (c) =>
                  c.id !== note?.id &&
                  active(c) &&
                  c.source !== 'work' &&
                  (c.scopeId ?? '') === scopeId &&
                  c.title.toLowerCase().includes(lookup.toLowerCase()),
              )
              .slice(0, 30)
              .map((c) => {
                const key = c.evidence ? c.evidence + ':' + c.revision : (c.referenceKey ?? c.id)
                return (
                  <label key={keyOf(c)}>
                    <input
                      data-mm-sensitive="true"
                      data-mm-label={tr('关联条目', 'Link note')}
                      type="checkbox"
                      checked={links.includes(key)}
                      onChange={(e) => setLinks(e.target.checked ? [...links, key] : links.filter((k) => k !== key))}
                    />
                    {c.title}
                  </label>
                )
              })}
          </details>
        </fieldset>
        {changedScope && (
          <label>
            <input
              data-mm-sensitive="true"
              data-mm-label={tr('确认变更范围', 'Confirm new scope')}
              type="checkbox"
              checked={confirmedScope}
              onChange={(e) => confirmScope(e.target.checked)}
            />
            {tr(
              '已核对内容，确认另存到所选范围。原有的关联不会复制。',
              'I reviewed the content and confirm saving it in this scope without the original links.',
            )}
          </label>
        )}
        {error}
        {discard ? (
          <footer>
            <span>{tr('放弃未保存的编辑？', 'Discard unsaved edits?')}</span>
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('继续编辑', 'Keep editing')}
              type="button"
              onClick={() => setDiscard(false)}
            >
              {tr('继续编辑', 'Keep editing')}
            </button>
            <button data-mm-sensitive="true" data-mm-label={tr('放弃', 'Discard')} type="button" onClick={close}>
              {tr('放弃', 'Discard')}
            </button>
          </footer>
        ) : (
          <footer>
            <button data-mm-sensitive="true" data-mm-label={tr('取消', 'Cancel')} type="button" onClick={cancel}>
              {tr('取消', 'Cancel')}
            </button>
            <button
              data-mm-sensitive="true"
              data-mm-label={
                forget ? tr('确认遗忘', 'Approve removal') : review ? tr('批准', 'Approve') : tr('保存', 'Save')
              }
              type="submit"
              className="mem-primary"
              disabled={busy || invalid}
            >
              {forget ? tr('确认遗忘', 'Approve removal') : review ? tr('批准', 'Approve') : tr('保存', 'Save')}
            </button>
          </footer>
        )}
      </form>
    </Dialog>
  )
}

export function Connections({
  data,
  close,
  reload,
  legacy,
  onPrivateThread,
}: Refresh & { data: MemorySnapshot; legacy: () => void; onPrivateThread?: () => Promise<void> }) {
  const { tr, label } = useCopy()
  const [cfg, setCfg] = useState(data.sources)
  const [copied, setCopied] = useState('')
  const { busy, run, error } = useAction()
  function grant(id: string, enabled: boolean) {
    void run(async () => {
      await call('memory_access', { id, enabled })
      await reload()
    })
  }
  const projects = [...data.projects, ...data.access.projects.filter((p) => !data.projects.some((x) => x.id === p.id))]
  return (
    <Dialog title={tr('记忆与接入', 'Memory and access')} close={close}>
      {error}
      {onPrivateThread && (
        <button
          data-mm-sensitive="true"
          data-mm-label={tr('新建无记忆对话', 'New chat without memory')}
          disabled={busy}
          onClick={() => void run(onPrivateThread)}
        >
          {tr('新建无记忆对话', 'New chat without memory')}
        </button>
      )}
      <h3>
        <Link2 size={16} />
        {tr('Agent 接入', 'Agent connections')}
      </h3>
      <p>
        {tr(
          'AgentOS 内自动接续已授权项目。独立使用时，按客户端提示信任 Hook。',
          'AgentOS handles chat handoffs. Install a Skill for standalone clients and review hook trust where supported.',
        )}
      </p>
      {data.connections.map((c) => (
        <section key={c.name} className="mem-connection">
          <div className="mem-buttons">
            <strong>{label(c.name)}</strong>
            <small>{c.name === 'dsh' ? 'Skill' : 'Skill + Hook'}</small>
            <small>
              {c.conflict
                ? tr('检测到自定义配置', 'Custom configuration')
                : c.disabled
                  ? tr('客户端已禁用', 'Disabled by client')
                  : c.repair
                    ? tr('需要更新', 'Update required')
                    : c.configured && c.skill
                      ? tr('已配置', 'Configured')
                      : tr('未接入', 'Not connected')}
            </small>
            <span className="mem-grow" />
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('复制命令', 'Copy command')}
              title={c.command}
              aria-label={tr('复制命令', 'Copy command')}
              onClick={() =>
                void run(async () => {
                  await navigator.clipboard.writeText(c.command)
                  setCopied(c.name)
                })
              }
            >
              {copied === c.name ? <Check size={15} /> : <Copy size={15} />}
            </button>
            <button
              data-mm-sensitive="true"
              data-mm-label={
                c.configured && (c.skill || c.conflict)
                  ? tr('断开', 'Disconnect')
                  : c.repair
                    ? tr('更新', 'Update')
                    : tr('接入', 'Connect')
              }
              disabled={busy || (c.conflict && !c.configured)}
              onClick={() =>
                void run(async () => {
                  await call('memory_connect', { name: c.name, enabled: !(c.configured && (c.skill || c.conflict)) })
                  await reload()
                })
              }
            >
              {c.configured && (c.skill || c.conflict)
                ? tr('断开', 'Disconnect')
                : c.repair
                  ? tr('更新', 'Update')
                  : tr('接入', 'Connect')}
            </button>
          </div>
          {c.name === 'dsh' && <small>{tr('独立 DSH 使用 Skill 和 CLI。自动交接仅在 AgentOS 聊天中可用。','Standalone DSH uses Skill and CLI. Automatic handoff is available in AgentOS chats only.')}</small>}
          {c.configured && c.name !== 'dsh' && (
            <small>
              {c.name === 'codex'
                ? tr('在 Codex 的 /hooks 中检查信任。', 'Review trust in Codex /hooks.')
                : 'Skill · SessionStart · ' + (c.name === 'agy' ? 'PreInvocation' : 'UserPromptSubmit') + ' · Stop'}
            </small>
          )}
          {c.configured && c.name !== 'dsh' && (
            <div>
              <small>
                {data.observed[c.name]
                  ? tr('最近触发', 'Last triggered') + ' · ' + new Date(data.observed[c.name]! * 1000).toLocaleString()
                  : tr('近 24 小时未观察到项目交接事件', 'No project hook observed in the last 24h')}
              </small>
            </div>
          )}
        </section>
      ))}
      <h3>
        <ShieldCheck size={16} />
        {tr('本机权限', 'Local access')}
      </h3>
      <p>{tr('共享一次，已接入的客户端即可跨会话按需读取该版本。撤回后停止提供。遗忘请求需在「待确认」中批准。','Shared versions are available across sessions until revoked. Review removal requests in Suggestions.')}</p>
      <label>
        <input
          data-mm-sensitive="true"
          data-mm-label={tr('允许直接写入', 'Allow direct writes')}
          disabled={busy}
          type="checkbox"
          checked={data.access.personal}
          onChange={(e) => grant('', e.target.checked)}
        />
        {tr('允许 CLI 直接写入个人记忆', 'Allow direct CLI writes to personal memory')}
      </label>
      <p>
        {tr(
          '启用项目后，接入的 CLI 能读写该项目的共享记忆。工作摘要仅在本机保留 24 小时。项目中共享的 Markdown 可能进入 Git。',
          'Enabled projects share notes with connected CLIs. Handoffs stay local for 24 hours. Shared project Markdown may enter Git.',
        )}
      </p>
      {projects.map((p) => (
        <label key={p.id} title={p.root}>
          <input
            data-mm-sensitive="true"
            data-mm-label={tr('项目接入', 'Project access')}
            type="checkbox"
            disabled={busy}
            checked={data.access.projects.some((x) => x.id === p.id)}
            onChange={(e) => grant(p.id, e.target.checked)}
          />
          {p.name} <small>{p.root}</small>
        </label>
      ))}
      {data.access.projects
        .filter((p) => data.legacyDaily[p.id])
        .map((p) => (
          <details key={p.id}>
            <summary data-mm-sensitive="true" data-mm-label={tr('旧日报', 'Old daily notes')}>
              {p.name} · {data.legacyDaily[p.id]} {tr('份旧日报', 'old daily notes')}
            </summary>
            <p>
              {tr(
                '先备份到本机，再移入项目的 memory/daily/。同名不同内容将保留两份。',
                'Back up locally, then move into memory/daily/. Conflicting copies stay separate.',
              )}
            </p>
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('备份并迁移', 'Back up and migrate')}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await call('memory_migrate_daily', { scopeId: p.id })
                  await reload()
                })
              }
            >
              {tr('备份并迁移', 'Back up and migrate')}
            </button>
          </details>
        ))}
      <details>
        <summary data-mm-sensitive="true" data-mm-label={tr('使用记录', 'Usage history')}>
          {tr('使用记录', 'Usage history')} ·{' '}
          {data.access.usage_days ? data.access.usage_days + tr(' 天', ' days') : tr('关闭', 'Off')}
        </summary>
        <p>
          {tr(
            '仅在本机记录 CLI 返回和修改的版本及时间，最多 500 条。不保留搜索词和正文。关闭即清空。',
            'Keep up to 500 local events with versions and times, without queries or content. Turning this off clears the history.',
          )}
        </p>
        <select
          data-mm-sensitive="true"
          data-mm-label={tr('保留期', 'Retention')}
          aria-label={tr('保留期', 'Retention')}
          disabled={busy}
          value={data.access.usage_days}
          onChange={(e) => {
            const days = Number(e.target.value)
            void run(async () => {
              await call('memory_retention', { days })
              await reload()
            })
          }}
        >
          {[0, 7, 30, 90].map((day) => (
            <option key={day} value={day}>
              {day ? day + tr(' 天', ' days') : tr('关闭', 'Off')}
            </option>
          ))}
        </select>
      </details>
      <details>
        <summary data-mm-sensitive="true" data-mm-label={tr('本机只读来源', 'Local read-only sources')}>
          {tr('本机只读来源', 'Local read-only sources')}
        </summary>
        <p>
          {tr(
            '仅供本人查看，摘录默认私有。清空目录即可断开。',
            'Local viewing only. Excerpts default to private. Clear a path to disconnect.',
          )}
        </p>
        {sources.map((k) =>
          k === 'dream' || k === 'context' ? (
            <div key={k}>
              <small>{label(k)}</small>
              <input
                data-mm-sensitive="true"
                data-mm-label={label(k)}
                aria-label={label(k)}
                value={cfg[k]}
                placeholder={tr('绝对目录', 'Absolute directory')}
                onChange={(e) => setCfg({ ...cfg, [k]: e.target.value })}
              />
            </div>
          ) : (
            <label key={k}>
              <input
                data-mm-sensitive="true"
                data-mm-label={label(k)}
                type="checkbox"
                checked={cfg[k]}
                onChange={(e) => setCfg({ ...cfg, [k]: e.target.checked })}
              />
              {label(k)}
            </label>
          ),
        )}
        <button
          data-mm-sensitive="true"
          data-mm-label={tr('保存来源', 'Save sources')}
          className="mem-primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await call('memory_sources', { sources: cfg })
              await reload()
              close()
            })
          }
        >
          {tr('保存来源', 'Save sources')}
        </button>
      </details>
      <button data-mm-sensitive="true" data-mm-label={tr('旧版资料库', 'Legacy library')} onClick={legacy}>
        {tr('旧版 SQLite 资料库', 'Legacy SQLite library')}
      </button>
    </Dialog>
  )
}

export function Organize({
  cards,
  subject,
  draft,
  close,
  reload,
}: Refresh & { cards: Note[]; subject?: Note; draft: (value: MemorySeed) => void }) {
  const { tr } = useCopy()
  const { run, error, busy } = useAction()
  const [undo, setUndo] = useState<Note[]>([])
  const [mergeId, setMergeId] = useState('')
  const others = cards.filter(
    (c) => c.source === 'bank' && active(c) && c.scopeId === subject?.scopeId && c.id !== subject?.id,
  )
  const otherNote = others.find((c) => c.id === mergeId)
  const groups = useMemo(() => {
    const unique = new Map<string, Note>()
    const candidates: { note: Note; kept: Note; exact: boolean }[] = []
    for (const c of cards) {
      if (c.source !== 'bank' || !active(c)) continue
      const key = JSON.stringify([c.scopeId, c.status, c.project, c.kind, c.title.trim().toLowerCase()])
      const other = unique.get(key)
      if (!other) unique.set(key, c)
      else
        candidates.push({
          note: c,
          kept: other,
          exact: c.body === other.body && c.pinned === other.pinned && !c.links.length && !other.links.length,
        })
    }
    return candidates
  }, [cards])
  return (
    <Dialog title={tr('整理记忆', 'Organize memory')} close={close}>
      <p>
        {tr(
          '检查当前列表的长期记忆。只在范围、共享状态和类型均相同时比较。本机处理，不调用模型。',
          'Check notes in this list within the same scope, access level and category. Local comparison only.',
        )}
      </p>
      <p>
        {groups.length
          ? tr('需要核对的条目', 'Items to review') + ' · ' + groups.length
          : tr('没有发现重复或同名冲突。', 'No duplicates or title conflicts found.')}
      </p>
      {subject?.source === 'bank' && active(subject) && (
        <details>
          <summary data-mm-sensitive="true" data-mm-label={tr('合并或拆分', 'Merge or split')}>
            {tr('合并或拆分', 'Merge or split')} · {subject.title}
          </summary>
          <p>
            {tr(
              '先生成一份私有草稿。原条目会保留，核对后可自行归档。',
              'Start a private draft. Originals stay unchanged until you choose to archive them.',
            )}
          </p>
          <button
            data-mm-sensitive="true"
            data-mm-label={tr('拆分为新记忆', 'Split into a new note')}
            disabled={busy}
            onClick={() =>
              draft({
                title: subject.title,
                kind: subject.kind,
                project: subject.project,
                scopeId: subject.scopeId,
                body: subject.body,
                links: [subject.id],
              })
            }
          >
            {tr('拆分为新记忆', 'Split into a new note')}
          </button>
          {others.length > 0 && (
            <div className="mem-buttons">
              <select
                data-mm-sensitive="true"
                data-mm-label={tr('同范围的记忆', 'Note in this scope')}
                aria-label={tr('同范围的记忆', 'Note in this scope')}
                value={mergeId}
                onChange={(e) => setMergeId(e.target.value)}
              >
                <option value="">{tr('选择同范围的另一条记忆', 'Select another note in the same scope')}</option>
                {others.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title} · {c.body.slice(0, 24)}
                  </option>
                ))}
              </select>
              <button
                data-mm-sensitive="true"
                data-mm-label={tr('合并为草稿', 'Merge into a draft')}
                disabled={busy || !otherNote}
                onClick={() =>
                  otherNote &&
                  draft({
                    title: subject.title,
                    kind: subject.kind,
                    project: subject.project,
                    scopeId: subject.scopeId,
                    body: subject.body + '\n\n' + otherNote.body,
                    links: [subject.id, otherNote.id],
                  })
                }
              >
                {tr('合并为草稿', 'Merge into a draft')}
              </button>
            </div>
          )}
        </details>
      )}
      {error}
      {groups.map(({ note, kept, exact }) => (
        <section key={keyOf(note)}>
          <strong>
            {note.title} · {exact ? tr('完全相同', 'Duplicate') : tr('需要核对', 'Check differences')}
          </strong>
          <p>{kept.body}</p>
          {!exact && <blockquote>{note.body}</blockquote>}
          {exact && (
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('归档重复项', 'Archive duplicate')}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const updated = await call<Note>('memory_change', {
                    scopeId: note.scopeId,
                    change: { op: 'archive', id: note.id, revision: note.revision },
                  })
                  setUndo((old) => [...old, { ...updated, scopeId: note.scopeId }])
                  await reload()
                })
              }
            >
              {tr('归档重复项', 'Archive duplicate')}
            </button>
          )}
        </section>
      ))}
      {undo.map((c) => (
        <button
          data-mm-sensitive="true"
          data-mm-label={tr('撤销并恢复为私有', 'Undo as private')}
          key={keyOf(c)}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await call('memory_change', {
                scopeId: c.scopeId,
                change: { op: 'restore', id: c.id, revision: c.revision },
              })
              setUndo((old) => old.filter((x) => x !== c))
              await reload()
            })
          }
        >
          {tr('撤销并恢复为私有', 'Undo as private')} · {c.title}
        </button>
      ))}
    </Dialog>
  )
}
