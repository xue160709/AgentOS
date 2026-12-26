import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LibraryApi, LibraryDocument, LibraryHit, LibrarySource, LibraryTarget } from '../../library-contract'
import { Control, Icon, problem, status, useLanguage } from './common'
import { isLibraryImage, fileLocation, searchVersion, type LibraryView } from './model'

type Actions = {
  manage: (source: LibrarySource) => void
  select: (target: LibraryTarget, source?: LibrarySource) => void
  selected?: string
}

type Props = Actions & {
  view: LibraryView
  query: string
  groupId: string
  api: LibraryApi
  indexing: boolean
  selectedSource?: string
}

function More({ show }: { show: () => void }) {
  const tr = useLanguage()
  return (
    <Control data-mm-label={tr('显示更多', 'Show more')} variant="plain" className="lib-more" onClick={show}>
      {tr('显示更多', 'Show more')}
    </Control>
  )
}

// A citation can point deep into a large folder. Render its page directly,
// without first mounting thousands of rows merely to scroll past them.
function Page<T extends { id: string }>({
  items,
  current,
  children,
}: {
  items: T[]
  current?: string
  children: (item: T) => ReactNode
}) {
  const tr = useLanguage()
  const [range, setRange] = useState({ start: 0, end: 60 })
  const index = current ? items.findIndex(item => item.id === current) : -1
  const start =
    index >= 0 && (index < range.start || index >= range.end)
      ? Math.floor(index / 60) * 60
      : range.start >= items.length
        ? 0
        : range.start
  const end = start === range.start ? range.end : start + 60
  return (
    <>
      {start > 0 && (
        <Control
          data-mm-label={tr('显示前面的资料', 'Show earlier items')}
          variant="plain"
          onClick={() => setRange({ start: start - 60, end })}
        >
          {tr('显示前面的资料', 'Show earlier items')}
        </Control>
      )}
      {items.slice(start, end).map(children)}
      {items.length > end && <More show={() => setRange({ start, end: end + 60 })} />}
    </>
  )
}

function FileRow({
  doc,
  detail,
  hit,
  chosen,
  testId,
  pick,
}: {
  doc: LibraryDocument
  detail: string
  hit?: LibraryHit
  chosen: boolean
  testId: string
  pick: () => void
}) {
  const tr = useLanguage()
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (chosen) button.current?.scrollIntoView({ block: 'nearest' })
  }, [chosen])
  const location = hit?.page
    ? tr('第 ' + hit.page + ' 页', 'Page ' + hit.page)
    : hit?.line
      ? tr('第 ' + hit.line + ' 行', 'Line ' + hit.line)
      : ''
  return (
    <button
      ref={button}
      className="lib-item"
      data-mm-sensitive="true"
      data-mm-label={tr('查看资料', 'Read document')}
      data-testid={testId}
      aria-pressed={chosen}
      title={doc.path}
      onClick={pick}
    >
      <Icon name={isLibraryImage(doc.name) ? 'image' : 'file'} />
      <span>
        <strong className="lib-ellip">{doc.name}</strong>
        {hit?.snippet && hit.snippet !== doc.name && <span className="lib-snippet">{hit.snippet}</span>}
        {(detail !== doc.name || location) && (
          <small className="lib-ellip">
            {location && location + ' · '}
            {detail}
          </small>
        )}
      </span>
    </button>
  )
}

