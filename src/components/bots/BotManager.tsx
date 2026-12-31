import { one, sameName, useVoiceState, useWorkspaceVoice, voiceEdit } from '../../multimodal/workspace-voice'
import { BotDraftEntry } from './BotDraftEntry'
import type { BotSuggestion } from '../../bot-draft'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { botMemoryView, type BotDraft, type BotMemoryView, type BotProfile, type BotStoreCommand, type BotStoreResult } from '../../bot-profiles'
import { IconInline } from '../../icon-inline'
import { useI18n } from '../../i18n/i18n'
import { backendDisplayName, modelPickFromRow, resolveBackendId, sameModelPick } from '../../model-pick'
import { useCatalog } from '../collaboration/models'
import type { ThreadMetadata, WorkspaceProject } from '../types'
import { botError, draftOf, modelOptions, nameError, type MemoryDraft } from './editor'
import { BotMemories } from './BotMemories'
import { useBots } from './BotWorkspace'
import './bot-manager.css'

export type BotManagerProps = {
  profiles: BotProfile[]
  projects: WorkspaceProject[]
  threads: ThreadMetadata[]
  initialDraft?: BotSuggestion
  initialId?: string
  initialTab?: 'profile' | 'memory' | 'new'
  memoryQuery?: string
  suggestion?: { text: string; sourceThreadId: string; projectId?: string }
  onClose: () => void
  onProfiles: (profiles: BotProfile[]) => void
  onChat: (id: string) => void
  onOpenThread: (id: string) => void
}
type Confirm = { message: string; action: string; apply: () => void }
type Page = { draft?: BotSuggestion; id?: string; previousId?: string; copy?: BotProfile; memory?: boolean; suggestion?: MemoryDraft }
export type EditorActions = {
  tr: (zh: string, en: string) => string
  busy: boolean
  change: (dirty: boolean) => void
  confirm: (next: Confirm) => void
  run: (command: BotStoreCommand, message: string, done: (result: BotStoreResult) => void) => void
}

function ConfirmAction({ request, close }: { request: Confirm; close: () => void }) {
  const { locale } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} className="bot-confirm no-drag" aria-labelledby="bot-confirm-message"
      onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}>
      <p id="bot-confirm-message">{request.message}</p>
      <div className="bot-actions">
        <button type="button" className="btn btn-ghost" data-testid="bot-keep"
          data-mm-label={locale === 'en' ? 'Cancel' : '取消'} onClick={close}>
          {locale === 'en' ? 'Cancel' : '取消'}
        </button>
        <button type="button" className="btn btn-danger" data-testid="bot-confirm"
          data-mm-label={request.action} data-mm-sensitive="true"
          onClick={() => { close(); request.apply() }}>{request.action}</button>
      </div>
    </dialog>
  )
}

