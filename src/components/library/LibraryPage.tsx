import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import type { LibraryEdit, LibraryRef, LibrarySnapshot, LibrarySource, LibraryTarget } from '../../library-contract'
import { Control, Icon, problem, scope, useLanguage } from './common'
import { LibraryEditor, type Editor } from './LibraryEditor'
import { LibraryList } from './LibraryList'
import { LibraryReader } from './LibraryReader'
import { browseLibrary } from './model'
import './library.css'

type Props = {
  projectId?: string
  initialTarget?: LibraryTarget
  onAsk: (ref: LibraryRef) => Promise<boolean>
}

type Selection = { target: LibraryTarget; sourceId?: string; query: string }

export function LibraryPage({ projectId, initialTarget, onAsk }: Props) {
  const tr = useLanguage()
  const api = window.desktop?.library
  const [data, setData] = useState<LibrarySnapshot>()
  const [groupId, setGroupId] = useState('')
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editor, setEditor] = useState<Editor>()
  const [selection, setSelection] = useState<Selection>()
  const [nav, setNav] = useState(false)
  const [drag, setDrag] = useState(false)
  const [reading, setReading] = useState(false)
  const [asking, setAsking] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const serial = useRef(0)
  const opener = useRef<HTMLElement | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const button = root.current?.querySelector<HTMLButtonElement>(nav ? '.lib-nav > .lib-toggle' : '.lib-back')
    if ((nav || reading) && button?.getClientRects().length) button.focus({ preventScroll: true })
  }, [nav, reading, !!data])
  const group = data?.groups.find(g => g.id === groupId)
  const view = useMemo(() => data && browseLibrary(data, groupId), [data, groupId])
  const firstId = view?.sources.map(source => view.bySource.get(source.id)?.[0]?.id).find(Boolean)
  const fallback = useMemo(() => (firstId ? { documentId: firstId } : undefined), [firstId])
  const target: LibraryTarget | undefined = selection?.target ?? (query.trim() ? undefined : fallback)
  const doc = target && view?.byId.get(target.documentId)
  const source =
    doc &&
    (view?.sources.find(candidate => candidate.id === selection?.sourceId && doc.sourceIds.includes(candidate.id)) ??
      view?.sources.find(candidate => doc.sourceIds.includes(candidate.id)))
  const counts = useMemo(() => {
    const result = new Map<string, number>()
    for (const item of data?.documents ?? []) {
      for (const id of item.groupIds) result.set(id, (result.get(id) ?? 0) + 1)
    }
    return result
  }, [data])

  const reload = useCallback(
    async (refresh = false) => {
      if (!api) return
      const ticket = ++serial.current
      if (refresh) setRefreshing(true)
      try {
        const next = await api.snapshot(refresh)
        if (ticket === serial.current) {
          setData(next)
          if (refresh) {
            setNotice(tr('已刷新资料库', 'Library refreshed'))
            setError('')
          }
        }
      } catch (e) {
        if (ticket === serial.current) setError(problem(e, tr))
      } finally {
        if (refresh) setRefreshing(false)
      }
    },
    [api, tr],
  )
  useEffect(() => {
    void reload()
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = api?.onChanged(() => {
      // Coalesce a burst of index notifications without starving long-running imports.
      timer ??= setTimeout(() => {
        timer = undefined
        void reload()
      }, 300)
    })
    return () => {
      serial.current++
      clearTimeout(timer)
      unsubscribe?.()
    }
  }, [api, reload])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3500)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (!initialTarget) return
    setGroupId('')
    setQuery('')
    setSelection({ target: initialTarget, query: '' })
    setReading(true)
  }, [initialTarget])

  function browse(id: string) {
    setGroupId(id)
    setSelection(undefined)
    setReading(false)
    setNav(false)
    setQuery('')
    setError('')
  }
  function select(next: LibraryTarget, root?: LibrarySource) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setReading(true)
    const { documentId, line, endLine, page, revision } = next
    setSelection({ target: { documentId, line, endLine, page, revision }, sourceId: root?.id, query: query.trim() })
  }
  function back() {
    setReading(false)
    requestAnimationFrame(() =>
      (opener.current?.isConnected ? opener.current : input.current)?.focus({ preventScroll: true }),
    )
  }
  function open(next: Editor) {
    setError('')
    setNotice('')
    setNav(false)
    setEditor(next)
  }
  const manage = (item: LibrarySource) => open({ kind: 'source', source: item })

  useEffect(() => {
    if (editor) return
    const key = (event: KeyboardEvent) => {
      if (input.current && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
        setNav(false)
        setReading(false)
        requestAnimationFrame(() => {
          input.current?.focus()
          input.current?.select()
        })
      } else if (event.key === 'Escape') {
        if (nav) setNav(false)
        else if (reading) back()
        else if (query) {
          setQuery('')
          setSelection(undefined)
        }
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [nav, editor, reading, query])

  async function save(edit: LibraryEdit) {
    const next = await api!.edit(edit)
    serial.current++
    setData(next)
    if (edit.op === 'add') {
      const added = next.sources.find(item => !data?.sources.some(old => old.id === item.id))
      const destination = edit.groupIds.includes(groupId) ? groupId : (edit.groupIds[0] ?? '')
      browse(destination)
      const first = added && next.documents.find(d => d.sourceIds.includes(added.id))
      if (first) setSelection({ target: { documentId: first.id }, sourceId: added?.id, query: '' })
      setNotice(
        added
          ? tr('已链接本地资料', 'Local sources linked')
          : tr('来源已存在，分组已合并', 'Existing sources kept. Groups merged.'),
      )
    } else {
      if (edit.op === 'remove' || edit.op === 'assign' || edit.op === 'relink') browse(groupId)
      setNotice(
        edit.op === 'remove' ? tr('已移除链接，原文件保留', 'Link removed. Original retained.') : tr('已保存', 'Saved'),
      )
    }
    return next
  }

  async function ask(ref: LibraryRef) {
    if (asking) return
    setError('')
    setAsking(true)
    try {
      if (!(await onAsk(ref))) setError(problem('library-chat', tr))
    } catch (error) {
      setError(problem(error, tr))
    } finally {
      setAsking(false)
    }
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDrag(false)
    if (editor || !data) return
    const files = Array.from(event.dataTransfer.files, file => (file as File & { path?: string }).path ?? '')
    if (files.length && files.every(Boolean)) open({ kind: 'add', paths: files, groupId })
    else setError(problem('library-path', tr))
  }

  const all = tr('全部资料', 'All materials')
  const add = tr('添加资料', 'Add sources')
  const ai = tr('AI 主动查阅', 'AI lookup')
  const create = tr('新建分组', 'New group')
  const refresh = tr('刷新资料库', 'Refresh library')
  const manageGroups = tr('浏览分组', 'Browse groups')
  const askGroup = tr('询问这组资料', 'Ask about this group')
  const search = tr('搜索文件名和正文', 'Search names and contents')
  const retry = tr('重试', 'Retry')
  const active = data?.groups.filter(g => g.access !== 'manual').length ?? 0
  const progress = data?.progress
  const indexing = Boolean(progress && progress.done < progress.total)
  const showBlank = !view?.sources.length && !group && !target
  const openAdd = () => open({ kind: 'add', groupId })
  const toggleNav = (
    <Control
      data-mm-label={manageGroups}
      icon="sidebar"
      className="lib-toggle"
      data-testid="library-btn-nav"
      onClick={() => setNav(true)}
    />
  )

  return (
    <div
      ref={root}
      data-mm-sensitive="true"
      data-testid="library-page"
      className={'lib-root no-drag' + (drag ? ' lib-drag' : '')}
      onDragOver={event => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault()
          if (!editor && data) setDrag(true)
        }
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrag(false)
      }}
      onDrop={drop}
    >
      {error && (
        <div role="alert" className="lib-alert">
          {error}
          {api && (
            <Control data-mm-label={retry} onClick={() => reload(true)} disabled={refreshing}>
              {retry}
            </Control>
          )}
          <Control data-mm-label={tr('关闭', 'Dismiss')} icon="x" onClick={() => setError('')} />
        </div>
      )}
      {notice && !editor && (
        <div role="status" className="lib-notice">
          {notice}
        </div>
      )}
      {!api ? (
        <div className="lib-blank">
          {tr('请在 AgentOS 主窗口打开资料库。', 'Open the library in the main AgentOS window.')}
        </div>
      ) : !data || !view ? (
        <div className="lib-blank" role="status">
          {!error && tr('正在读取资料库…', 'Loading library…')}
        </div>
      ) : (
        <div className={'lib-layout' + (nav ? ' lib-navigating' : '') + (reading ? ' lib-reading' : '')}>
          <nav aria-label={tr('资料分组', 'Library groups')} className="lib-nav">
            <Control
              icon="back"
              className="lib-toggle"
              data-mm-label={tr('返回列表', 'Back to list')}
              onClick={() => setNav(false)}
            />
            <div className="lib-scroll">
              <button
                className="lib-section"
                data-mm-sensitive="true"
                data-mm-label={all}
                aria-pressed={!groupId}
                data-testid="library-group-all"
                onClick={() => browse('')}
              >
                <Icon name="files" />
                <span className="lib-ellip">{all}</span>
                <small>{data.documents.length}</small>
              </button>
              <div className="lib-summary lib-group-title">
                <small>{tr('分组', 'Groups')}</small>
                <Control
                  icon="plus"
                  data-mm-label={create}
                  data-testid="library-btn-group"
                  onClick={() => open({ kind: 'group' })}
                />
              </div>
              {data.groups.map(g => (
                <button
                  key={g.id}
                  className="lib-section"
                  data-mm-sensitive="true"
                  data-mm-label={tr('选择分组', 'Select group')}
                  aria-pressed={g.id === groupId}
                  data-testid={'library-group-' + g.id}
                  title={g.name + ' · ' + scope(g, tr)}
                  onClick={() => browse(g.id)}
                >
                  <Icon name="folder" />
                  <span className="lib-ellip">{g.name}</span>
                  <small>{counts.get(g.id) ?? 0}</small>
                </button>
              ))}
              {!data.groups.length && (
                <p className="lib-caption">
                  {tr('分组后可设置哪些项目能主动查阅。', 'Create a group to allow lookup in selected projects.')}
                </p>
              )}
            </div>
            <button
              data-mm-sensitive="true"
              data-mm-label={ai}
              className="lib-access"
              data-testid="library-btn-access"
              onClick={() => open({ kind: 'access' })}
            >
              <Icon name="shield" />
              <span>
                {ai}
                <small>
                  {!data.enabled
                    ? tr('已暂停', 'Paused')
                    : active
                      ? tr(active + ' 个分组已授权', active + ' authorized')
                      : tr('仅手动引用', 'Manual only')}
                </small>
              </span>
              <Icon name="forward" />
            </button>
          </nav>

          {showBlank ? (
            <section className="lib-onboarding">
              <div className="lib-bar">{toggleNav}</div>
              <div className="lib-blank" data-testid="library-empty">
                <Icon name="files" />
                <h2>{tr('链接本地资料', 'Link local materials')}</h2>
                <p>
                  {tr(
                    '把文件或文件夹拖到这里，或选择本地路径。原文件留在原处，支持 Markdown、TXT、PDF 和图片等格式。',
                    'Drag files or folders here, or choose a local path. Markdown, TXT, PDF, images and other supported files stay in place.',
                  )}
                </p>
                <Control
                  data-mm-label={add}
                  icon="plus"
                  variant="primary"
                  data-testid="library-btn-add"
                  onClick={openAdd}
                >
                  {add}
                </Control>
                <small>
                  {tr(
                    '可先用 @ 引用，按分组授权后 AI 才能主动查阅。',
                    'Use @ to reference files. Automatic lookup requires group permission.',
                  )}
                </small>
              </div>
            </section>
          ) : (
            <>
              <section className="lib-index" aria-label={all}>
                <header className="lib-bar">
                  {toggleNav}
                  <label className="lib-search">
                    <Icon name="search" />
                    <input
                      ref={input}
                      placeholder={search}
                      type="search"
                      maxLength={512}
                      data-testid="library-input-search"
                      aria-label={search}
                      data-mm-sensitive="true"
                      data-mm-label={search}
                      value={query}
                      onChange={e => {
                        setQuery(e.target.value)
                        setSelection(undefined)
                        setReading(false)
                      }}
                    />
                  </label>
                  <Control data-mm-label={add} icon="plus" data-testid="library-btn-add" onClick={openAdd} />
                  <Control
                    data-mm-label={refresh}
                    icon="refresh"
                    data-testid="library-btn-refresh"
                    disabled={refreshing}
                    onClick={() => reload(true)}
                  />
                </header>
                <div className="lib-scope">
                  <div className="lib-summary">
                    <strong className="lib-ellip" title={group?.name ?? all}>
                      {group?.name ?? all}
                    </strong>
                    {group && (
                      <>
                        <Control
                          data-mm-label={askGroup}
                          icon="message"
                          data-testid="library-btn-ask-group"
                          disabled={asking || !projectId || !view.byId.size}
                          onClick={() => ask({ kind: 'group', id: group.id })}
                        />
                        <Control
                          data-mm-label={tr('编辑分组', 'Edit group')}
                          icon="settings"
                          data-testid="library-btn-edit-group"
                          onClick={() => open({ kind: 'group', group })}
                        />
                      </>
                    )}
                  </div>
                  {group && (
                    <>
                      <small>
                        {tr('AI 查阅 · ', 'AI lookup · ')}
                        {scope(group, tr)}
                        {!data.enabled && group.access !== 'manual' && tr(' · 已暂停', ' · Paused')}
                      </small>
                      {group.description && (
                        <span className="lib-snippet" title={group.description}>
                          {group.description}
                        </span>
                      )}
                    </>
                  )}
                </div>
                {view.sources.length ? (
                  <LibraryList
                    key={groupId + '/' + query.trim()}
                    api={api}
                    query={query.trim()}
                    indexing={indexing}
                    groupId={groupId}
                    view={view}
                    selected={doc?.id}
                    selectedSource={source?.id}
                    manage={manage}
                    select={select}
                  />
                ) : (
                  <div className="lib-blank">
                    <p>{tr('这个分组还没有资料。', 'No materials in this group.')}</p>
                    <Control icon="plus" data-mm-label={add} onClick={openAdd}>
                      {add}
                    </Control>
                  </div>
                )}
                <footer className="lib-footer">
                  <small>
                    {tr(
                      view.sources.length + ' 个来源 · ' + view.byId.size + ' 份资料',
                      view.sources.length + ' sources · ' + view.byId.size + ' files',
                    )}
                  </small>
                  {progress && (indexing || progress.failed > 0) && (
                    <small
                      role="status"
                      title={tr(
                        '索引进度覆盖全部资料。无法读取的文件可检查原件后重试。',
                        'Progress covers the entire library. Check unreadable originals before retrying.',
                      )}
                      className={indexing ? '' : 'lib-caution'}
                    >
                      {indexing
                        ? tr('索引中 ', 'Indexing ') + progress.done + '/' + progress.total
                        : tr('全库 ' + progress.failed + ' 份未索引', progress.failed + ' not indexed overall')}
                    </small>
                  )}
                </footer>
              </section>
              {doc && target ? (
                <LibraryReader
                  key={[doc.id, target.page, target.line, target.endLine, target.revision, selection?.query].join('/')}
                  target={target}
                  source={source}
                  query={selection?.query ?? ''}
                  data={data}
                  doc={doc}
                  api={api}
                  projectId={projectId}
                  asking={asking}
                  ask={ask}
                  back={back}
                  manage={manage}
                />
              ) : (
                <div className="lib-blank lib-reader">
                  <Icon name="file" />
                  <p>
                    {selection
                      ? tr(
                          '这份资料已移除或暂时无法读取。请检查来源。',
                          'This document is unavailable. Check the linked source.',
                        )
                      : tr('选择一份资料查看原文', 'Select a document to read it here')}
                  </p>
                  {selection && (
                    <Control data-mm-label={tr('返回列表', 'Back to list')} onClick={() => browse(groupId)}>
                      {tr('返回列表', 'Back to list')}
                    </Control>
                  )}
                </div>
              )}
            </>
          )}
          {editor && (
            <LibraryEditor
              api={api}
              data={data}
              editor={editor}
              save={save}
              close={id => {
                if (id !== undefined) browse(id)
                setEditor(undefined)
              }}
            />
          )}
        </div>
      )}
      {drag && (
        <div className="lib-drop">
          <span>{tr('松开以添加本地链接', 'Drop to link local sources')}</span>
        </div>
      )}
    </div>
  )
}
