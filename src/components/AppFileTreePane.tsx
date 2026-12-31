import { fileNamed, one, sameName, useVoiceState, useWorkspaceVoice, voiceEdit } from '../multimodal/workspace-voice'
import { FileActions } from './WorkspaceFileActions'
/**
 * 项目文件树侧栏（Electron `listProjectFiles`）。
 * Collapsible project tree backed by desktop file listing IPC.
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties } from 'react'
import { IconInline } from '../icon-inline'
import { useI18n } from '../i18n/i18n'
import { projectContent } from '../project-content'
import { folderLabel, projectFolderHandle } from '../project-folder-files'
import type { FileTreeNode, FileTreeResult, WorkspaceProject } from './types'

/** `AppFileTreePane` 暴露的命令式接口 / Imperative API for parent drawers */
export type AppFileTreePaneHandle = {
  refresh: () => void
}

type AppFileTreePaneProps = {
  project: WorkspaceProject
  /** 侧栏可见性：隐藏时保留展开状态 / Visibility toggle keeps expansion memory */
  isVisible: boolean
  activeFilePath?: string | null
  target?: { folderId?: string; relativePath: string }
  onOpenFile?: (node: FileTreeNode, folderId?: string) => void
}

/** `forwardRef` 文件树面板，暴露 `refresh()` / File tree pane exposing imperative refresh */
export const AppFileTreePane = forwardRef<AppFileTreePaneHandle, AppFileTreePaneProps>(function AppFileTreePane(
  { project, isVisible, activeFilePath = null, onOpenFile, target },
  ref,
) {
  const { t } = useI18n()
  const folders = project.space?.folders
  const [selection, setSelection] = useState<string>()
  const folder = folders?.find(item => item.id === selection) ?? folders?.[0]
  const root = folder ? projectFolderHandle(project.id, folder.id) : project.path
  const selectedPath = folder?.path ?? project.path
  const [result, setResult] = useState<FileTreeResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set())
  const loadRequestRef = useRef(0)
  const lastLoadedPathRef = useRef<string | null>(null)
  const autoRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingTarget = useRef<typeof target>(undefined)

  useEffect(() => {
    if (target) setSelection(target.folderId)
    pendingTarget.current = target
  }, [target])

  useEffect(() => {
    loadRequestRef.current++
    setResult(null)
    setExpandedPaths(new Set())
    lastLoadedPathRef.current = null
  }, [root, selectedPath])

  const loadProjectFiles = useCallback(async (options?: { showLoading?: boolean }) => {
    const requestId = loadRequestRef.current + 1
    loadRequestRef.current = requestId
    const showLoading = options?.showLoading !== false
    if (showLoading) setLoading(true)

    try {
      const nextResult = await projectContent.list(root)
      if (loadRequestRef.current !== requestId) return
      setResult(
        nextResult ?? {
          ok: false,
          rootPath: selectedPath,
          message: t('filePanel.unsupported'),
        },
      )
    } catch (error) {
      if (loadRequestRef.current !== requestId) return
      setResult({
        ok: false,
        rootPath: selectedPath,
        message: error instanceof Error ? error.message : t('filePanel.loadFailed'),
      })
    } finally {
      if (loadRequestRef.current === requestId) {
        setLoading(false)
        lastLoadedPathRef.current = root
      }
    }
  }, [root, selectedPath, t])

  useEffect(() => {
    if (!isVisible) return
    if (lastLoadedPathRef.current === root) return
    void loadProjectFiles()
  }, [isVisible, root, loadProjectFiles])

  useEffect(() => {
    const request = pendingTarget.current
    if (!request || !result?.ok || result.rootPath !== selectedPath || request.folderId !== folder?.id) return
    const ancestors: string[] = []
    let nodes = result.nodes
    for (const segment of request.relativePath.split('/')) {
      const node = nodes.find(item => item.name === segment && item.type === 'directory')
      if (!node) return
      ancestors.push(node.path)
      nodes = node.children ?? []
    }
    pendingTarget.current = undefined
    setExpandedPaths(previous => new Set([...previous, ...ancestors]))
  }, [target, result, selectedPath, folder?.id])

  useEffect(() => {
    if (!isVisible) return

    const scheduleSilentRefresh = () => {
      if (autoRefreshTimerRef.current) clearTimeout(autoRefreshTimerRef.current)
      autoRefreshTimerRef.current = setTimeout(() => {
        autoRefreshTimerRef.current = null
        void loadProjectFiles({ showLoading: false })
      }, 250)
    }

    const unsubscribe = projectContent.subscribe(root, () => {
      scheduleSilentRefresh()
    })

    return () => {
      unsubscribe()
      if (autoRefreshTimerRef.current) {
        clearTimeout(autoRefreshTimerRef.current)
        autoRefreshTimerRef.current = null
      }
    }
  }, [isVisible, root, loadProjectFiles])

  useImperativeHandle(
    ref,
    () => ({
      refresh: () => {
        void loadProjectFiles()
      },
    }),
    [loadProjectFiles],
  )

  const fileView = useVoiceState({ root, folder, result, expandedPaths, activeFilePath })
  const findDirectory = (name: string) => {
    if (!result?.ok || result.rootPath !== selectedPath) return
    const visible: FileTreeNode[] = []
    const visit = (nodes: FileTreeNode[]) => {
      for (const node of nodes) {
        if (node.type !== 'directory') continue
        visible.push(node)
        if (node.children && expandedPaths.has(node.path)) visit(node.children)
      }
    }
    visit(result.nodes)
    return one(visible, item => sameName(item.name, name) || sameName(item.relativePath, name))
  }
  useWorkspaceVoice(isVisible && !loading && [project.id, root, selectedPath, [...expandedPaths], activeFilePath], {
    fileRoot: ([name]) => {
      if (!folders || folders.length < 2) return
      const match = one(folders, f => sameName(f.name, name) || sameName(folderLabel(f, folders), name))
      if (match) return voiceEdit([match.id, match.path], () => {
        pendingTarget.current = undefined
        setSelection(match.id)
      }, () => fileView.current.folder?.id === match.id && fileView.current.result?.ok && fileView.current.result.rootPath === match.path)
    },
    refreshFiles: () => voiceEdit(root, () => loadProjectFiles(), () =>
      fileView.current.root === root && fileView.current.result !== result && !!fileView.current.result?.ok),
    expandFolder: ([name]) => {
      const dir = findDirectory(name)
      if (dir) return voiceEdit(dir.path, () => setExpandedPaths(old => new Set(old).add(dir.path)),
        () => fileView.current.expandedPaths.has(dir.path))
    },
    openChild: ([parent, name]) => {
      const dir = findDirectory(parent)
      const file = one(dir?.children ?? [], f => f.type === 'file' && fileNamed(f.name, name))
      if (!dir || !file || !onOpenFile) return
      return voiceEdit([dir.path, file.path], () => {
        setExpandedPaths(old => new Set(old).add(dir.path))
        onOpenFile(file, folder?.id)
      }, () => document.querySelector<HTMLElement>('.project-file-preview-header')?.dataset.workspacePath === file.path)
    },
  }, '.app-file-tree-pane')

  const summary = useMemo(() => (result?.ok ? countTreeNodes(result.nodes) : null), [result])

  const toggleExpanded = useCallback((path: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev)
      if (next.has(path)) {
        next.delete(path)
      } else {
        next.add(path)
      }
      return next
    })
  }, [])

  return (
    <div className="app-file-tree-pane">
      <div className="app-file-panel-project">
        <div className="workspace-root-line" data-workspace-path={selectedPath} data-directory="true">
          {folders && folders.length > 1 ? (
            <select className="app-file-panel-project-name" title={selectedPath}
              data-mm-label={t('filePanel.aria')} aria-label={t('filePanel.aria')}
              value={folder?.id} onChange={event => { pendingTarget.current = undefined; setSelection(event.currentTarget.value) }}>
              {folders.map(item => <option key={item.id} value={item.id}>{folderLabel(item, folders)}</option>)}
            </select>
          ) : (
            <span className="app-file-panel-project-name" title={result?.rootPath ?? selectedPath}>
              {result?.ok ? result.rootName : project.name}
            </span>
          )}
          <FileActions target={{ source: selectedPath, literal: true, directory: true }} />
        </div>
        {summary ? (
          <span className="app-file-panel-count">
            {t('filePanel.countSummary', { dirs: summary.directories, files: summary.files })}
          </span>
        ) : null}
      </div>

      <div className="app-file-panel-body">
        {loading && !result ? <div className="app-file-panel-state">{t('filePanel.loading')}</div> : null}
        {result && !result.ok ? (
          <div className="app-file-panel-state" role="status">
            {result.message}
          </div>
        ) : null}
        {result?.ok && result.nodes.length === 0 ? <div className="app-file-panel-state">{t('filePanel.empty')}</div> : null}
        {result?.ok && result.nodes.length > 0 ? (
          <>
            <div className="app-file-tree" role="tree" aria-label={t('filePanel.treeAria', { name: result.rootName })}>
              <FileTreeRows
                nodes={result.nodes}
                expandedPaths={expandedPaths}
                activeFilePath={activeFilePath}
                onToggle={toggleExpanded}
                onOpenFile={node => onOpenFile?.(node, folder?.id)}
                openFileLabel={(name) => t('filePanel.openFileAria', { name })}
              />
            </div>
            {result.truncated ? <div className="app-file-panel-state is-subtle">{t('filePanel.truncated')}</div> : null}
          </>
        ) : null}
      </div>
    </div>
  )
})