function SourceRow({
  source,
  files,
  expanded,
  manage,
  select,
  selected,
}: Actions & {
  source: LibrarySource
  files: LibraryDocument[]
  expanded: boolean
}) {
  const tr = useLanguage()
  const [open, setOpen] = useState(expanded || !!selected)
  useEffect(() => {
    if (selected) setOpen(true)
  }, [selected])
  const folder = source.kind === 'folder'
  const file = !folder && files[0]
  const canExpand = folder && (source.status === 'ready' || source.status === 'partial')
  const folderLabel = tr('展开或收起文件夹', 'Toggle folder')
  return (
    <div className="lib-source">
      <div className="lib-source-row">
        {file ? (
          <FileRow
            doc={file}
            detail={source.path}
            testId={'library-source-' + source.id}
            chosen={selected === file.id}
            pick={() => select({ documentId: file.id }, source)}
          />
        ) : (
          <button
            className="lib-item"
            aria-expanded={canExpand ? open : undefined}
            data-mm-sensitive="true"
            data-mm-label={canExpand ? folderLabel : tr('查看来源', 'View source')}
            data-testid={'library-source-' + source.id}
            title={source.path}
            onClick={() => (canExpand ? setOpen(!open) : manage(source))}
          >
            <Icon name={folder ? 'folder' : 'file'} />
            <span>
              <strong className="lib-ellip">{source.name}</strong>
              <small className={'lib-ellip' + (source.status === 'ready' ? '' : ' lib-caution')}>
                {source.status !== 'ready' && status(source, tr) + ' · '}
                {folder && tr(files.length + ' 份', '' + files.length + ' files') + ' · '}
                {source.path}
              </small>
            </span>
            {folder && <Icon name={open ? 'chevron' : 'forward'} />}
          </button>
        )}
        <Control
          data-mm-label={tr('管理来源', 'Manage source')}
          icon="moreHorizontal"
          data-testid={'library-manage-' + source.id}
          onClick={() => manage(source)}
        />
      </div>
      {folder && open && (
        <div className="lib-nested">
          {!files.length && source.status === 'ready' && <p>{tr('未找到支持的文件。', 'No supported files found.')}</p>}
          <Page items={files} current={selected}>
            {doc => (
              <FileRow
                key={doc.id}
                doc={doc}
                detail={fileLocation(doc.path, source.path)}
                testId={'library-document-' + source.id + '-' + doc.id}
                chosen={selected === doc.id}
                pick={() => select({ documentId: doc.id }, source)}
              />
            )}
          </Page>
        </div>
      )}
    </div>
  )
}

export function LibraryList({ view, api, query, groupId, indexing, selectedSource, ...actions }: Props) {
  const tr = useLanguage()
  const [limit, setLimit] = useState(60)
  const version = useMemo(() => (query ? searchVersion(view) : ''), [view, query])
  const [results, setResults] = useState<{ version: string; hits: LibraryHit[] }>()
  const hits = results?.version === version ? results.hits : undefined
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!query) return
    let current = true
    const timer = setTimeout(() => {
      void api.search(query, groupId || undefined).then(
        result => {
          if (current) {
            setResults({ version, hits: result })
            setError('')
          }
        },
        e => {
          if (current) setError(problem(e, tr))
        },
      )
    }, 190)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [api, query, groupId, tr, retry, indexing, version])

  if (query) {
    const visible = hits?.filter(hit => {
      const doc = view.byId.get(hit.documentId)
      return doc && (!hit.revision || doc.revision === hit.revision)
    })
    return (
      <div className="lib-list" data-testid="library-list-results">
        {error ? (
          <div className="lib-caption" role="alert">
            {error}
            <Control
              variant="plain"
              icon="refresh"
              data-mm-label={tr('重试', 'Retry')}
              onClick={() => setRetry(count => count + 1)}
            >
              {tr('重试', 'Retry')}
            </Control>
          </div>
        ) : !visible?.length ? (
          <p role="status" className="lib-caption">
            {!hits || indexing
              ? tr('正在查找…', 'Searching…')
              : tr('没有找到结果。试试其他关键词。', 'No results. Try a different keyword.')}
          </p>
        ) : (
          visible.slice(0, limit).map((hit, index) => {
            const doc = view.byId.get(hit.documentId)!
            return (
              <FileRow
                key={index}
                doc={doc}
                detail={doc.path}
                testId={'library-hit-' + index}
                hit={hit}
                chosen={actions.selected === doc.id}
                pick={() => actions.select(hit)}
              />
            )
          })
        )}
        {visible && visible.length > limit && <More show={() => setLimit(n => n + 60)} />}
      </div>
    )
  }
  return (
    <div className="lib-list" data-testid="library-list-sources">
      <Page items={view.sources} current={selectedSource}>
        {source => (
          <SourceRow
            key={source.id}
            {...actions}
            selected={source.id === selectedSource ? actions.selected : undefined}
            source={source}
            files={view.bySource.get(source.id) ?? []}
            expanded={source === view.sources[0]}
          />
        )}
      </Page>
    </div>
  )
}