export function BotManager({
  profiles, projects, threads, initialDraft, initialId, initialTab, suggestion, memoryQuery, onClose, onChat, onProfiles, onOpenThread,
}: BotManagerProps) {
  const { locale } = useI18n()
  const tr = (zh: string, en: string) => locale === 'zh' ? zh : en
  const activeProjectId = useBots()?.workspace.activeProjectId
  // 切换 Bot 时沿用用户刚选的项目范围，避免回到当前项目并展示意外的记忆。
  const [memoryScope, setMemoryScope] = useState<BotMemoryView>(() =>
    botMemoryView(projects.find(p => !p.pathMissing && p.id === activeProjectId)?.id))
  const [search, setSearch] = useState(memoryQuery ?? '')
  const [page, setPage] = useState<Page>(() => ({
    draft: initialDraft,
    id: initialTab === 'new' ? undefined : initialId ?? (suggestion || initialTab === 'memory' ? undefined : profiles.find(p => !p.archived)?.id),
    memory: initialTab === 'memory' || !!suggestion, suggestion,
  }))
  const [dirty, setDirty] = useState(!!initialDraft)
  const [busy, setBusy] = useState(false)
  const [question, confirm] = useState<Confirm>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [version, reset] = useState(0)
  const locked = useRef(false)
  const alive = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const bot = profiles.find(p => p.id === page.id)
  const tabs = useRef<HTMLDivElement>(null)
  useEffect(() => {
    alive.current = true
    const modal = dialog.current!
    modal.showModal()
    return () => {
      alive.current = false
      modal.close()
    }
  }, [])
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [page.id, bot?.archived])
  function change(next: boolean) {
    setDirty(next)
    setNotice('')
    setError('')
  }
  function guard(action: () => void) {
    if (locked.current) return
    if (!dirty) return action()
    confirm({
      message: tr('放弃本次未保存的修改？', 'Discard your unsaved changes?'),
      action: tr('放弃修改', 'Discard changes'),
      apply: action,
    })
  }
  function show(next: Page, focus = false) {
    setPage(next)
    change(false)
    reset(v => v + 1)
    if (focus) requestAnimationFrame(() => tabs.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus())
  }
  function switchTab(memory: boolean, focus = false) {
    if (!!page.memory !== memory) guard(() => show({ id: page.id, memory }, focus))
  }
  // 写操作唯一入口。保存期间不接受第二次点击，关闭窗口后不再切换选中项。
  const run: EditorActions['run'] = async (command, message, done) => {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await window.botProfiles?.invoke(command)
      if (!alive.current) return
      if (!response) throw Error()
      if (!response.ok) { setError(response.message); return }
      onProfiles(response.value.profiles)
      done(response.value)
      setDirty(false)
      setNotice(message)
    } catch {
      if (alive.current) setError(tr('保存失败，请重试或重新打开 Bot 管理。', 'Could not save. Retry or reopen Bot manager.'))
    } finally {
      locked.current = false
      if (alive.current) setBusy(false)
    }
  }
  const actions: EditorActions = { tr, busy, change, confirm, run }
  const entry = (p: BotProfile) => (
    <button key={p.id} type="button" className="bot-manager-entry" data-testid="bot-entry"
      data-mm-label={tr('管理 Bot ' + p.name, 'Manage bot ' + p.name)} data-bot-id={p.id}
      disabled={busy} aria-current={page.id === p.id} title={p.name + ' · ' + p.role}
      onClick={() => { if (p.id !== page.id) guard(() => show({ id: p.id, memory: page.memory })) }}>
      <span aria-hidden="true">{Array.from(p.name)[0]}</span>
      <span><strong>{p.name}</strong><small>{p.role}</small></span>
    </button>
  )
  const archived = profiles.filter(p => p.archived)
  const active = profiles.filter(p => !p.archived)
  const currentPage = useVoiceState(page)
  useWorkspaceVoice(!dirty && !busy && !question && [page.id, version, active.map(p => [p.id, p.revision])], {
    duplicateBot: ([name]) => {
      const source = one(active, profile => sameName(profile.name, name))
      return source && voiceEdit([source.id, source.revision], () => guard(() => show({ copy: source })),
        () => currentPage.current.copy?.id === source.id && dialog.current?.querySelector('[data-testid=bot-name]'))
    },
  }, dialog)
  const close = tr('关闭 Bot 管理', 'Close Bot manager')
  return (
    <dialog ref={dialog} className="bot-manager no-drag" aria-labelledby="bot-manager-title" data-testid="bot-manager"
      onCancel={event => { event.preventDefault(); guard(onClose) }}>
      <div className="bot-manager-grid">
        <div className="bot-library">
          <header>
            <h2 id="bot-manager-title">{tr('Bot 管理', 'Bot manager')}</h2>
            <button type="button" data-testid="bot-add"
              data-mm-label={tr('打开添加 Bot 表单', 'Open new bot form')} className="btn btn-ghost btn-compact" disabled={busy}
              onClick={() => guard(() => show({ previousId: page.id ?? page.previousId }))}><IconInline name="plus" />{tr('添加', 'Add')}</button>
          </header>
          <div className="bot-library-list">
            {active.map(entry)}
            {!active.length && <p>{tr('还没有 Bot。添加一位助手，之后可以随时找它聊天。', 'Add a bot to start chatting with your own assistant.')}</p>}
            {!!archived.length && <>
              <small className="bot-library-caption">{tr('已归档', 'Archived')}</small>
              {archived.map(entry)}
            </>}
          </div>
        </div>
        <div className="bot-details">
          <header>
            {bot ? (
              <div ref={tabs} role="tablist" aria-label={bot.name} className="bot-tabs"
                data-mm-label={tr('切换 Bot 角色和记忆', 'Switch bot profile and memory tabs')} onKeyDown={event => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                event.preventDefault()
                switchTab(event.key === 'End' || (event.key !== 'Home' && !page.memory), true)
              }}>
                {(['profile', 'memory'] as const).map(key => {
                  const selected = (key === 'memory') === !!page.memory
                  return <button type="button" key={key} role="tab" disabled={busy} id={'bot-tab-' + key}
                    data-testid={'bot-tab-' + key}
                    data-mm-label={key === 'memory' ? tr('Bot 记忆', 'Bot memory') : tr('Bot 角色', 'Bot profile')}
                    aria-selected={selected} aria-controls="bot-editor-panel"
                    tabIndex={selected ? 0 : -1} onClick={() => switchTab(key === 'memory')}>
                    {key === 'memory' ? tr('记忆', 'Memory') : tr('角色', 'Profile')}
                  </button>
                })}
              </div>
            ) : <h2>{page.memory ? tr('查找 Bot 记忆', 'Find bot memories') : page.copy ? tr('复制为新 Bot', 'Duplicate bot') : tr('添加 Bot', 'Add bot')}</h2>}
            <button type="button" className="btn btn-toolbar" aria-label={close} title={close} data-testid="bot-close"
              data-mm-label={close}
              disabled={busy} onClick={() => guard(onClose)}><IconInline name="x" /></button>
          </header>
          <div id="bot-editor-panel" className="bot-editor-panel" key={version} role={bot ? 'tabpanel' : undefined}
            aria-labelledby={bot ? 'bot-tab-' + (page.memory ? 'memory' : 'profile') : undefined}>
            {(page.id || page.suggestion) && !bot ? (
              <p role="alert">{tr('找不到这位 Bot。请选择其他助手。', 'Bot unavailable. Please choose another bot.')}</p>
            ) : page.memory && !bot ? (
              <p role="status">{tr('请选择一位 Bot，再按项目查找。群聊不读取这些记忆。', 'Select a bot, then choose a project. Group chats never read these memories.')}</p>
            ) : bot && page.memory ? (
              <BotMemories {...actions} bot={bot} projects={projects} threads={threads} suggestion={page.suggestion}
                view={memoryScope} setView={setMemoryScope} query={search} setQuery={setSearch}
                openThread={id => guard(() => { onClose(); onOpenThread(id) })} />
            ) : (
              <ProfileForm {...actions} initialDraft={page.draft} projectId={activeProjectId} bot={bot} copy={page.copy} profiles={profiles}
                saved={id => show({ id })}
                duplicate={source => guard(() => show({ copy: source }))}
                cancel={() => guard(() => {
                  const previousId = bot?.id ?? page.copy?.id ?? page.previousId ?? active[0]?.id
                  if (previousId && (dirty || !bot)) show({ id: previousId })
                  else onClose()
                })}
                chat={id => guard(() => { onClose(); onChat(id) })} />
            )}
          </div>
          {error && <p role="alert" className="bot-feedback">{botError(error, tr)}</p>}
          <div role="status" aria-live="polite" className="bot-feedback">
            {busy ? tr('正在保存…', 'Saving…') : notice}
          </div>
        </div>
      </div>
      {question && <ConfirmAction request={question} close={() => confirm(undefined)} />}
    </dialog>
  )
}

