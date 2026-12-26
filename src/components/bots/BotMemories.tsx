import { useEffect, useRef, useState, type FormEvent } from 'react'
import { botMemoryView, type BotMemory, type BotMemoryView, type BotProfile, type BotStoreResult } from '../../bot-profiles'
import { IconInline } from '../../icon-inline'
import type { ThreadMetadata, WorkspaceProject } from '../types'
import type { EditorActions } from './BotManager'
import { botError, editMemory, memoryCommand, memoryProjects, needsScopeApproval, reviewDraft, type MemoryDraft } from './editor'

type Props = EditorActions & {
  bot: BotProfile
  projects: WorkspaceProject[]
  threads: ThreadMetadata[]
  suggestion?: MemoryDraft
  view: BotMemoryView
  setView: (view: BotMemoryView) => void
  query: string
  setQuery: (value: string) => void
  openThread: (id: string) => void
}
type MemoryList = { items: BotMemory[]; revision: number; canAddMemory: boolean }

function unpack(result: BotStoreResult, botId: string): MemoryList {
  const profile = result.profiles.find(p => p.id === botId)
  if (!profile || !result.memories || typeof result.canAddMemory !== 'boolean') throw Error()
  return { items: result.memories, revision: profile.revision, canAddMemory: result.canAddMemory }
}

