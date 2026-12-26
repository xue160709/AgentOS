import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { BotMemory, BotProfile, BotStoreResult } from '../../bot-profiles'
import { IconInline } from '../../icon-inline'
import type { ThreadMetadata, WorkspaceProject } from '../types'
import type { EditorActions } from './BotManager'
import { botError, editMemory, memoryCommand, memoryProjects, needsScopeApproval, reviewDraft, type MemoryDraft } from './editor'

type Props = EditorActions & {
  bot: BotProfile
  projects: WorkspaceProject[]
  threads: ThreadMetadata[]
  suggestion?: MemoryDraft
  openThread: (id: string) => void
}
type MemoryList = { items: BotMemory[]; revision: number }

function unpack(result: BotStoreResult, botId: string): MemoryList {
  const profile = result.profiles.find(p => p.id === botId)
  if (!profile || !result.memories) throw Error()
  return { items: result.memories, revision: profile.revision }
}

export function BotMemories({ bot, projects, threads, suggestion, openThread, busy, tr, change, run, confirm }: Props) {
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
        const response = await window.botProfiles?.invoke({ kind: 'memories', id: bot.id })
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
  }, [bot.id, attempt])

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
  const full = (list?.items.length ?? 0) >= 100
  const stale = !!list && list.revision !== bot.revision
  const all = tr('所有项目和私聊', 'All projects and private chats')
  const missing = tr('原项目不可用', 'Original project unavailable')
  const editing = !!draft
  useEffect(() => {
    if (editing && list) input.current?.focus()
  }, [editing, list])
  const update = (next?: MemoryDraft) => {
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
    run(command, tr('记忆已保存，从下一条消息起生效。', 'Memory saved. Applies to the next message.'), finish)
  }
  function forget(item: BotMemory) {
    if (!canWrite) return
    confirm({
      message: tr('让「' + bot.name + '」忘记这条记忆？原聊天将保留。', 'Ask ' + bot.name + ' to forget this memory? The original chat will remain.'),
      action: tr('忘记', 'Forget'),
      apply: () => run({ kind: 'forget', id: bot.id, revision: bot.revision, memoryId: item.id },
        tr('已忘记，原聊天已保留。', 'Memory removed. Original chat preserved.'), finish),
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
          disabled={!canWrite || full} onClick={() => update({ text: '' })}>
          <IconInline name="plus" />{tr('添加记忆', 'Add memory')}
        </button>}
      </div>
      <p>{tr('仅这位 Bot 在选定范围内使用。群聊不会读取这些记忆。',
        'Only this bot uses these memories, within their selected scope. Group chats never use them.')}</p>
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
        {full && !bot.archived && <p role="alert">{tr('已有 100 条记忆，忘记一条后才能再添加。', '100 memories saved. Remove one to add another.')}</p>}
        {draft && !bot.archived ? (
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
            {!list.items.length && <p className="bot-memory-empty">{tr('还没有记忆。可以手动添加，也可以在聊天里选择要记住的内容。',
              'No memories yet. Add one here or choose what to remember from a chat.')}</p>}
            {list.items.map((item, index) => {
              const project = projects.find(p => p.id === item.projectId && !p.pathMissing)
              return <article key={item.id} data-testid="bot-memory-row">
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
