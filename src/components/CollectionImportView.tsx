import { useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import type { WorkspaceProject } from './types'
import type { ConfigureProject } from '../project-app/contract'
import { COLLECTION_ITEMS, collectionLibraries } from '../project-app/collection'
import { useI18n } from '../i18n/i18n'

type CollectionItem = (typeof COLLECTION_ITEMS)[number]
type CollectionLibrary = CollectionItem['library']
type RootKey = 'collection' | CollectionLibrary
type SkipReason = 'name' | 'path' | 'appId'
type ItemStatus = 'pending' | 'running' | 'imported' | 'skipped' | 'failed'
type ItemOutcome = { status: 'imported' } | { status: 'failed'; error: string }

export type CollectionImportHandler = (
  command: ConfigureProject,
  options: { preserveSelection: boolean },
) => Promise<void>

type Props = {
  projects: readonly WorkspaceProject[]
  onImportItem: CollectionImportHandler
  onBack: () => void
  onClose: () => void
  busy: boolean
  locked: MutableRefObject<boolean>
  onBusyChange: (busy: boolean) => void
}

const LIBRARY_LABELS: Record<CollectionLibrary, string> = {
  agent: 'newAgentOS',
  knowledge: 'HCI知识库',
  hci: 'new-hci',
}

function normalizePath(value: string): string {
  const normalized = value.replace(/\\/g, '/').replace(/\/+$/, '')
  return normalized || '/'
}

function joinCollectionPath(root: string, slug: string): string {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  const trimmed = root.replace(/[\\/]+$/, '')
  return trimmed ? `${trimmed}${sep}${slug}` : `${sep}${slug}`
}

function matchExistingProject(
  item: CollectionItem,
  collectionRoot: string,
  projects: readonly WorkspaceProject[],
): SkipReason | null {
  const expectedName = item.name.trim()
  const expectedAppId = `intelligent.${item.slug}`
  const expectedPath = collectionRoot ? normalizePath(joinCollectionPath(collectionRoot, item.slug)) : ''
  for (const existing of projects) {
    if (existing.name.trim() === expectedName) return 'name'
    const primaryPath = existing.space?.folders?.[0]?.path ?? existing.path
    if (expectedPath && primaryPath && normalizePath(primaryPath) === expectedPath) return 'path'
    if (existing.space?.home?.appId === expectedAppId) return 'appId'
  }
  return null
}

/** Batch-import the reading & writing collection serially without touching existing projects or granting permissions silently. */
export function CollectionImportView({
  projects,
  onImportItem,
  onBack,
  onClose,
  busy,
  locked,
  onBusyChange,
}: Props) {
  const en = useI18n().locale === 'en'
  const [roots, setRoots] = useState<Record<RootKey, string>>({
    collection: '',
    agent: '',
    knowledge: '',
    hci: '',
  })
  const [outcomes, setOutcomes] = useState<Record<string, ItemOutcome>>({})
  const [activeSlug, setActiveSlug] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [hasRun, setHasRun] = useState(false)
  const [pickerError, setPickerError] = useState('')
  const hasSucceededRef = useRef(false)
  const projectsRef = useRef(projects)
  projectsRef.current = projects
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const formatLibraryScope = (library: CollectionLibrary) => {
    const items = COLLECTION_ITEMS.filter(item => collectionLibraries(item).includes(library))
    const names = en
      ? items.map(item => `${item.name} (${item.slug})`).join(', ')
      : items.map(item => item.name).join('、')
    return en
      ? `${items.length} ${items.length === 1 ? 'project' : 'projects'}: ${names}`
      : `${items.length} 个项目：${names}`
  }

  const rootFields: { key: RootKey; testId: string; label: string; scope: string }[] = [
    {
      key: 'collection',
      testId: 'collection-pick-root',
      label: en ? 'Collection folder' : '合集目录',
      scope: en
        ? `${COLLECTION_ITEMS.length} app subfolders (each with .agentos/agentos.json)`
        : `${COLLECTION_ITEMS.length} 个应用子目录（各含 .agentos/agentos.json）`,
    },
    {
      key: 'agent',
      testId: 'collection-pick-agent',
      label: en ? 'newAgentOS folder (agent)' : 'newAgentOS 目录（agent）',
      scope: formatLibraryScope('agent'),
    },
    {
      key: 'knowledge',
      testId: 'collection-pick-knowledge',
      label: en ? 'HCI知识库 folder (knowledge)' : 'HCI知识库 目录（knowledge）',
      scope: formatLibraryScope('knowledge'),
    },
    {
      key: 'hci',
      testId: 'collection-pick-hci',
      label: en ? 'new-hci folder (hci)' : 'new-hci 目录（hci）',
      scope: formatLibraryScope('hci'),
    },
  ]

  const writingItems = COLLECTION_ITEMS.filter(item => item.slug === 'writing')
  const readingOnlyCount = COLLECTION_ITEMS.length - writingItems.length
  const writingLabel = en
    ? writingItems.map(item => `${item.name} (${item.slug})`).join(', ')
    : writingItems.map(item => `「${item.name}」`).join('、')

  const rows = COLLECTION_ITEMS.map(item => {
    const outcome = outcomes[item.slug]
    const skipReason = outcome?.status === 'imported'
      ? null
      : matchExistingProject(item, roots.collection, projects)
    let status: ItemStatus = 'pending'
    let error = ''
    if (activeSlug === item.slug) {
      status = 'running'
    } else if (outcome?.status === 'imported') {
      status = 'imported'
    } else if (skipReason) {
      status = 'skipped'
    } else if (outcome?.status === 'failed') {
      status = 'failed'
      error = outcome.error
    }
    const projectPath = roots.collection ? joinCollectionPath(roots.collection, item.slug) : ''
    return { item, status, skipReason, error, projectPath }
  })

  const importedCount = rows.filter(row => row.status === 'imported').length
  const skippedCount = rows.filter(row => row.status === 'skipped').length
  const failedCount = rows.filter(row => row.status === 'failed').length
  const pendingCount = rows.filter(row => row.status === 'pending').length
  const runnableCount = pendingCount + failedCount
  const allRootsSelected = Boolean(roots.collection && roots.agent && roots.knowledge && roots.hci)
  const isRetrying = !busy && failedCount > 0 && pendingCount === 0
  const finishedCleanly = !busy && hasRun && runnableCount === 0

  async function chooseRoot(key: RootKey) {
    if (locked.current) return
    locked.current = true
    onBusyChange(true)
    setPickerError('')
    try {
      if (!window.desktop?.pickProjectDirectory) {
        throw new Error(en ? 'Folder picker unavailable' : '无法打开文件夹选择器')
      }
      const picked = await window.desktop.pickProjectDirectory()
      if (!picked || !mountedRef.current) return
      setRoots(previous => ({ ...previous, [key]: picked }))
    } catch (failure) {
      if (mountedRef.current) {
        setPickerError(failure instanceof Error ? failure.message : String(failure))
      }
    } finally {
      locked.current = false
      if (mountedRef.current) onBusyChange(false)
    }
  }

  async function startImport() {
    if (locked.current || !allRootsSelected) return
    const snapshotRoots = { ...roots }
    const queue = COLLECTION_ITEMS.filter(item => {
      if (outcomes[item.slug]?.status === 'imported') return false
      if (matchExistingProject(item, snapshotRoots.collection, projectsRef.current)) return false
      return true
    })
    if (!queue.length) return

    locked.current = true
    onBusyChange(true)
    setPickerError('')
    setHasRun(true)
    setProgress({ done: 0, total: queue.length })

    try {
      let done = 0
      for (const item of queue) {
        if (matchExistingProject(item, snapshotRoots.collection, projectsRef.current)) {
          done += 1
          if (mountedRef.current) {
            setProgress({ done, total: queue.length })
          }
          continue
        }
        if (mountedRef.current) {
          setActiveSlug(item.slug)
        }
        const projectPath = joinCollectionPath(snapshotRoots.collection, item.slug)
        const libraryRoots = collectionLibraries(item).map(library => snapshotRoots[library])
        const command: ConfigureProject = {
          type: 'project.configure',
          name: item.name,
          paths: [projectPath, ...libraryRoots],
          home: 'import',
          source: projectPath,
          collectionRoot: snapshotRoots.collection,
        }
        const preserveSelection = hasSucceededRef.current
        try {
          await onImportItem(command, { preserveSelection })
          hasSucceededRef.current = true
          if (mountedRef.current) {
            setOutcomes(previous => ({ ...previous, [item.slug]: { status: 'imported' } }))
          }
        } catch (failure) {
          const message = failure instanceof Error ? failure.message : String(failure)
          if (mountedRef.current) {
            setOutcomes(previous => ({ ...previous, [item.slug]: { status: 'failed', error: message } }))
          }
        } finally {
          done += 1
          if (mountedRef.current) {
            setActiveSlug(null)
            setProgress({ done, total: queue.length })
          }
        }
      }
    } finally {
      locked.current = false
      if (mountedRef.current) {
        setActiveSlug(null)
        onBusyChange(false)
      }
    }
  }

  const activeItem = activeSlug ? COLLECTION_ITEMS.find(item => item.slug === activeSlug) : undefined
  const title = en ? 'Import Reading & Writing Collection' : '导入阅读与写作合集'
  const backLabel = en ? 'Back' : '返回'
  const closeLabel = importedCount > 0 || hasRun
    ? en ? 'Close' : '关闭'
    : en ? 'Cancel' : '取消'
  const doneLabel = en ? 'Done' : '完成'
  const submitLabel = busy && progress
    ? en ? `Importing (${progress.done}/${progress.total})…` : `正在导入（${progress.done}/${progress.total}）…`
    : isRetrying
      ? en ? `Retry failed (${failedCount})` : `重试失败项（${failedCount}）`
      : runnableCount > 0
        ? en ? `Import ${runnableCount} ${runnableCount === 1 ? 'project' : 'projects'}` : `开始导入（${runnableCount}）`
        : en ? 'Nothing to import' : '无可导入项'

  const skipLabel = (reason: SkipReason | null) => {
    if (reason === 'name') return en ? 'Skipped (name)' : '已跳过（同名）'
    if (reason === 'path') return en ? 'Skipped (path)' : '已跳过（同主路径）'
    return en ? 'Skipped (app ID)' : '已跳过（同应用 ID）'
  }

  const statusLabel = (status: ItemStatus, reason: SkipReason | null) => {
    if (status === 'running') return en ? 'Importing…' : '导入中…'
    if (status === 'imported') return en ? 'Imported' : '已导入'
    if (status === 'skipped') return skipLabel(reason)
    if (status === 'failed') return en ? 'Failed' : '失败'
    return en ? 'Pending' : '待导入'
  }

  const summaryText = (() => {
    if (busy && progress) {
      const current = activeItem ? (en ? `: ${activeItem.name}` : `：${activeItem.name}`) : ''
      return en
        ? `Importing (${progress.done}/${progress.total})${current}`
        : `正在导入（${progress.done}/${progress.total}）${current}`
    }
    if (hasRun) {
      return en
        ? `Result: ${importedCount} imported · ${skippedCount} skipped · ${failedCount} failed`
        : `导入结果：已导入 ${importedCount} 项 · 已跳过 ${skippedCount} 项 · 失败 ${failedCount} 项`
    }
    return en
      ? `${COLLECTION_ITEMS.length} projects total · ${runnableCount} to import · ${skippedCount} skipped`
      : `共 ${COLLECTION_ITEMS.length} 个项目 · 待导入 ${runnableCount} 项 · 自动跳过 ${skippedCount} 项`
  })()

  return (
    <form aria-busy={busy} onSubmit={event => {
      event.preventDefault()
      if (finishedCleanly) { onClose(); return }
      if (allRootsSelected && runnableCount > 0) void startImport()
    }}>
      <h2 id="project-settings-title">{title}</h2>
      <div className="project-settings-scroll">
        <fieldset disabled={busy}>
          <ol className="project-collection-roots" aria-label={en ? 'Collection folders' : '合集与资料目录'}>
            {rootFields.map(({ key, testId, label, scope }) => {
              const selectedPath = roots[key]
              const actionLabel = selectedPath
                ? en ? 'Change' : '重新选择'
                : en ? 'Choose' : '选择目录'
              return (
                <li key={key} className="project-collection-root-row">
                  <div className="project-folder-path">
                    <strong>{label}</strong>
                    <small className="project-collection-scope">{scope}</small>
                    <small title={selectedPath || undefined}>
                      {selectedPath || (en ? 'Not selected' : '未选择')}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-compact"
                    data-testid={testId}
                    data-mm-label={`${actionLabel} ${label}`}
                    onClick={() => void chooseRoot(key)}
                  >
                    {actionLabel}
                  </button>
                </li>
              )
            })}
          </ol>

          <div className="project-collection-notice" data-testid="collection-permissions-notice">
            <strong>{en ? 'First-open permission confirmation' : '首次逐项确认权限'}</strong>
            <p>
              {en
                ? `Importing never grants permissions silently. Each project asks you to confirm permissions individually on first open: only ${writingLabel} requests reading and writing permissions, while the other ${readingOnlyCount} projects request reading only. Existing projects matching name, primary folder, or app ID are skipped automatically and never modified.`
                : `导入不会静默授权。首次打开每个项目时需逐项确认权限：除${writingLabel}申请 reading 与 writing 权限外，其余 ${readingOnlyCount} 个项目仅申请 reading 权限。既有同名、同主路径或同应用 ID 的项目将自动跳过且不会被修改。`}
            </p>
          </div>

          <div className="project-collection-summary" role="status" data-testid="collection-summary">
            <p>{summaryText}</p>
            {progress && (
              <progress max={progress.total} value={progress.done} aria-label={summaryText} />
            )}
            {!busy && hasRun && importedCount > 0 && failedCount === 0 && (
              <p>
                {en
                  ? 'Close this dialog to view the first imported project.'
                  : '关闭此窗口后即可看到首个导入的项目。'}
              </p>
            )}
            {!busy && failedCount > 0 && (
              <p>
                {en
                  ? 'You can adjust folders if needed and retry failed items.'
                  : '可按需调整目录后点击「重试失败项」继续导入。'}
              </p>
            )}
          </div>

          <ol className="project-collection-items" data-testid="collection-items" aria-label={en ? 'Collection projects' : '合集项目列表'}>
            {rows.map(({ item, status, skipReason, error, projectPath }) => {
              const appId = `intelligent.${item.slug}`
              const permText = item.slug === 'writing' ? 'reading + writing' : 'reading'
              return (
                <li
                  key={item.slug}
                  className="project-collection-item"
                  data-testid={`collection-item-${item.slug}`}
                  data-status={status}
                >
                  <div className="project-folder-path">
                    <strong>{item.name}</strong>
                    <span>{collectionLibraries(item).map(library => LIBRARY_LABELS[library]).join(' + ')}</span>
                    <span>{permText}</span>
                    {error
                      ? <small className="project-options-error" role="alert">{error}</small>
                      : <small title={projectPath || appId}>{projectPath ? `${appId} · ${projectPath}` : appId}</small>}
                  </div>
                  <span className={`project-collection-status is-${status}`}>
                    {statusLabel(status, skipReason)}
                  </span>
                </li>
              )
            })}
          </ol>
        </fieldset>
      </div>
      {pickerError && <p className="project-options-error" role="alert">{pickerError}</p>}
      <footer className="project-collection-footer">
        {!hasRun && importedCount === 0 && (
          <button
            type="button"
            className="btn btn-ghost project-collection-back"
            disabled={busy}
            data-testid="collection-back"
            data-mm-label={backLabel}
            onClick={onBack}
          >
            {backLabel}
          </button>
        )}
        <div className="project-collection-footer-actions">
          {!finishedCleanly && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              data-testid="collection-close"
              data-mm-label={closeLabel}
              onClick={onClose}
            >
              {closeLabel}
            </button>
          )}
          {finishedCleanly ? (
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy}
              data-testid="collection-done"
              data-mm-label={doneLabel}
            >
              {doneLabel}
            </button>
          ) : (
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || !allRootsSelected || runnableCount === 0}
              data-testid="collection-submit"
              data-mm-label={submitLabel}
            >
              {submitLabel}
            </button>
          )}
        </div>
      </footer>
    </form>
  )
}