type FileTreeRowsProps = {
  nodes: FileTreeNode[]
  expandedPaths: Set<string>
  activeFilePath: string | null
  onToggle: (path: string) => void
  onOpenFile?: (node: FileTreeNode) => void
  openFileLabel: (name: string) => string
  depth?: number
}

function FileTreeRows({ nodes, expandedPaths, activeFilePath, onToggle, onOpenFile, openFileLabel, depth = 0 }: FileTreeRowsProps) {
  return (
    <>
      {nodes.map((node) => {
        const isDirectory = node.type === 'directory'
        const isExpanded = isDirectory && expandedPaths.has(node.path)
        const isActiveFile = !isDirectory && activeFilePath === node.path
        const style = { '--file-depth': depth } as CSSProperties

        return (
          <div
            key={node.path}
            className="app-file-tree-item"
            role="treeitem"
            aria-expanded={isDirectory ? isExpanded : undefined}
            aria-selected={isActiveFile || undefined}
          >
            <div className="workspace-tree-line" data-workspace-path={node.path} data-directory={isDirectory || undefined}>
              {isDirectory ? (
                <button
                  type="button"
                  className={`app-file-tree-row is-directory${isExpanded ? ' is-expanded' : ''}`}
                  style={style}
                  title={node.relativePath}
                  data-mm-label={node.name}
                  data-mm-aliases={node.relativePath}
                  onClick={() => onToggle(node.path)}
                >
                  <span className="app-file-tree-chevron">
                    <IconInline name="chevron" />
                  </span>
                  <IconInline name="folder" />
                  <span className="app-file-tree-name">{node.name}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className={`app-file-tree-row is-file${isActiveFile ? ' is-selected' : ''}`}
                  style={style}
                  title={node.relativePath}
                  aria-label={openFileLabel(node.name)}
                  data-mm-label={openFileLabel(node.name)}
                  data-mm-aliases={node.relativePath}
                  onClick={() => onOpenFile?.(node)}
                >
                  <span className="app-file-tree-spacer" />
                  <IconInline name={isImagePreviewFile(node.name) ? 'image' : 'file'} />
                  <span className="app-file-tree-name">{node.name}</span>
                </button>
              )}
              <FileActions target={{ source: node.path, literal: true, directory: isDirectory }} />
            </div>
            {isDirectory && isExpanded && node.children && node.children.length > 0 ? (
              <div role="group">
                <FileTreeRows
                  nodes={node.children}
                  expandedPaths={expandedPaths}
                  activeFilePath={activeFilePath}
                  onToggle={onToggle}
                  onOpenFile={onOpenFile}
                  openFileLabel={openFileLabel}
                  depth={depth + 1}
                />
              </div>
            ) : null}
          </div>
        )
      })}
    </>
  )
}

function isImagePreviewFile(name: string): boolean {
  return /\.(gif|jpe?g|png|webp)$/i.test(name)
}

function countTreeNodes(nodes: FileTreeNode[]) {
  let directories = 0
  let files = 0

  const walk = (items: FileTreeNode[]) => {
    for (const item of items) {
      if (item.type === 'directory') {
        directories += 1
        if (item.children) walk(item.children)
      } else {
        files += 1
      }
    }
  }

  walk(nodes)
  return { directories, files }
}