type ProfileProps = EditorActions & {
  initialDraft?:BotSuggestion
  projectId?:string
  bot?: BotProfile
  profiles: BotProfile[]
  copy?: BotProfile
  saved: (id: string) => void
  duplicate: (source: BotProfile) => void
  cancel: () => void
  chat: (id: string) => void
}

function ProfileForm({ initialDraft, projectId, bot, profiles, copy, saved, duplicate, cancel, chat, tr, run, confirm, busy, change }: ProfileProps) {
  const [source] = useState(bot)
  const [draft, set] = useState<BotDraft>(() => initialDraft ?? draftOf(bot ?? copy, !!copy))
  const [fixed, setFixed] = useState(!!draft.modelPick)
  const [error, setError] = useState('')
  const nameInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!bot) requestAnimationFrame(() => {
      const input = nameInput.current
      if (!input) return
      const request = input.form?.querySelector<HTMLInputElement>('#bot-request')
      ;(request && !initialDraft ? request : input).focus()
    })
  }, [bot, initialDraft])
  const catalog = useCatalog(true)
  const rows = catalog?.rows ?? []
  const options = modelOptions(rows, draft.modelPick)
  const unavailable = fixed && !options.selected
  const stale = source?.revision !== bot?.revision
  const update = (patch: Partial<BotDraft>, nextFixed = fixed) => {
    const next = { ...draft, ...patch }
    set(next)
    setFixed(nextFixed)
    setError('')
    change(!!copy || next.name !== (bot?.name ?? '') || next.role !== (bot?.role ?? '') ||
      next.instructions !== (bot?.instructions ?? '') || nextFixed !== !!bot?.modelPick ||
      (nextFixed && !sameModelPick(next.modelPick, bot?.modelPick)))
  }
  const archive = (profile: BotProfile, archived: boolean) => {
    const apply = () => run({kind: 'archive', id: profile.id, revision: profile.revision, archived},
      archived ? tr('已归档，聊天记录已保留。', 'Archived. Chat history is preserved.') : tr('已恢复。', 'Restored.'),
      () => saved(profile.id))
    if (!archived) return apply()
    confirm({
      message: tr('归档「' + profile.name + '」并放弃未保存的修改？历史聊天和记忆将保留，之后可恢复。',
        'Archive ' + profile.name + ' and discard unsaved edits? You can restore it later. Its chats and memories will remain.'),
      action: tr('归档 Bot', 'Archive bot'), apply,
    })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy || bot?.archived || unavailable || stale) return
    const issue = nameError(draft.name, profiles, bot?.id)
    if (issue) {
      setError(issue === 'duplicate'
        ? tr('这个名字已被使用，请换一个。', 'This name is in use. Choose another.')
        : tr('请填写名字，不能包含 @ 或换行。', 'Enter a name without @ or line breaks.'))
      nameInput.current?.focus()
      return
    }
    if (!draft.role.trim() || !draft.instructions.trim() || draft.role.length > 120 || draft.instructions.length > 8000) {
      setError(tr('请填写职责和工作说明。', 'Enter a role and working instructions.'))
      return
    }
    run({
      kind: 'save', ...(source && {id: source.id, revision: source.revision}),
      draft: {
        name: draft.name.trim(), role: draft.role.trim(), instructions: draft.instructions.trim(),
        ...(fixed && draft.modelPick && {modelPick: draft.modelPick}),
      },
    }, bot ? tr('已保存，从下一条消息起生效。', 'Saved. Applies to the next message.') : tr('已添加 Bot。', 'Bot added.'),
    result => { if (result.savedId) saved(result.savedId) })
  }
  return (
    <form onSubmit={submit} className="bot-profile" noValidate>
      <div className="bot-scroll">
        {copy && <p>{tr('只复制角色和模型设置，聊天和记忆保持独立。', 'Copies only the profile and model preference. Chats and memories stay separate.')}</p>}
        {bot?.archived && <p>{tr('已归档。恢复后即可继续聊天或编辑。', 'Archived. Restore to edit this bot or start a chat.')}</p>}
        <fieldset disabled={busy || bot?.archived}>
          {!bot && !copy && <BotDraftEntry draft={draft} projectId={projectId} apply={update} tr={tr} />}
          <div className="bot-columns">
            <label>{tr('名字', 'Name')}
              <input data-testid="bot-name"
                data-mm-label={tr('Bot 名字', 'Bot name')} data-mm-sensitive="true" ref={nameInput} maxLength={40} required value={draft.name} autoComplete="off"
                onChange={e => update({ name: e.target.value })} placeholder={tr('例如，小满', 'e.g. Mia')} />
            </label>
            <label>{tr('擅长什么', 'Role')}
              <input data-testid="bot-role"
                data-mm-label={tr('Bot 职责', 'Bot role')} data-mm-sensitive="true" maxLength={120} required value={draft.role} onChange={e => update({role:e.target.value})}
                placeholder={tr('例如，用户研究', 'e.g. User research')} />
            </label>
          </div>
          <label>{tr('工作说明', 'Instructions')}
            <textarea data-testid="bot-instructions"
              data-mm-label={tr('Bot 工作说明', 'Bot instructions')} data-mm-sensitive="true" rows={4} maxLength={8000} required value={draft.instructions}
              placeholder={tr('分析访谈内容，区分用户原话和推测，标出需要再验证的结论。', 'Compare interview notes, separate evidence from assumptions, and flag claims to verify.')}
              onChange={e => update({instructions:e.target.value})} />
          </label>
          <div className="bot-options">
            <strong>{tr('使用的工具和模型', 'Tool and model')}</strong>
            <div className="bot-mode">
              <button type="button" data-testid="bot-follow"
                data-mm-label={tr('跟随默认设置', 'Use defaults')} aria-pressed={!fixed} onClick={() => update({},false)}>
                {tr('跟随默认设置', 'Use defaults')}
              </button>
              <button type="button" data-testid="bot-fixed"
                data-mm-label={tr('固定工具和模型', 'Use a fixed tool and model')} aria-pressed={fixed}
                onClick={() => update({modelPick: draft.modelPick ?? (rows[0] && modelPickFromRow(rows[0]))},true)}>
                {tr('固定配置', 'Fixed selection')}
              </button>
            </div>
          </div>
          {!fixed ? <p>{tr('在项目中跟随当前对话的选择。私聊使用默认设置。', 'Uses the chat selection in projects and the default for private chats.')}</p> :
            <div className="bot-columns">
              <label>{tr('工具（CLI）', 'Tool (CLI)')}
                <select data-testid="bot-cli"
                  data-mm-label={tr('工具（CLI）', 'Tool (CLI)')} value={options.tool ?? ''} disabled={!options.tools.length}
                  onChange={e => {
                    const first = rows.find(row => resolveBackendId(row.backendId) === e.target.value)
                    if (first) update({modelPick: modelPickFromRow(first)})
                  }}>
                  {!options.tools.includes(options.tool) && <option value={options.tool ?? ''} disabled>
                    {options.tool ? backendDisplayName(options.tool) : tr('请选择工具', 'Choose a tool')}
                  </option>}
                  {options.tools.map(id => <option key={id} value={id}>{backendDisplayName(id)}</option>)}
                </select>
              </label>
              <label>{tr('模型', 'Model')}
                <select data-testid="bot-model"
                  data-mm-label={tr('Bot 模型', 'Bot model')} value={options.selected?.pickKey ?? ''} disabled={!options.choices.length}
                  onChange={e => {
                    const row = options.choices.find(row => row.pickKey === e.target.value)
                    if (row) update({modelPick: modelPickFromRow(row)})
                  }}>
                  {unavailable && <option value="" disabled>{draft.modelPick?.anthropicModel ?? tr('请选择型号', 'Select a model')}</option>}
                  {options.choices.map(r => <option key={r.pickKey} value={r.pickKey}>
                    {r.headline}{r.metaLine && r.metaLine !== backendDisplayName(r.backendId) ? ' · ' + r.metaLine : ''}
                  </option>)}
                </select>
              </label>
            </div>}
        </fieldset>
        {fixed && !catalog && <p role="status">{tr('正在读取可用型号…', 'Loading available models…')}</p>}
        {unavailable && catalog && <p role="alert">{tr('请重新选择可用的工具和型号，或到「设置 → 模型与工具」检查配置。', 'Choose an available tool and model or check Settings → Models and tools.')}</p>}
      </div>
      {stale && <p role="alert" className="bot-feedback">{tr('资料已更新，请取消本次编辑后重试。', 'This bot changed elsewhere. Cancel these edits and try again.')}</p>}
      {error && <p role="alert" className="bot-feedback">{error}</p>}
      <footer className="bot-actions">
        {bot?.archived ? <button type="button" data-testid="bot-restore"
          data-mm-label={tr('恢复 Bot', 'Restore bot')} data-mm-sensitive="true" disabled={busy} className="btn btn-primary"
          onClick={() => archive(bot,false)}>{tr('恢复 Bot', 'Restore bot')}</button> :
        <>
          {bot && <>
            <button type="button" data-testid="bot-copy"
              data-mm-label={tr('复制 Bot', 'Duplicate bot')} disabled={busy} className="btn btn-ghost" onClick={() => duplicate(bot)}>{tr('复制', 'Duplicate')}</button>
            <button type="button" data-testid="bot-archive"
              data-mm-label={tr('归档 Bot', 'Archive bot')} data-mm-sensitive="true" disabled={busy} className="btn btn-ghost" onClick={() => archive(bot,true)}>{tr('归档', 'Archive')}</button>
            <button type="button" data-testid="bot-chat"
              data-mm-label={tr('与 Bot 新聊天', 'New chat with bot')} disabled={busy || unavailable || stale} className="btn btn-ghost"
              onClick={() => chat(bot.id)}><IconInline name="message" />{tr('新聊天', 'New chat')}</button>
          </>}
          <div className="bot-submit">
            <button type="button" data-testid="bot-cancel"
              data-mm-label={tr('取消编辑 Bot', 'Cancel bot editing')} disabled={busy} className="btn btn-ghost" onClick={cancel}>{tr('取消', 'Cancel')}</button>
            <button type="submit" data-testid="bot-save"
              data-mm-label={bot ? tr('保存 Bot 修改', 'Save bot changes') : tr('确认添加 Bot', 'Confirm adding bot')} data-mm-sensitive="true" disabled={busy || unavailable || stale} className="btn btn-primary">
              {bot ? tr('保存修改', 'Save changes') : tr('添加 Bot', 'Add bot')}
            </button>
          </div>
        </>}
      </footer>
    </form>
  )
}
