import { useEffect, useRef, useState } from 'react'
import type { MutableRefObject, ReactNode } from 'react'
import type { WorkspaceProject } from './types'
import type { ConfigureProject } from '../project-app/contract'
import { COLLECTION_ITEMS, collectionAppId, collectionLibraries, collectionPermissions, type CollectionLibrary } from '../project-app/collection'
import { matchExistingProject, planCollectionImport, type CollectionRoots, type RootKey, type SkipReason } from '../project-app/collection-import'
import { useI18n } from '../i18n/i18n'

type ItemStatus = 'pending' | 'missing' | 'running' | 'imported' | 'skipped' | 'failed'
type ItemOutcome = { status: 'imported'; path: string } | { status: 'failed'; error: string }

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

const ROOTS_KEY = 'agentos:collection-import:folders:v1'
const EMPTY_ROOTS: CollectionRoots = { collection: '', agent: '', knowledge: '', hci: '' }
const ROOT_KEYS = Object.keys(EMPTY_ROOTS) as RootKey[]

// 仅恢复用户上次提交的目录选择。目录不是授权凭据，不能据此打开资料或跳过首次授权。
function readRoots(): CollectionRoots {
  const roots = { ...EMPTY_ROOTS }
  try {
    const saved = JSON.parse(localStorage.getItem(ROOTS_KEY) || '{}')
    for (const key of ROOT_KEYS) {
      const path = saved?.[key]
      if (typeof path === 'string' && path.trim() && path.length <= 4096 && !path.includes('\0')) roots[key] = path
    }
  } catch { /* 本机存储不可用时仍允许手动选择。 */ }
  return roots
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
  const [roots, setRoots] = useState<CollectionRoots>(readRoots)
  const [outcomes, setOutcomes] = useState<Record<string, ItemOutcome>>({})
  const [activeSlug, setActiveSlug] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [hasRun, setHasRun] = useState(false)
  const [lastAdded, setLastAdded] = useState(0)
  const [pickerError, setPickerError] = useState('')
  const hasSucceededRef = useRef(false)
  const projectsRef = useRef(projects)
  projectsRef.current = projects
  const mountedRef = useRef(true)
  const rootLabels: Record<RootKey, string> = { ...LIBRARY_LABELS, collection: en ? 'collection folder' : '合集目录' }

  function saveRoots(value: CollectionRoots) {
    try {
      if (!Object.values(value).some(Boolean)) localStorage.removeItem(ROOTS_KEY)
      else localStorage.setItem(ROOTS_KEY, JSON.stringify(value))
    } catch {
      if (mountedRef.current) setPickerError(en
        ? 'Could not update saved folders on this device. Check your choices when you return.'
        : '无法在本机更新上次选择的目录。下次导入时请核对目录。')
    }
  }

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const formatLibraryScope = (library: CollectionLibrary) => {
    const items = COLLECTION_ITEMS.filter(item => collectionLibraries(item).includes(library))
    const names = en
      ? items.map(item => `${item.name} (${item.slug})`).join(', ')
      : items.map(item => item.name).join('、')
    const count = en
      ? `${items.length} ${items.length === 1 ? 'project' : 'projects'}`
      : `${items.length} 个项目`
    return items.length > 3
      ? <details className="project-collection-scope"><summary data-mm-label={count}>{count}</summary><p>{names}</p></details>
      : <small className="project-collection-scope">{count} · {names}</small>
  }

  const rootFields: { key: RootKey; testId: string; label: string; scope: ReactNode }[] = [
    {
      key: 'collection',
      testId: 'collection-pick-root',
      label: en ? 'Collection folder' : '合集目录',
      scope: <small className="project-collection-scope">{en
        ? `${COLLECTION_ITEMS.length} app subfolders (each with .agentos/agentos.json)`
        : `${COLLECTION_ITEMS.length} 个应用子目录（各含 .agentos/agentos.json）`}</small>,
    },
    {
      key: 'agent',
      testId: 'collection-pick-agent',
      label: en ? 'newAgentOS folder' : 'newAgentOS 目录',
      scope: formatLibraryScope('agent'),
    },
    {
      key: 'knowledge',
      testId: 'collection-pick-knowledge',
      label: en ? 'HCI knowledge folder' : 'HCI 知识库目录',
      scope: formatLibraryScope('knowledge'),
    },
    {
      key: 'hci',
      testId: 'collection-pick-hci',
      label: en ? 'new-hci folder' : 'new-hci 目录',
      scope: formatLibraryScope('hci'),
    },
  ]

  const writingItems = COLLECTION_ITEMS.filter(item => collectionPermissions(item.slug).includes('writing'))
  const readingOnlyCount = COLLECTION_ITEMS.length - writingItems.length
  const writingLabel = en
    ? writingItems.map(item => `${item.name} (${item.slug})`).join(', ')
    : writingItems.map(item => `「${item.name}」`).join('、')

  const rows = planCollectionImport(roots, projects).map(entry => {
    const { item } = entry
    const outcome = outcomes[item.slug]
    let status: ItemStatus = 'pending'
    let error = ''
    if (activeSlug === item.slug) {
      status = 'running'
    } else if (outcome?.status === 'imported') {
      status = 'imported'
    } else if (entry.skipReason) {
      status = 'skipped'
    } else if (entry.missing.length) {
      status = 'missing'
    } else if (outcome?.status === 'failed') {
      status = 'failed'
      error = outcome.error
    }
    const projectPath = outcome?.status === 'imported' ? outcome.path : entry.projectPath
    return { ...entry, status, error, projectPath }
  })

  const importedCount = rows.filter(row => row.status === 'imported').length
  const skippedCount = rows.filter(row => row.status === 'skipped').length
  const missingRows = rows.filter(row => row.status === 'missing')
  const failedCount = rows.filter(row => row.status === 'failed').length
  const pendingCount = rows.filter(row => row.status === 'pending').length
  const runnableCount = pendingCount + failedCount
  const isRetrying = !busy && failedCount > 0 && pendingCount === 0
  const finishedCleanly = !busy && !missingRows.length && runnableCount === 0
  const groupLabels = {
    failed: en ? 'Failed' : '导入失败',
    missing: en ? 'Missing folders' : '缺少目录',
    pending: en ? 'Ready to import' : '可导入',
    imported: en ? 'Imported' : '已导入',
    skipped: en ? 'Already present' : '已存在',
  }
  const groups = (Object.keys(groupLabels) as (keyof typeof groupLabels)[]).map(key => ({
    key,
    label: groupLabels[key],
    entries: rows.filter(row => row.status === key || (key === 'pending' && row.status === 'running')),
  }))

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
    if (locked.current || !runnableCount) return
    locked.current = true
    onBusyChange(true)
    setPickerError('')
    try {
      // 只检查本次待导入项目的目录是否在线。主进程仍逐项复核真实路径、来源和权限。
      const snapshotRoots = { ...roots }
      const requested = new Set<RootKey>(['collection'])
      const candidates = rows.filter(row => row.status === 'pending' || row.status === 'failed')
      for (const row of candidates) {
        for (const key of collectionLibraries(row.item)) requested.add(key)
      }
      const keys = [...requested]
      const validate = window.desktop?.validateProjectPaths
      if (validate) {
        try {
          const state = await validate(keys.map(key => roots[key]))
          const offline = keys.filter(key => state[roots[key]] === false)
          if (offline.length) {
            for (const key of offline) snapshotRoots[key] = ''
            if (mountedRef.current) {
              setRoots(snapshotRoots)
              const names = offline.map(key => rootLabels[key]).join(en ? ', ' : '、')
              setPickerError(en ? `Unavailable folders (${names}). Choose them again to import the remaining projects.`
                : `${names} 无法访问。请重新选择目录后补齐相关项目。`)
            }
          }
        } catch {
          if (mountedRef.current) setPickerError(en ? 'Folder precheck unavailable. Each project will be checked during import.'
            : '目录预检暂不可用，导入时将逐项检查。')
        }
      }
      saveRoots(snapshotRoots)
      // 预检等待期间只能缩小用户已确认的清单，不能因其他窗口移除了项目而自动扩充它。
      const confirmed = new Set(candidates.map(row => row.item.slug))
      const queue = planCollectionImport(snapshotRoots, projectsRef.current).flatMap(({ item, command, projectPath }) =>
        command && confirmed.has(item.slug) ? [{ item, command, projectPath }] : [])
      let done = 0
      let added = 0
      if (mountedRef.current) {
        setHasRun(true)
        setProgress({ done, total: queue.length })
      }
      for (const { item, command, projectPath } of queue) {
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
        const preserveSelection = hasSucceededRef.current
        try {
          await onImportItem(command, { preserveSelection })
          hasSucceededRef.current = true
          added += 1
          if (mountedRef.current) {
            setOutcomes(previous => ({ ...previous, [item.slug]: { status: 'imported', path: projectPath } }))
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
      if (mountedRef.current) setLastAdded(added)
    } finally {
      locked.current = false
      if (mountedRef.current) {
        setActiveSlug(null)
        setProgress(null)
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
  const clearLabel = en ? 'Clear folders' : '清空目录选择'
  const submitLabel = (() => {
    if (progress) return en ? `Importing (${progress.done}/${progress.total})…` : `正在导入（${progress.done}/${progress.total}）…`
    if (isRetrying) return en ? `Retry failed (${failedCount})` : `重试失败项（${failedCount}）`
    if (!runnableCount) return en ? 'Choose folders first' : '请先选择所需目录'
    if (missingRows.length) return en ? `Import ${runnableCount} now` : `先导入 ${runnableCount} 项`
    if (hasRun || skippedCount) return en ? `Import remaining (${runnableCount})` : `补充导入 ${runnableCount} 项`
    return en ? `Import ${runnableCount} projects` : `开始导入（${runnableCount}）`
  })()

  const skipLabel = (reason: SkipReason | null) => {
    if (reason === 'name') return en ? 'Skipped (name)' : '已跳过（同名）'
    if (reason === 'path') return en ? 'Skipped (path)' : '已跳过（同路径）'
    return en ? 'Skipped (app ID)' : '已跳过（同应用 ID）'
  }

  const statusLabel = (status: ItemStatus, reason: SkipReason | null) => {
    if (status === 'running') return en ? 'Importing…' : '导入中…'
    if (status === 'imported') return en ? 'Imported' : '已导入'
    if (status === 'skipped') return skipLabel(reason)
    if (status === 'missing') return en ? 'Missing folders' : '待补目录'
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
    return [
      hasRun && (en ? `${lastAdded} added this time` : `本次新增 ${lastAdded} 项`),
      en ? `${pendingCount} ready` : `可导入 ${pendingCount} 项`,
      en ? `${missingRows.length} awaiting folders` : `缺资料 ${missingRows.length} 项`,
      en ? `${skippedCount} existing` : `已存在 ${skippedCount} 项`,
      importedCount > 0 && (en ? `${importedCount} imported` : `已导入 ${importedCount} 项`),
      failedCount > 0 && (en ? `${failedCount} failed` : `失败 ${failedCount} 项`),
    ].filter(Boolean).join(' · ')
  })()
  const missingLabels = (keys: RootKey[]) => keys.map(key => rootLabels[key]).join(en ? ', ' : '、')
  const renderProject = ({ item, status, skipReason, missing, error, projectPath }: (typeof rows)[number]) => {
    const appId = collectionAppId(item.slug)
    return (
      <li key={item.slug} className="project-collection-item"
        data-testid={`collection-item-${item.slug}`} data-status={status}>
        <div className="project-folder-path">
          <strong>{item.name}</strong>
          <span>{collectionLibraries(item).map(library => LIBRARY_LABELS[library]).join(' + ')}</span>
          <span>{collectionPermissions(item.slug).join(' + ')}</span>
          {status === 'missing' && <small className="project-collection-scope">
            {en ? `Needs ${missingLabels(missing)}` : `缺少 ${missingLabels(missing)}`}
          </small>}
          {error
            ? <small className="project-options-error" role="alert">{error}</small>
            : <small title={projectPath || appId}>{projectPath ? `${appId} · ${projectPath}` : appId}</small>}
        </div>
        <span className={`project-collection-status is-${status}`}>{statusLabel(status, skipReason)}</span>
      </li>
    )
  }

  return (
    <form aria-busy={busy} onSubmit={event => {
      event.preventDefault()
      if (locked.current) return
      if (finishedCleanly) { onClose(); return }
      if (runnableCount > 0) void startImport()
    }}>
      <h2 id="project-settings-title">{title}</h2>
      <div className="project-settings-scroll">
        <fieldset disabled={busy}>
          <div className="project-collection-summary" role="status" data-testid="collection-summary">
            <p>{summaryText}</p>
            <p>{en ? 'Reading sections appear in Intelligence Center. Writing has its own entry.'
              : '阅读栏目统一显示在「情报中心」，「写作」保留独立入口。'}</p>
            {progress && <progress max={progress.total} value={progress.done} aria-label={summaryText} />}
            {!busy && missingRows.length > 0 && (
              <p>{!roots.collection
                ? en ? 'Choose the collection folder, then the data folders you have.' : '请选择合集目录，再选择已有的资料目录。'
                : missingRows.length <= 3
                  ? missingRows.map(({ item, missing }) => en
                    ? `${item.name} needs ${missingLabels(missing)}.`
                    : `${item.name} 待补 ${missingLabels(missing)}。`).join(' ')
                  : en ? 'You can add the missing folders later.' : '可先导入已有资料的项目，再补齐其余目录。'}</p>
            )}
            {!busy && failedCount > 0 && <p>{en
              ? 'Check the folders. The next import will retry failed projects.'
              : '请核对目录。下次导入会重试失败的项目。'}</p>}
            {finishedCleanly && <p>{importedCount
              ? en ? 'Close to view the first imported project.' : '关闭后即可查看首个导入的项目。'
              : en ? 'All projects already exist. No changes needed.' : '所有项目均已存在，无需重复导入。'}</p>}
          </div>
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
                    {scope}
                    <small title={selectedPath || undefined}>
                      {selectedPath || (en ? 'Not selected' : '未选择')}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-compact"
                    data-testid={testId}
                    aria-label={`${actionLabel} ${label}`}
                    data-mm-label={`${actionLabel} ${label}`}
                    onClick={() => void chooseRoot(key)}
                  >
                    {actionLabel}
                  </button>
                </li>
              )
            })}
          </ol>
          <div className="project-options-heading">
            <p>{en ? 'Submitted folder choices are saved on this device.' : '提交后在本机保留目录选择。'}</p>
            <button type="button" className="btn btn-ghost btn-compact" data-testid="collection-clear"
              data-mm-label={clearLabel} disabled={!Object.values(roots).some(Boolean)}
              onClick={() => {
                setPickerError('')
                setRoots(EMPTY_ROOTS)
                saveRoots(EMPTY_ROOTS)
              }}>{clearLabel}</button>
          </div>

          <div className="project-collection-notice" data-testid="collection-permissions-notice">
            <strong>{en ? 'First-open permission confirmation' : '首次逐项确认权限'}</strong>
            <p>
              {en
                ? `Importing never grants permissions silently. On first open, only ${writingLabel} requests reading and writing. The other ${readingOnlyCount} projects request reading only. Projects matching a name, folder or app ID are skipped and never modified.`
                : `导入不会静默授权。首次打开时，${writingLabel}申请阅读和写作（reading、writing），其余 ${readingOnlyCount} 个项目仅申请阅读权限。同名、同路径或同应用 ID 的项目会自动跳过，保留原样。`}
            </p>
          </div>

          <div className="project-collection-groups" data-testid="collection-items">
            {groups.map(({ key, label, entries }) => entries.length > 0 && (
              <details key={key} open={key !== 'skipped' && key !== 'imported'}>
                <summary data-mm-label={label}>{label} ({entries.length})</summary>
                <ol className="project-collection-items" aria-label={label}>{entries.map(renderProject)}</ol>
              </details>
            ))}
          </div>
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
              disabled={busy || runnableCount === 0}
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
