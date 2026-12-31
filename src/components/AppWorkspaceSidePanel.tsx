import { fileNamed, one, useVoiceState, useWorkspaceVoice, voiceEdit, voiceNumber } from '../multimodal/workspace-voice'
import { FileActions } from './WorkspaceFileActions'
import { SideMedia } from './SideMedia'
import type { Media } from '../workspace-media'
import {
  useCallback,
  useImperativeHandle,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { useLabels } from './collaboration/labels'
import { sideChatAliases } from './sidebar-navigation'
import { IconInline } from '../icon-inline'
import { useI18n } from '../i18n/i18n'
import type { AppFileTreePaneHandle } from './AppFileTreePane'
import type { WorkspaceProject } from './types'
import { SideBrowser } from './SideBrowser'
import './side-tabs.css'

const SideTerminal = lazy(() => import('./SideTerminal'))
type Fixed = 'files' | 'btw' | 'team'
type Tool = 'browser' | 'terminal' | 'media'
export type OpenMedia = (media: Media, folder?: string) => void
type ToolId = `tool-${string}`
type Tab = {
  id: ToolId
  project: string
  kind: Tool
  partition: string
  number: number
  lease?: string
  title?: string
  media?: Media & { folder?: string }
}
function actionSource(tab?: Tab) {
  return tab?.media?.remote ? tab.media.source : tab?.lease
}
export type WorkspaceSidePanelTab = Fixed | 'start' | ToolId
type Props = {
  project: WorkspaceProject
  projects: WorkspaceProject[]
  open: boolean
  activeTab: WorkspaceSidePanelTab
  onActiveTabChange: (tab: WorkspaceSidePanelTab) => void
  onClose: () => void
  mediaRef: RefObject<OpenMedia | null>
  filePaneRef: RefObject<AppFileTreePaneHandle | null>
  filesPane: ReactNode
  discussion?: ReactNode
}
function SymbolIcon({ kind }: { kind: Fixed | Tool | 'start' }) {
  if (kind === 'media') return <IconInline name="file" />
  if (kind === 'files' || kind === 'browser') return <IconInline name={kind === 'files' ? 'folder' : 'globe'} />
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {kind === 'terminal' ? (
        <path d="m4 5 7 7-7 7m9 0h7" />
      ) : kind === 'start' ? (
        <>
          <circle cx="12" cy="12" r="10" />
          <path d="m16 8-3 6-5 2 3-6Z" />
        </>
      ) : (
        <path d="M5 4h14q2 0 2 2v10q0 2-2 2H10l-5 4v-4q-2 0-2-2V6q0-2 2-2Zm3 5h8m-8 4h4" />
      )}
    </svg>
  )
}