export function BotMemories({ bot, projects, threads, suggestion, view, setView, query, setQuery, openThread, busy, tr, change, run, confirm }: Props) {
  const available = memoryProjects(projects)
  const currentProject = available.find(p => botMemoryView(p.id) === view)
  const [savedId, setSavedId] = useState('')
  const savedRow = useRef<HTMLElement>(null)
  const [list, setList] = useState<MemoryList>()
  const [attempt, retry] = useState(0)
  const [error, setError] = useState<string>()
  const [draft, setDraft] = useState<MemoryDraft | undefined>(() => bot.archived ? undefined : reviewDraft(suggestion, threads))
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    let cancelled = false
    setError(undefined)
    setList(undefined)
    async function load() {
      try {
        const response = await window.botProfiles?.invoke({ kind: 'memories', id: bot.id, view })
        if (cancelled) return
        if (!response) throw Error()
        if (response.ok) setList(unpack(response.value, bot.id))
        else setError(response.message)
      } catch {
        if (!cancelled) setError('')
      }
    }
    void load()
    return () => { cancelled = true }
  }, [bot.id, attempt, view, currentProject?.path])

  const source = (threadId?: string) => threads.find(t => t.id === threadId)
  const sourceThread = source(draft?.sourceThreadId)
  const choices = memoryProjects(projects, sourceThread?.projectId)
  const lostSource = !!draft?.sourceThreadId && !sourceThread
  const projectChoice = choices.find(p => p.id === draft?.projectId)
  const lostProject = !!draft?.projectId && !projectChoice
  const paused = draft && needsScopeApproval(draft)
  const pausedNote = (available: boolean) => available
    ? tr('项目目录已变更，记忆已暂停。', 'The project folder changed. This memory is paused.')
    : tr('原项目不可用，记忆已暂停。', 'The original project is unavailable. This memory is paused.')
  const approval = tr('允许新目录使用这条记忆', 'Allow the new folder to use this memory')
  const full = list?.canAddMemory === false
  const stale = !!list && list.revision !== bot.revision
  const all = tr('所有项目和私聊', 'All projects and private chats')
  const terms = query.trim().toLowerCase().split(/\s+/)
  const matches = list?.items.filter(item => terms.every(term => item.text.toLowerCase().includes(term))) ?? []
  const missing = tr('原项目不可用', 'Original project unavailable')
  const editing = !!draft && (!!draft.id || !full)
  useEffect(() => {
    if (editing && list) input.current?.focus()
  }, [editing, list])
  const update = (next?: MemoryDraft) => {
    setSavedId('')
    setDraft(next)
    change(!!next && !!(next.id || next.text || next.projectId))
  }
  const finish = (result: BotStoreResult) => {
    setList(unpack(result, bot.id))
    setDraft(undefined)
  }
  const command = draft && memoryCommand(bot, lostSource ? { ...draft, sourceThreadId: undefined } : draft, choices)
  const canWrite = !busy && !bot.archived && !!list && !stale
  const blocked = !canWrite || !command || (!draft?.id && (full || lostSource))
  function save(event: FormEvent) {
    event.preventDefault()
    if (blocked || !command) return
    if (command.kind !== 'remember') return
    const next = botMemoryView(command.projectId)
    const location = bot.name + ' · ' + (projectChoice?.name ?? all)
    run({ ...command, view: next }, tr('已保存到 ', 'Saved to ') + location, result => {
      finish(result)
      setView(next)
      setQuery('')
      setSavedId(result.memories?.[0]?.id ?? '')
    })
  }
  function forget(item: BotMemory) {
    if (!canWrite) return
    confirm({
      message: tr('让「' + bot.name + '」忘记这条记忆？原聊天将保留。', 'Ask ' + bot.name + ' to forget this memory? The original chat will remain.'),
      action: tr('忘记', 'Forget'),
      apply: () => run({ kind: 'forget', id: bot.id, revision: bot.revision, memoryId: item.id, view },
        tr('已忘记，原聊天已保留。', 'Memory removed. Original chat preserved.'), result => {
          setSavedId('')
          finish(result)
        }),
    })
  }
  function renderSource(item: MemoryDraft) {
    if (!item.sourceThreadId) return <small>{tr('手动添加', 'Added manually')}</small>
    const thread = source(item.sourceThreadId)
    if (thread?.archivedAt) return <small>{tr('来自已归档的「' + thread.title + '」', 'From archived chat “' + thread.title + '”')}</small>
    return thread ? <button type="button" className="bot-source" disabled={busy} data-testid="bot-memory-source"
      data-mm-label={tr('打开记忆来源对话', 'Open source chat')} data-mm-sensitive="true"
      onClick={() => openThread(thread.id)} title={thread.title}>
      {tr('来自「' + thread.title + '」', 'From “' + thread.title + '”')}
    </button> : <small>{tr('原聊天不可用', 'Original chat unavailable')}</small>
  }
  return (
    <div className="bot-memories bot-scroll">
      <div className="bot-options">
        <h3>{tr(bot.name + ' 的记忆', 'Memories for ' + bot.name)}</h3>
        {!editing && !bot.archived && <button type="button" className="btn btn-ghost" data-testid="bot-memory-add"
          data-mm-label={tr('添加记忆', 'Add memory')}
          disabled={!canWrite || full} onClick={() => update({ text: '', projectId: currentProject?.id })}>
          <IconInline name="plus" />{tr('添加记忆', 'Add memory')}
        </button>}
      </div>
      <p>{tr('仅这位 Bot 在选定范围内使用。群聊不会读取这些记忆。',
        'Only this bot uses these memories, within their selected scope. Group chats never use them.')}</p>
      {!editing && <div className="bot-columns">
        <label>{tr('查找范围', 'Search in')}
          <select data-testid="bot-memory-filter" data-mm-label={tr('Bot 记忆范围', 'Bot memory scope')}
            data-mm-sensitive="true" value={view} disabled={busy}
            onChange={event => {
              setList(undefined)
              setSavedId('')
              change(false)
              setView(event.target.value as BotMemoryView)
            }}>
            <option value="general">{tr('通用记忆', 'General memories')}</option>
            {!currentProject && view.startsWith('project:') && <option value={view} disabled>{missing}</option>}
            {available.map(p => <option key={p.id} value={botMemoryView(p.id)}>
              {tr('仅限项目 · ', 'Project only · ')}{p.name}
            </option>)}
            <option value="paused">{tr('已暂停的记忆', 'Paused memories')}</option>
          </select>
        </label>
        <label>{tr('搜索这位 Bot 的记忆', 'Search this bot’s memories')}
          <input type="search" value={query} data-testid="bot-memory-query" data-mm-sensitive="true"
            data-mm-label={tr('查找 Bot 记忆', 'Find bot memories')}
            onChange={event => { setQuery(event.target.value); setSavedId('') }} />
        </label>
      </div>}
      {error !== undefined ? <div>
        <p role="alert">{botError(error, tr) || tr('读取记忆失败。', 'Could not load memories.')}</p>
        <button type="button" className="btn btn-ghost" data-mm-label={tr('重新读取记忆', 'Retry loading memories')}
          onClick={() => retry(n => n + 1)}>{tr('重试', 'Retry')}</button>
      </div> : !list ? <p role="status">{tr('正在读取记忆…', 'Loading memories…')}</p> :
      stale ? <p role="alert">{tr('资料已在别处更新。请重新打开 Bot 管理后再操作。', 'This bot changed elsewhere. Reopen Bot manager before editing.')}</p> :
      <>
        {list.items.reduce((sum, item) => sum + item.text.length + 3, 0) > 8000 &&
          <p>{tr('每次优先使用范围内最近编辑的记忆，合计最多约 8,000 字。',
            'Each reply uses the most recently edited memories in scope, up to about 8,000 characters.')}</p>}
        {full && !bot.archived && <p role="status" data-testid="bot-memory-full">{tr(
          '这位 Bot 的记忆已满。仍可编辑已有记忆，忘记一条后可继续添加。',
          'This bot’s memory is full. You can still edit entries or remove one to add another.',
        )}</p>}
        {editing && draft && !bot.archived ? (
          <form onSubmit={save} className="bot-memory-form" noValidate>
            <fieldset disabled={busy}>
              <label>{draft.id ? tr('编辑记忆', 'Edit memory') : draft.sourceThreadId
                ? tr('确认要记住的内容', 'Review before saving') : tr('记住什么', 'What to remember')}
                <textarea ref={input} data-testid="bot-memory-text"
                  data-mm-label={tr('记忆内容', 'Memory text')} data-mm-sensitive="true" rows={4} maxLength={2000} required value={draft.text}
                  placeholder={tr('例如，先给摘要，再列出证据。', 'e.g. Start with a summary, then show the evidence.')}
                  onChange={event => update({ ...draft, text: event.target.value })} />
              </label>
              {draft.text.trim().length > 2000 && <p role="alert">{tr('请精简到 2,000 字以内。', 'Shorten to 2,000 characters or fewer.')}</p>}
              <label>{tr('使用范围', 'Use in')}
                <select data-testid="bot-memory-scope"
                  data-mm-label={tr('记忆使用范围', 'Memory scope')} data-mm-sensitive="true" value={draft.projectId ?? ''}
                  onChange={event => update({ ...draft, projectId: event.target.value || undefined, approvedPath: undefined })}>
                  {lostProject && <option value={draft.projectId} disabled>{missing}</option>}
                  <option value="">{all}</option>
                  {choices.map(p => <option key={p.id} value={p.id}>{tr('仅限项目 · ', 'Project only · ')}{p.name}</option>)}
                </select>
              </label>
              {paused && <div className="bot-memory-approval">
                <p className="bot-memory-paused" data-testid="bot-memory-paused" role="status">{pausedNote(!!projectChoice)}</p>
                {projectChoice?.path && <>
                  <small id="bot-memory-directory">{projectChoice.path}</small>
                  <label>
                    <input type="checkbox" data-testid="bot-memory-allow-scope"
                      data-mm-label={approval} data-mm-sensitive="true" aria-describedby="bot-memory-directory"
                      checked={draft.approvedPath === projectChoice.path}
                      onChange={event => update({ ...draft, approvedPath: event.target.checked ? projectChoice.path : undefined })} />
                    {approval}
                  </label>
                </>}
              </div>}
              {lostProject && <p role="alert">{tr('请选择新的使用范围。', 'Choose a new scope.')}</p>}
              {draft.sourceThreadId && <div>{renderSource(draft)}</div>}
              {lostSource && <p role="alert">{draft.id
                ? tr('保存后将移除失效的来源链接。', 'Saving will remove the broken source link.')
                : tr('请取消后从可用的聊天重新添加。', 'Cancel and try again from an available chat.')}</p>}
            </fieldset>
            <div className="bot-actions">
              <button type="button" className="btn btn-ghost" data-testid="bot-cancel"
                data-mm-label={tr('取消编辑记忆', 'Cancel memory editing')} disabled={busy}
                onClick={() => update()}>{tr('取消', 'Cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="bot-memory-save"
                data-mm-label={draft.id ? tr('保存记忆修改', 'Save memory changes') : tr('确认记住', 'Save memory')} data-mm-sensitive="true" disabled={blocked}>
                {draft.id ? tr('保存修改', 'Save changes') : tr('确认记住', 'Save memory')}
              </button>
            </div>
          </form>
        ) : (
          <>
            {savedId && matches.some(item => item.id === savedId) && <button type="button" className="bot-source"
              data-testid="bot-memory-original" data-mm-label={tr('查看原记录', 'View original')}
              onClick={() => { savedRow.current?.focus(); savedRow.current?.scrollIntoView({ block: 'nearest' }) }}>
              {tr('查看原记录', 'View original')}
            </button>}
            {!matches.length && <p role="status" className="bot-memory-empty">{query.trim()
              ? tr('这位 Bot 在所选范围内没有匹配的记忆。', 'No matching memories for this bot in the selected scope.')
              : tr('所选范围内还没有记忆。', 'No memories in this scope yet.')}</p>}
            {matches.map((item, index) => {
              const project = projects.find(p => p.id === item.projectId && !p.pathMissing)
              return <article key={item.id} data-testid="bot-memory-row" data-mm-sensitive="true"
                ref={item.id === savedId ? savedRow : undefined} tabIndex={-1}>
                {item.scopeUnavailable && <p className="bot-memory-paused" data-testid="bot-memory-paused">
                  {pausedNote(!!project)}
                </p>}
                <div className="bot-memory-text">{item.text}</div>
                <div className="bot-memory-meta">
                  <small>{item.projectId ? (project ? tr('仅限项目 · ', 'Project only · ') + project.name : missing) : all}</small>
                  {renderSource(item)}
                  {!bot.archived && <>
                    <span className="bot-space" />
                    <button type="button" className="btn btn-ghost btn-compact" data-testid="bot-memory-edit"
                      data-mm-label={tr('编辑第 ' + (index + 1) + ' 条记忆', 'Edit memory ' + (index + 1))} data-mm-sensitive="true"
                      disabled={busy} onClick={() => update(editMemory(item))}>{tr('编辑', 'Edit')}</button>
                    <button type="button" className="btn btn-ghost btn-compact" data-testid="bot-memory-forget"
                      data-mm-label={tr('忘记第 ' + (index + 1) + ' 条记忆', 'Forget memory ' + (index + 1))} data-mm-sensitive="true"
                      disabled={busy} onClick={() => forget(item)}>{tr('忘记', 'Forget')}</button>
                  </>}
                </div>
              </article>
            })}
          </>
        )}
      </>}
    </div>
  )
}
