import type { VoiceHandlers, VoicePlan } from '../multimodal/workspace-bindings'
import { activeModal, one, sameName, useVoiceState, useWorkspaceVoice, voiceEdit, voicePlan } from '../multimodal/workspace-voice'
import type { ProjectAppChoice } from '../project-app/pages'
import { PageManager } from '../project-app/PagePlugins'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { ChatModelPick } from '../claude-chat-types'
import { backendDisplayName, isNativeRow, modelPickFromRow, modelRowForPick, projectModelDraft } from '../model-pick'
import { useModelSettings } from './useModelSettings'
import type { WorkspaceProject } from './types'
import { inNavigation } from '../project-app/navigation'
import { allowsChat } from '../project-app/navigation'
import type { ConfigureProject } from '../project-app/contract'
import { useI18n } from '../i18n/i18n'
import { IconInline } from '../icon-inline'
import { moveProjectFolder } from './project-surface'
import './project-settings-dialog.css'

type Operation = 'update' | 'rollback' | 'stop' | 'revoke'
type DraftFolder = { path: string; original?: { id: string; path: string } }
export type ProjectSettingsDraft = {
  project?: WorkspaceProject
  develop?: boolean
  webHomeId?: string
}

// These intents only prefill a local draft. The dialog remains responsible
// for validation and OS pickers. Only its existing Save button can persist it.
const draftActions = ['relocateFolder', 'addFolder', 'primaryFolder', 'unbindFolder',
  'showProjectPage', 'disableNewChat', 'inheritModel'] as const
type ProjectEditor = {
  session: object
  project: WorkspaceProject
  pendingModel: boolean
  resolve: (action: typeof draftActions[number], args: string[]) => VoicePlan | false | null | undefined
}
type Props = ProjectSettingsDraft & {
  voiceEditor?: RefObject<ProjectEditor | null>
  pages?: { id: string; title: string }[]
  pageMode?: string
  onClose: () => void
  onSave: (command: ConfigureProject, develop: boolean, modelChange?: { pick?: ChatModelPick }) => Promise<void>
  canDevelop: boolean
}

const basename = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path

const matchesPath = (path: string, label: string) => sameName(basename(path), label) || sameName(path, label)

export function useProjectDraftVoice(
  activeId: string | undefined, projects: WorkspaceProject[], open: (draft: ProjectSettingsDraft) => void,
) {
  const editor = useRef<ProjectEditor | null>(null)
  const handlers: VoiceHandlers = {}
  for (const action of draftActions) {
    handlers[action] = args => {
      const [label] = args
      const named = action === 'showProjectPage' || action === 'disableNewChat'
      const project = one(projects, item => named ? sameName(item.name, label) : item.id === activeId)
      if (!project || (action === 'showProjectPage' && !project.space?.home?.enabled)) return
      const paths = (project.space?.folders ?? [project]).map(folder => folder.path)
      const folder = !named && label ? one(paths, path => matchesPath(path, label)) : undefined
      if (!named && label && !folder) return
      if (action === 'unbindFolder' && (!folder || paths.indexOf(folder) < 1)) return
      if (action === 'addFolder' && paths.length >= 32) return
      if ((action === 'addFolder' || action === 'relocateFolder') && !window.desktop?.pickProjectDirectory) return
      return voicePlan([project.id, paths, folder], async context => {
        open({ project })
        if (!await context.wait(() => editor.current?.project === project)) return false
        const session = editor.current?.session
        if (action === 'inheritModel' && !await context.wait(() => !editor.current?.pendingModel, 4500)) return false
        if (!session || context.cancelled() || editor.current?.session !== session || editor.current.project !== project) return false
        const plan = editor.current.resolve(action, args)
        if (!plan) return false
        return plan.run(context)
      }, [project.name, folder && basename(folder)].filter(Boolean).join(' · '))
    }
  }
  useWorkspaceVoice(activeId && [activeId, projects.map(p => [p.id, p.name, p.path, p.space?.folders, p.space?.home?.root])], handlers)
  return editor
}