export function AppWorkspaceSidePanel({
  project,
  projects,
  open,
  activeTab,
  onActiveTabChange: select,
  discussion,
  onClose,
  mediaRef,
  filePaneRef,
  filesPane,
}: Props) {
  const { t, locale } = useI18n()
  const label = useLabels()
  const zh = locale === 'zh'
  const [tabs, setTabs] = useState<Tab[]>([])
  const [width, setWidth] = useState<number>()
  const strip = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const local = tabs.filter((tab) => tab.project === project.id)
  const source = actionSource(local.find(tab => tab.id === activeTab))
  const onLease = useCallback((id: string, lease: string) => {
    setTabs(old => old.map(tab => tab.id === id ? { ...tab, lease } : tab))
  }, [])
  const fixed: Fixed[] = discussion ? ['files', 'btw', 'team'] : ['files']
  const names = {
    media: zh ? '预览' : 'Preview',
    files: label('files'),
    btw: label('btw'),
    team: label('teamTab'),
    start: zh ? '开始' : 'Start',
    browser: zh ? '浏览器' : 'Browser',
    terminal: zh ? '终端' : 'Terminal',
  }
  const actions: [Fixed | Exclude<Tool, 'media'>, string, string][] = [
    [
      'files',
      zh ? '工作区文件' : 'Workspace files',
      zh ? '浏览项目中的文件夹和文件' : 'Browse project folders and files',
    ],
    [
      'terminal',
      zh ? '新建终端' : 'New terminal',
      zh ? '在「' + project.name + '」主目录运行命令' : 'Run commands in ' + project.name,
    ],
    ['browser', names.browser, zh ? '打开网页或本地服务' : 'Visit a website or local service'],
    ['btw', names.btw, label('btwHint')],
    ['team', names.team, zh ? '联系其他对话' : 'Work with other threads'],
  ]
  useEffect(() => {
    setTabs((old) =>
      old.every((tab) => projects.some((p) => p.id === tab.project))
        ? old
        : old.filter((tab) => projects.some((p) => p.id === tab.project)),
    )
  }, [projects])
  useEffect(() => {
    if (!open) return
    strip.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [open, activeTab, project.id])
  useEffect(() => {
    if (!open) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [open, onClose])
  function create(kind: Fixed | Exclude<Tool, 'media'>) {
    if (kind !== 'browser' && kind !== 'terminal') return select(kind)
    const id: ToolId = `tool-${crypto.randomUUID()}`
    const number = 1 + Math.max(0, ...local.filter((tab) => tab.kind === kind).map((tab) => tab.number))
    const partition = local[0]?.partition ?? 'side-' + crypto.randomUUID()
    setTabs((old) => [...old, { id, project: project.id, kind, number, partition }])
    select(id)
  }
  useImperativeHandle(mediaRef, () => (media, folder) => {
    const existing = local.find((tab) => tab.media?.source === media.source && tab.media.folder === folder)
    if (existing) return select(existing.id)
    const id: ToolId = `tool-${crypto.randomUUID()}`
    const partition = local[0]?.partition ?? 'side-' + crypto.randomUUID()
    setTabs((old) => [
      ...old,
      {
        id,
        project: project.id,
        kind: 'media',
        partition,
        number: 0,
        title: media.title,
        media: { ...media, folder },
      },
    ])
    select(id)
  })
  function close(id: ToolId | 'start') {
    if (id === activeTab) {
      const index = local.findIndex((tab) => tab.id === id)
      select(local[index + 1]?.id ?? local[index - 1]?.id ?? 'files')
    }
    setTabs((old) => old.filter((tab) => tab.id !== id))
  }
  const items: { id: WorkspaceSidePanelTab; kind: Fixed | Tool | 'start'; name: string }[] = [
    ...fixed.map((kind) => ({ id: kind, kind, name: names[kind] })),
    ...local.map((tab) => ({ id: tab.id, kind: tab.kind, name: tab.title || names[tab.kind] + ' ' + tab.number })),
  ]
  if (activeTab === 'start') items.push({ id: 'start', kind: 'start', name: names.start })
  const state = useVoiceState({ local, activeTab })
  const addTool = (kind: 'browser' | 'terminal') => voiceEdit([project.id, kind], () => create(kind), () =>
    state.current.local.some(tab => tab.kind === kind && tab.id === state.current.activeTab && !local.some(old => old.id === tab.id)) &&
    (kind === 'browser' || !!panel.current?.querySelector('.app-workspace-side-panel-pane:not([hidden]) .side-terminal[data-started=true]')), project.name)
  useWorkspaceVoice(open && [project.id, activeTab, local.map(tab => [tab.id, tab.kind, tab.number, tab.title])], {
    newBrowser: () => addTool('browser'),
    newTerminal: () => window.sideTerminal && addTool('terminal'),
    selectTerminal: ([num]) => {
      const tab = one(local, t => t.kind === 'terminal' && t.number === voiceNumber(num))
      if (tab) return voiceEdit(tab.id, () => select(tab.id), () => state.current.activeTab === tab.id)
    },
    closeSideTab: ([name]) => {
      const tab = one(local, t => fileNamed(t.title || names[t.kind] + ' ' + t.number, name))
      if (tab) return voiceEdit(tab.id, () => close(tab.id), () => !state.current.local.some(item => item.id === tab.id),
        tab.title || names[tab.kind] + ' ' + tab.number)
    },
    resizeSide: ([direction]) => {
      const node = panel.current
      if (!node) return
      const current = node.getBoundingClientRect().width
      const next = Math.max(320, Math.min(window.innerWidth * 0.65, current + (direction === '宽' ? 72 : -72)))
      if (Math.abs(next - current) < 1) return
      return voiceEdit([current, next], () => setWidth(next), () => Math.abs(node.getBoundingClientRect().width - next) < 2)
    },
  }, panel)
  const add = zh ? '新建标签页' : 'New tab'
  return (
    <aside
      className={'app-file-panel app-workspace-side-panel side-tabs' + (open ? ' is-open' : '')}
      id="app-file-panel"
      ref={panel}
      style={width ? ({ '--file-panel-width': `min(${width}px, 65vw)` } as React.CSSProperties) : undefined}
      aria-label={t('workspace.sidePanelAria')}
      aria-hidden={!open}
      inert={!open}
    >
      <div
        className="side-divider"
        data-mm-label={zh ? '调整侧栏宽度' : 'Resize side panel'}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            setWidth(Math.max(320, panel.current!.getBoundingClientRect().right - e.clientX))
        }}
        onDoubleClick={() => setWidth(undefined)}
      />
      <div className="app-file-panel-header">
        <div
          className="side-strip"
          ref={strip}
          role="tablist"
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
          }}
        >
          {items.map(({ id, kind, name }, index) => (
            <div key={id} data-workspace-path={actionSource(local.find(tab => tab.id === id))} className={'side-tab ' + kind + (activeTab === id ? ' current' : '')}>
              <button
                role="tab"
                title={kind === 'btw' ? label('btwHint') : name}
                data-mm-aliases={kind === 'btw' ? sideChatAliases : undefined}
                aria-selected={activeTab === id}
                data-testid={'drawer-' + id}
                aria-pressed={activeTab === id}
                data-mm-label={name}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                    const next = (index + (e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length
                    strip.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus()
                    select(items[next].id)
                  }
                }}
                onClick={() => select(id)}
              >
                {kind !== 'btw' && kind !== 'team' && <SymbolIcon kind={kind} />}
                <span>{name}</span>
              </button>
              {id !== 'files' && id !== 'btw' && id !== 'team' && (
                <button
                  className="side-remove"
                  data-mm-label={(zh ? '关闭 ' : 'Close ') + name}
                  title={(zh ? '关闭 ' : 'Close ') + name}
                  onClick={() => close(id)}
                >
                  <IconInline name="x" />
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="app-file-panel-actions">
          {source && <FileActions target={{ source }} />}
          <button
            className="btn btn-toolbar"
            title={add}
            aria-label={add}
            data-mm-label={add}
            data-testid="side-add"
            onClick={() => select('start')}
          >
            <IconInline name="plus" />
          </button>
          {activeTab === 'files' && (
            <button
              className="btn btn-toolbar"
              title={t('filePanel.refreshTitle')}
              aria-label={t('filePanel.refreshAria')}
              data-mm-label={t('filePanel.refreshAria')}
              onClick={() => filePaneRef.current?.refresh()}
            >
              <IconInline name="refresh" />
            </button>
          )}
          <button
            className="btn btn-toolbar"
            title={zh ? '收起侧栏' : 'Collapse sidebar'}
            aria-label={zh ? '收起侧栏' : 'Collapse sidebar'}
            data-mm-label={t('filePanel.closeAria')}
            data-testid="side-collapse"
            onClick={onClose}
          >
            <svg width="16" height="16" viewBox="0 0 20 20" stroke="currentColor" fill="none" strokeWidth="1.5">
              <rect x="2" y="3" width="16" height="14" rx="2" />
              <path d="M12 3v14" />
            </svg>
          </button>
        </div>
      </div>
      <div className="app-workspace-side-panel-panes">
        <div
          id="workspace-side-panel-files"
          role="tabpanel"
          className="app-workspace-side-panel-pane"
          hidden={activeTab !== 'files'}
        >
          {filesPane}
        </div>
        {discussion}
        {activeTab === 'start' && (
          <div className="side-start" role="tabpanel">
            <SymbolIcon kind="start" />
            {actions.map(([kind, name, hint]) =>
              !discussion && (kind === 'team' || kind === 'btw') ? null : (
                <button
                  key={kind}
                  className={kind}
                  data-mm-label={name}
                  data-mm-aliases={kind === 'btw' ? sideChatAliases : undefined}
                  data-testid={'side-new-' + kind}
                  onClick={() => create(kind)}
                >
                  <SymbolIcon kind={kind} />
                  <span>
                    {name}
                    <small title={kind === 'terminal' ? project.path : hint}>{hint}</small>
                  </span>
                </button>
              ),
            )}
          </div>
        )}
        {tabs.map((tab) => {
          const active = tab.project === project.id && tab.id === activeTab
          return (
            <div key={tab.id} className="app-workspace-side-panel-pane" role="tabpanel" hidden={!active}>
              {tab.media ? (
                <SideMedia
                  id={tab.id}
                  onLease={onLease}
                  media={tab.media}
                  partition={tab.partition}
                  project={tab.project}
                  visible={open && active}
                />
              ) : tab.kind === 'browser' ? (
                <SideBrowser
                  partition={tab.partition}
                  title={(title) => setTabs((old) => old.map((t) => (t.id === tab.id ? { ...t, title } : t)))}
                />
              ) : (
                <Suspense fallback={null}>
                  <SideTerminal
                    folders={projects.find((p) => p.id === tab.project)?.space?.folders}
                    project={tab.project}
                    visible={open && active}
                  />
                </Suspense>
              )}
            </div>
          )
        })}
      </div>
    </aside>
  )
}