/** Keep the entire draft local until Main has validated every folder and accepted the binding. */
export function ProjectSettingsDialog({ pages = [], pageMode, project, develop, webHomeId, onClose, onSave, canDevelop, voiceEditor }: Props) {
  const { t, locale } = useI18n()
  const en = locale === 'en'
  const [showInNavigation, setShow] = useState(project ? inNavigation(project) : false)
  const [allowNewChat, setChat] = useState(project ? allowsChat(project) : true)
  const binding = project?.space?.home
  const [folders, setFolders] = useState<DraftFolder[]>(() => {
    if (!project) return []
    return (project.space?.folders ?? [project]).map(original => ({ path: original.path, original }))
  })
  const paths = folders.map(folder => folder.path)
  const folderIds = folders.map(({ path, original }) => original && original.path !== path ? original.id : null)
  const reconnecting = folderIds.some(id => id !== null)
  const moveFolder = (from: number, to: number) => {
    const ordered = moveProjectFolder(paths, from, to)
    setFolders(ordered.map(path => folders[paths.indexOf(path)]))
  }
  const [name, setName] = useState(project?.name ?? '')
  const [home, setHome] = useState<ConfigureProject['home'] | `web:${string}`>(
    webHomeId && pages.some(p => p.id === webHomeId) ? 'web:' + webHomeId as `web:${string}` :
    develop ? binding ? 'use' : 'create' : binding?.enabled ? 'use' : pages.some(p => 'web:' + p.id === pageMode) ? pageMode as `web:${string}` : 'default',
  )
  const [source, setSource] = useState('')
  const [apps, setApps] = useState<ProjectAppChoice[]>([])
  const [scanned, setScanned] = useState<string>()
  const [scanFailed, setScanFailed] = useState(false)
  const primaryPath = paths[0]
  const scanning = !!primaryPath && scanned !== primaryPath
  const manualHome = useRef(false)
  useEffect(() => {
    let active = true
    setSource('')
    setApps([])
    setError('')
    setScanFailed(false)
    setScanned(undefined)
    if (!primaryPath) return
    const discover = window.desktop?.discoverProjectApps
    const finish = (found: ProjectAppChoice[], failed = false) => {
      if (!active) return
      setApps(found)
      setScanFailed(failed)
      setScanned(primaryPath)
      if (found.length === 1) setSource(found[0].root)
      if (!project && !develop && !manualHome.current) setHome(found.length ? 'import' : 'default')
    }
    if (discover) void discover(primaryPath).then(found => finish(found), () => finish([], true))
    else finish([])
    return () => { active = false }
  }, [primaryPath, project?.id, develop])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const catalog = useModelSettings()
  const [savedModel, setSavedModel] = useState<{ path: string; pick?: ChatModelPick; failed?: boolean }>()
  const [modelChoice, setModelChoice] = useState<{ path?: string; pick?: ChatModelPick }>()
  // 用户选中的新目录尚未获准读取。已有项目只读取原主目录的设置，改名不重写默认值。
  useEffect(() => {
    if (!project?.path) return
    let current = true
    const path = project.path
    void window.desktop?.getAgentModeSettings?.(path).then(result => {
      if (current) setSavedModel(result.ok ? { path, pick: result.settings.projectModelPick } : { path, failed: true })
    }).catch(() => { if (current) setSavedModel({ path, failed: true }) })
    return () => { current = false }
  }, [project?.path])
  const unchangedRoot = project?.path && project.path === paths[0]
  const { known, current, change: modelChange } = projectModelDraft(paths[0], unchangedRoot ? savedModel : undefined, modelChoice)
  const selectedPick = current?.pick
  const selectedRow = modelRowForPick(catalog?.rows ?? [], selectedPick)
  const loadingModel = catalog === undefined || catalog?.checking || (unchangedRoot && savedModel?.path !== project?.path)
  const modelUnavailable = catalog === null || (unchangedRoot && savedModel?.failed)
  const staleChoice = Boolean(modelChange?.pick && !selectedRow)
  const locked = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const title = project ? en ? 'Project settings' : '项目设置' : en ? 'New project' : '新建项目'
  const foldersLabel = en ? 'Project folders' : '项目文件夹'
  const folderAdd = paths.length ? en ? 'Add folder' : '添加文件夹' : en ? 'Select or create a folder' : '选择或新建文件夹'
  const nameLabel = en ? 'Project name' : '项目名称'
  const homeLabel = en ? 'Project home' : '项目首页'
  const importLabel = en ? 'Import from another folder' : '从其他文件夹导入应用'
  const cancel = en ? 'Cancel' : '取消'
  const openEditor = home === 'create' || (Boolean(develop) && home === 'use')
  const saveLabel = openEditor ? en ? 'Save and develop' : '保存并开发' : project ? en ? 'Save' : '保存' : en ? 'Create project' : '创建项目'
  const actions: [Operation, string][] = [
    ['update', en ? 'Update from source' : '从源码更新'],
    ['rollback', en ? 'Restore previous version' : '恢复上一版'],
    ['stop', en ? 'Stop' : '停止运行'],
    ['revoke', en ? 'Revoke access' : '撤销授权'],
  ]
  const canSave = !scanning && paths.length > 0 && name.trim().length > 0 && (home !== 'import' || !!source) && (!openEditor || canDevelop) && !staleChoice
  const resetsAccess = binding?.enabled && (home !== 'use' ||
    JSON.stringify(paths) !== JSON.stringify(project?.space?.folders.map(folder => folder.path)))

  useLayoutEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    modal.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    return () => modal.close()
  }, [])

  async function run(task: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try { await task() }
    catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure)
      setError(/ENOENT|ENOTDIR/.test(message)
        ? en ? 'A folder or file is missing. Check the project folder or choose another app.' : '找不到所需的文件或文件夹，请检查项目位置或重新选择应用。'
        : message)
    }
    finally { locked.current = false; setBusy(false) }
  }

  const choose = (target?: number | 'source') => run(async () => {
    if (!window.desktop?.pickProjectDirectory) throw new Error(en ? 'Folder picker unavailable' : '无法打开文件夹选择器')
    const path = await window.desktop.pickProjectDirectory()
    if (!path || (typeof target === 'number' && path === paths[target])) return
    if (target === 'source') {
      const discover = window.desktop.discoverProjectApps
      if (!discover) { setHome('import'); setSource(path); return }
      const found = await discover(path).catch(() => {
        throw new Error(en ? 'Cannot read this folder. Check access or choose another.' : '无法读取这个文件夹，请检查访问权限或换一个文件夹。')
      })
      if (!found.length) throw new Error(en ? 'No usable app found. Choose a folder containing agentos.json.' : '这个文件夹里没有可用的应用，请选择包含 agentos.json 的应用文件夹。')
      setHome('import')
      setApps(previous => [...previous.filter(app => !found.some(item => item.root === app.root)), ...found])
      setSource(found.length === 1 ? found[0].root : '')
      return
    }
    if (paths.includes(path)) throw new Error(en ? 'This folder is already listed.' : '这个文件夹已在列表中。')
    if (!paths.length && modelChoice) setModelChoice({ ...modelChoice, path })
    setFolders(typeof target === 'number'
      ? folders.map((item, index) => index === target ? { ...item, path } : item)
      : [...folders, { path }])
    if (!name.trim() || (!project && target === 0 && name === basename(primaryPath))) setName(basename(path).slice(0, 120))
  })

  const more = useRef<HTMLDetailsElement>(null)
  const expandOptions = () => { if (more.current) more.current.open = true }
  const setDraftHome = (value: typeof home) => {
    manualHome.current = true
    setHome(value)
    setError('')
    setNotice('')
  }
  const draft = useVoiceState({ paths, showInNavigation, allowNewChat, home, modelChoice })
  const folderByName = (label: string) => one(paths, path => matchesPath(path, label))
  const handlers: VoiceHandlers = {
    relocateFolder: ([label]) => {
      const path = folderByName(label)
      if (!path || !window.desktop?.pickProjectDirectory) return
      const index = paths.indexOf(path)
      return voiceEdit(path, () => choose(index), () => draft.current.paths[index] && draft.current.paths[index] !== path)
    },
    addFolder: () => paths.length < 32 && window.desktop?.pickProjectDirectory &&
      voiceEdit(paths, () => choose(), () => draft.current.paths.length === paths.length + 1),
    primaryFolder: ([label]) => {
      const path = folderByName(label)
      if (path) return voiceEdit(path, () => moveFolder(paths.indexOf(path), 0), () => draft.current.paths[0] === path)
    },
    unbindFolder: ([label]) => {
      const path = folderByName(label)
      if (path && paths.indexOf(path) > 0) return voiceEdit(path,
        () => setFolders(folders.filter(item => item.path !== path)), () => !draft.current.paths.includes(path),
        name + ' · ' + basename(path))
    },
    showProjectPage: ([target]) => sameName(name, target) && !!binding?.enabled && voiceEdit(name,
      () => { expandOptions(); setShow(true) }, () => draft.current.showInNavigation),
    disableNewChat: ([target]) => sameName(name, target) && voiceEdit(name,
      () => { expandOptions(); setChat(false) }, () => !draft.current.allowNewChat),
    websiteHome: ([target]) => {
      const page = one(pages, p => sameName(p.title, target))
      if (page) return voiceEdit(page.id, () => setDraftHome(('web:' + page.id) as typeof home), () => draft.current.home === 'web:' + page.id)
    },
    inheritModel: () => !loadingModel && !modelUnavailable && !(known && !catalog?.rows.length && !selectedPick) &&
      voiceEdit(primaryPath, () => { expandOptions(); setModelChoice({ path: primaryPath }) },
        () => draft.current.modelChoice?.path === primaryPath && !draft.current.modelChoice?.pick),
  }
  useWorkspaceVoice(!busy && project && [project.id, paths, name, showInNavigation, allowNewChat, home, selectedPick], handlers, dialog)
  const session = useRef({})
  useLayoutEffect(() => {
    if (!voiceEditor || !project || busy) return
    const target: ProjectEditor = {
      session: session.current, project,
      pendingModel: !!loadingModel,
      resolve: (action, args) => {
        const originals = project.space?.folders ?? [project]
        if (locked.current || activeModal() !== dialog.current || name !== project.name || modelChoice ||
          paths.length !== originals.length || paths.some((path, index) => path !== originals[index]?.path)) return
        return handlers[action]?.(args)
      },
    }
    voiceEditor.current = target
    return () => { if (voiceEditor.current === target) voiceEditor.current = null }
  })

  const importButton = <button type="button" disabled={!primaryPath} data-testid="project-source" className="btn btn-ghost btn-compact"
    data-mm-label={importLabel} onClick={() => void choose('source')}><IconInline name="plus" />{importLabel}</button>

  const manage = (op: Operation) => run(async () => {
    if (!project || !window.desktop?.projectApp) throw new Error(en ? 'App unavailable' : '应用不可用')
    const result = await window.desktop.projectApp({ op, projectId: project.id })
    if (!result.ok) throw new Error(result.message)
    const messages = en
      ? { update: 'Build ready. The new version will be enabled once project home opens successfully.', rollback: 'The previous version is ready. It will be restored once project home opens successfully.', stop: 'Stopped. Enable it again from project home.', revoke: 'Access revoked. The source and data are intact.' }
      : { update: '新版已构建，项目首页打开成功后启用。', rollback: '上一版已就绪，项目首页打开成功后恢复。', stop: '已停止，可在项目首页重新启用。', revoke: '授权已撤销，源码和数据已保留。' }
    setNotice(messages[op])
  })

  return (
    <dialog ref={dialog} className="project-settings-dialog no-drag" data-testid="project-settings"
      aria-labelledby="project-settings-title" onCancel={event => { event.preventDefault(); if (!locked.current) onClose() }}>
      <form aria-busy={busy} onSubmit={event => {
        event.preventDefault()
        if (canSave) void run(() => onSave({
          type: 'project.configure', ...(project && { projectId: project.id }), name: name.trim(), paths, showInNavigation, allowNewChat,
          ...(home.startsWith('web:') ? { home: 'default' as const, webPageId: home.slice(4) } : { home: home as ConfigureProject['home'] }),
          ...(reconnecting && { folderIds }),
          ...(home === 'import' && { source }),
        }, openEditor, modelChange))
      }}>
        <h2 id="project-settings-title">{title}</h2>
        <div className="project-settings-scroll">
          <fieldset disabled={busy}>
            <div className="project-options-heading">
              <strong>{foldersLabel}</strong>
              <button type="button" className="btn btn-ghost btn-compact" data-testid="project-folder-add" data-mm-label={folderAdd}
                onClick={() => void choose()} disabled={paths.length >= 32}><IconInline name="plus" />{folderAdd}</button>
            </div>
            {!!paths.length && <ol aria-label={foldersLabel}>
              {paths.map((path, index) => {
                const folder = basename(path)
                const primary = en ? 'Primary' : '主文件夹'
                const setPrimary = en ? 'Set as primary' : '设为主文件夹'
                const reconnect = project ? en ? 'Relocate' : '重新定位' : en ? 'Change' : '更换'
                const remove = en ? 'Unlink' : '移除'
                const up = (en ? 'Move up ' : '上移 ') + folder
                const down = (en ? 'Move down ' : '下移 ') + folder
                return <li key={path} data-testid="project-folder">
                  <div className="project-folder-path">
                    <strong>{folder}</strong>
                    {index === 0 && <span>{primary}</span>}
                    <small title={path}>{path}</small>
                  </div>
                  <div className="project-folder-controls">
                    {index > 0 && <button type="button" className="btn btn-ghost btn-compact" data-testid="project-primary"
                      data-mm-label={setPrimary + ' ' + folder} onClick={() => moveFolder(index, 0)}>{setPrimary}</button>}
                    {paths.length > 2 && <>
                      <button type="button" className="btn btn-toolbar" title={up} aria-label={up} data-mm-label={up} disabled={!index}
                        onClick={() => moveFolder(index, index - 1)}><IconInline name="arrowUp" /></button>
                      <button type="button" className="btn btn-toolbar" title={down} aria-label={down} data-mm-label={down} disabled={index === paths.length - 1}
                        onClick={() => moveFolder(index, index + 1)}><IconInline name="arrowDown" /></button>
                    </>}
                    <button type="button" className="btn btn-ghost btn-compact" data-testid="project-relocate"
                      data-mm-label={reconnect + ' ' + folder} onClick={() => void choose(index)}>{reconnect}</button>
                    {index > 0 && <button type="button" className="btn btn-ghost btn-compact" data-testid="project-unlink"
                      data-mm-label={remove + ' ' + folder} onClick={() => setFolders(folders.filter(item => item.path !== path))}>{remove}</button>}
                  </div>
                </li>
              })}
            </ol>}
            {reconnecting && <p>{en
              ? 'Existing chats for relocated folders will use their new paths. App source stays in its original location.'
              : '这些文件夹中的旧对话将改用新位置。应用源码仍保留在原位置。'}</p>}
            {paths.length !== 1 && <p>{paths.length > 1
              ? en ? 'New chats start in the primary folder. Unlinking a folder keeps its files.' : '新对话使用主文件夹。移除关联不会删除磁盘上的文件。'
              : en ? 'Use the system picker to select an existing folder or create a new one.' : '在系统窗口中选择已有文件夹，或点击「新建文件夹」。'}</p>}
            <label>
              <strong>{nameLabel}</strong>
              <input value={name} maxLength={120} required data-mm-label={nameLabel} data-testid="project-name"
                onChange={event => setName(event.currentTarget.value)} placeholder={en ? 'Defaults to the folder name' : '默认使用文件夹名称'} />
            </label>
            {project && <PageManager home={project.space?.home?.enabled ? project.space.home.root : undefined} owner={project.id} en={en}/>}
            <label>
              <strong>{homeLabel}</strong>
              <select value={home} data-mm-label={homeLabel} data-testid="project-home"
                onChange={event => setDraftHome(event.currentTarget.value as typeof home)}>
                <option value="default">{en ? 'Default home' : '默认首页'}</option>
                {pages.map(page => <option key={page.id} value={'web:' + page.id}>{en ? 'Web page' : '网页'} · {page.title}</option>)}
                {binding
                  ? <option value="use">{en ? 'Use linked app' : '使用已绑定应用'}</option>
                  : <option value="create" disabled={!canDevelop}>{en ? 'Create with AI' : '用 AI 创建界面'}</option>}
                <option value="import">{en ? 'Use an existing app' : '使用已有应用'}</option>
                {binding && <option value="detach">{en ? 'Unlink app' : '解除应用绑定'}</option>}
              </select>
            </label>
            {home === 'create' && <p>{en
              ? 'Saving opens a separate development window. Source stays in the original primary folder under .agentos/pages/home. An existing app in that directory will be reused.'
              : '保存后打开独立开发窗口。源码保留在原主文件夹的 .agentos/pages/home 目录。目标目录已有应用时会复用。'}</p>}
            {scanning ? <p role="status">{en ? 'Looking for apps…' : '正在查找应用…'}</p> :
              home === 'import' ? <div className="project-app-choices">
                <p role="status">{apps.length
                  ? en ? `Found ${apps.length} ${apps.length === 1 ? 'app' : 'apps'}.${source ? '' : ' Choose one for your home.'}` : `已发现 ${apps.length} 个应用${source ? '' : '，请选择项目首页'}`
                  : !primaryPath ? en ? 'Choose a project folder first.' : '请先选择项目文件夹。'
                  : scanFailed ? en ? 'Could not read this folder. Check access or choose another folder.' : '无法读取项目文件夹，请检查权限或更换文件夹。'
                  : en ? 'No apps found. Choose another folder or use the default home.' : '未发现可用应用。可以从其他文件夹导入，或使用默认首页。'}</p>
                {apps.map(app => <label key={app.root} title={app.root}>
                  <input type="radio" name="project-app" data-mm-label={app.name} checked={source === app.root}
                    onChange={() => { setSource(app.root); setError('') }} />
                  <span>{app.name}</span>
                  {apps.some(other => other !== app && other.name === app.name) && <small>{app.root}</small>}
                </label>)}
                {source && !apps.length && <p>{source}</p>}
                {importButton}
              </div> : home === 'default' && primaryPath && !project && !apps.length &&
                <div className="project-app-choices"><p role="status">{scanFailed
                  ? en ? 'Could not check for apps. Check folder access.' : '无法查找应用，请检查文件夹访问权限。'
                  : en ? 'No apps found. You can create this project with the default home.' : '未发现可用应用，可以直接使用默认首页。'}</p>
                  {importButton}
                </div>}
            {binding && <>
              {home === 'use' && <p>{(en ? 'Source · ' : '源码 · ') + binding.root}</p>}
              {home === 'default' && <p>{en ? 'The linked app stays available for later use.' : '应用绑定保留，随时可以重新启用。'}</p>}
              {home === 'detach' && <p>{en ? 'This stops the app and removes its link. Source, app data and project folders are kept.' : '保存后停止应用并解除绑定。保留源码、应用数据和项目文件夹。'}</p>}
              {resetsAccess && <p>{en ? 'Saving stops the current backend and clears its permissions. A trusted backend needs approval to run again.' : '保存会停止当前应用后端并清除授权。再次运行可信后端需要重新确认。'}</p>}
              {binding.enabled && home === 'use' && <details data-testid="project-actions">
                <summary data-mm-label={en ? 'Manage app' : '管理应用'}>{en ? 'Manage app' : '管理应用'}</summary>
                <p>{en ? 'Stopping and revoking access take effect immediately. Updates and restores take effect once project home opens successfully and leave the source unchanged.' : '停止运行和撤销授权立即生效。更新和恢复在项目首页打开成功后生效，不会覆盖源码。'}</p>
                <div className="project-folder-controls">
                  {actions.map(([op, label]) => <button type="button" key={op} className={`btn btn-compact ${op === 'revoke' ? 'btn-danger' : 'btn-ghost'}`}
                    data-testid={'project-' + op} data-mm-label={label} onClick={() => void manage(op)}>{label}</button>)}
                </div>
              </details>}
            </>}
            <details ref={more} className="project-more-settings">
              <summary data-mm-label={en ? 'More settings' : '更多设置'}>{en ? 'More settings' : '更多设置'}</summary>
              <div className="project-navigation-options">
                <label><input type="checkbox" data-mm-label={en ? 'Show in navigation' : '显示在导航栏'} checked={showInNavigation} onChange={e => setShow(e.target.checked)} />
                  {en ? 'Show in navigation' : '显示在导航栏'}</label>
                <label><input type="checkbox" data-mm-label={en ? 'Allow new chats' : '允许添加对话'} checked={allowNewChat} onChange={e => setChat(e.target.checked)} />
                  {en ? 'Allow new chats' : '允许添加对话'}</label>
              </div>
              {typeof window !== 'undefined' && window.desktop?.saveAgentModeSettings && <label>
                <strong>{t('workspace.agentSettingsProjectModel')}</strong>
                <select data-testid="project-default-model" data-mm-label={t('workspace.agentSettingsProjectModel')}
                  value={!current ? 'keep' : selectedRow?.pickKey ?? (selectedPick ? 'unavailable' : '')}
                  disabled={Boolean(loadingModel || modelUnavailable || (known && !catalog?.rows.length && !selectedPick))}
                  onChange={event => {
                    const value = event.currentTarget.value
                    if (value === 'keep') { setModelChoice(undefined); return }
                    const row = catalog?.rows.find(item => item.pickKey === value)
                    if (value === '' || row) setModelChoice({ path: paths[0], pick: row ? modelPickFromRow(row) : undefined })
                  }}>
                  {!known && <option value="keep">
                    {en ? 'Keep this folder’s setting (global default if unset)' : '保留该文件夹已有设置（未设置时使用全局默认模型）'}
                  </option>}
                  {selectedPick && !selectedRow && <option disabled value="unavailable">
                    {[backendDisplayName(selectedPick.backendId), selectedPick.anthropicModel, t('chat.unavailablePick')].join(' · ')}
                  </option>}
                  <option value="">{t('workspace.agentSettingsProjectDefaultModel')}</option>
                  {catalog?.rows.map(row => <option key={row.pickKey} value={row.pickKey}>
                    {[backendDisplayName(row.backendId), row.headline, !isNativeRow(row) && row.metaLine].filter(Boolean).join(' · ')}
                  </option>)}
                </select>
                <p role="status">{modelUnavailable ? t('chat.errorGeneric') : loadingModel ? t('chat.loadingModels')
                  : staleChoice ? t('chat.modelUnavailable') : !catalog?.rows.length ? t('chat.noBackendModels')
                  : t('workspace.agentSettingsProjectModelHint')}</p>
              </label>}
            </details>
          </fieldset>
        </div>
        {error && <p className="project-options-error" role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <footer>
          <button type="button" className="btn btn-ghost" disabled={busy} data-mm-label={cancel} onClick={onClose}>{cancel}</button>
          <button type="submit" className="btn btn-primary" disabled={!canSave || busy} data-mm-label={saveLabel} data-testid="project-save">
            {busy ? en ? 'Please wait…' : '处理中…' : saveLabel}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
