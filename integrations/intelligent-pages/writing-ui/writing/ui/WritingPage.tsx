import { peerLink } from '../../../peer-link'
import { PublicationLog } from './PublicationLog'
import type { EditorView } from 'prosemirror-view'
import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
} from 'react'
import { FilePlus2, FolderPlus, List, PanelLeft, X } from 'lucide-react'
import { parseRecordLink } from '../../agentos/reader-link'
import { message } from '../contract'
import type { WritingProps } from '../entry'
import { fileFromURL, internalRoute } from '../routes'
import { copyText, desktop } from './client'
import { Podcast } from './Podcast'
import { Button, WritingSurface } from './Controls'
import { Editor } from './Editor'
import { dirty } from './draft'
import { ArticleActions } from './ArticleActions'
import { CompareDraft, FolderManager, NewArticle, SaveCopy, Unsaved } from './LibraryDialogs'
import { LibraryPanel } from './LibraryPanel'
import { Outline, jump } from './Markdown'
import { IllustrationTool } from './Illustrate'
import { useDocuments } from './useDocuments'
import { titleOf } from './tree'
import './writing.css'

const Publish = lazy(() => import('./Publish'))

type Dialog =
  | { type: 'history'; returnTo?: string; forDocument?: string }
  | { type: 'copy' | 'compare' | 'folders' | 'illustrate' | 'wechat' | 'website' }
  | { type: 'new'; directory?: string; file?: File }

export default function WritingPage(props: WritingProps) {
  const { active, navigate, url, warning, dismissWarning } = props
  const [api] = useState(() => desktop())
  const [acknowledged, acknowledge] = useState<string>()
  const {
    library,
    listing,
    files,
    current,
    doc,
    article,
    draft,
    update,
    saveFailed,
    saveDraft,
    retrySave,
    saveCopy,
    copying,
    recovered,
    recoveryError,
    pendingDrafts,
    keepDraft,
    retryRecovery,
    retrying,
    useOriginal,
    select,
    guard,
    continuation,
    setContinuation,
    discard,
    create,
    refresh,
    replaceLibrary,
    afterIllustration,
    error,
    setError,
    notice,
    setNotice,
    busy,
    saving,
  } = useDocuments(props)
  const [dialog, setDialog] = useState<Dialog | undefined>(() => {
    const target = peerLink(url)
    if (target?.slug === 'writing' && target.post && target.documentId && target.documentId === article?.id) {
      return { type: 'history', returnTo: target.post, forDocument: target.documentId }
    }
  })
  const [dragging, setDragging] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [width, setWidth] = useState(0)
  const [libraryOpen, setLibraryOpen] = useState<boolean>()
  const [outlineOpen, setOutlineOpen] = useState<boolean>()
  const [hasSections, setHasSections] = useState(false)
  const [paused, pauseSave] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const libraryWrap = useRef<HTMLDivElement>(null)
  const wasDrawer = useRef(false)
  const scroll = useRef<HTMLDivElement>(null)
  const rendered = useRef<HTMLElement>(null)
  const editorRef = useRef<EditorView | null>(null)
  const dragDepth = useRef(0)
  const isNarrow = width < 680
  const libraryVisible = libraryOpen ?? !isNarrow
  const drawer = isNarrow && libraryVisible
  const bodyWidth = width - (libraryVisible && !drawer ? Math.min(278, Math.max(218, width * 0.245)) : 0)
  const wide = bodyWidth >= 828
  const showOutline = !!article && (outlineOpen ?? (wide && hasSections))
  const source = draft?.text ?? article?.text ?? ''
  const deferred = useDeferredValue(source)
  const changed = !!draft && dirty(draft)
  const copyOnly = !!article?.readonly || saveFailed
  const list = current?.kind === 'podcast' ? listing.podcasts : listing.articles
  const position = list.findIndex((item) => item.id === current?.id)
  const name = current && titleOf(current)
  const [count, setCount] = useState(0)
  const hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''

  useLayoutEffect(() => {
    const el = root.current!
    const measure = () => {
      if (el.clientWidth) setWidth(el.clientWidth)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    setOutlineOpen(undefined)
    // Decide the initial layout once per file. Creating a section while
    // typing should not move the page sideways under the cursor.
    setHasSections((rendered.current?.querySelectorAll('h1[id],h2[id],h3[id]').length ?? 0) > 1)
  }, [doc?.id])
  useEffect(() => {
    if (!active || !showOutline || wide) return
    function outside(e: PointerEvent) {
      if (
        e.target instanceof Element &&
        !e.target.closest('.wr-outline-wrap,.wr-document-bar [aria-label="文章目录"]')
      )
        setOutlineOpen(false)
    }
    const owner = root.current!
    owner.addEventListener('pointerdown', outside, true)
    return () => owner.removeEventListener('pointerdown', outside, true)
  }, [active, showOutline, wide])
  useEffect(() => {
    const prev = wasDrawer.current
    wasDrawer.current = drawer
    if (!active) return
    const focused = document.activeElement
    const inPage = !focused || focused === document.body || root.current?.contains(focused)
    if (drawer && !prev && inPage && !libraryWrap.current?.contains(focused)) {
      const target = libraryWrap.current?.querySelector<HTMLElement>(
        '[aria-current="true"],button:not(:disabled)',
      )
      target?.focus({ preventScroll: true })
    } else if (!drawer && prev && (!focused || focused === document.body)) {
      root.current
        ?.querySelector<HTMLElement>('.wr-document-bar button:not(:disabled)')
        ?.focus({ preventScroll: true })
    }
  }, [active, drawer])
  useEffect(() => {
    if (!active) {
      setDragging(false)
      // 来回核对来源和看板时保留发布记录；如果读者已切换稿件，不能带到新文章。
      setDialog(current => current?.type === 'history' && current.returnTo ? current : undefined)
      setContinuation(null)
    } else {
      setDialog(current => current?.type === 'history' && current.forDocument &&
        current.forDocument !== doc?.id ? undefined : current)
      if (hash) jump(rendered.current, hash)
    }
  }, [active, hash, doc?.id, setContinuation])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 2400)
    return () => clearTimeout(timer)
  }, [notice, setNotice])
  const selectFile = useCallback(
    (id: string) => {
      if (busy) return
      if (drawer) setLibraryOpen(false)
      select(id)
    },
    [busy, drawer, select],
  )
  const selectDraft = useCallback((id: string) => {
    if (id !== doc?.id) return selectFile(id)
    if (drawer) setLibraryOpen(false)
    setDialog({ type: 'compare' })
  }, [doc?.id, drawer, selectFile])
  useEffect(() => {
    if (!active || dialog || continuation) return
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('.wr-dialog,.wr-link-form')) return
      if (article && !busy && !paused && !exporting && position >= 0 && !event.repeat &&
          event.ctrlKey && event.altKey && !event.metaKey && !event.shiftKey &&
          (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        if (event.target instanceof Element && event.target.closest('input,textarea,select,.wr-popup')) return
        const target = list[position + (event.key === 'ArrowUp' ? -1 : 1)]
        if (!target) return
        event.preventDefault()
        event.stopPropagation()
        selectFile(target.id)
        return
      }
      if (event.key === 'Escape') {
        if (drawer) setLibraryOpen(false)
        if (!wide && showOutline) setOutlineOpen(false)
      }
      if (!event.shiftKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        event.stopPropagation()
        if ((changed || copyOnly) && !busy && !paused) {
          if (copyOnly) setDialog({ type: 'copy' })
          else void saveDraft().catch((error) => setError(message(error)))
        }
      }
    }
    const owner = root.current!
    owner.addEventListener('keydown', shortcut, true)
    return () => owner.removeEventListener('keydown', shortcut, true)
  }, [active, changed, busy, paused, dialog, continuation, saveDraft, setError, drawer, wide, showOutline, copyOnly, article, exporting, list, position, selectFile])

  const saveNow = useCallback(() => {
    if (!busy && changed) void saveDraft().catch((error) => setError(message(error)))
  }, [busy, changed, saveDraft, setError])
  useEffect(() => {
    if (!active || !changed || busy || paused || dialog || continuation || copyOnly || recovered) return
    const timer = window.setTimeout(saveNow, 1600)
    return () => window.clearTimeout(timer)
  }, [active, changed, busy, paused, dialog, continuation, copyOnly, recovered, saveNow])

  const close = () => setDialog(undefined)
  const openFolders = useCallback(() => guard(() => setDialog({ type: 'folders' })), [guard])
  const openNew = useCallback(
    (dir?: string, file?: File) =>
      guard(() =>
        setDialog({
          type: 'new',
          directory: dir ?? (current?.kind === 'article' ? current.parent : undefined),
          file,
        }),
      ),
    [guard, current],
  )
  const onLink = useCallback(
    (href: string) => {
      const record = parseRecordLink(href)
      if (record) return navigate('/read/' + encodeURIComponent(record))
      if (internalRoute(href)) {
        if (/^\/writing(?:[?#]|$)/.test(href)) {
          const target = fileFromURL(href)
          const targetHash = href.includes('#') ? href.slice(href.indexOf('#')) : ''
          if (target && target === doc?.id) return targetHash ? jump(rendered.current, targetHash) : undefined
          if (target) return select(target, targetHash)
          return guard(() => navigate(href))
        }
        return navigate(href)
      }
      if (href.startsWith('#')) return jump(rendered.current, href)
      if (/^https?:\/\//i.test(href)) {
        void api.openExternal(href).catch((error) => setError(message(error)))
        return
      }
      if (!article) return
      void api
        .link(article.id, href)
        .then((id) => select(id, href.includes('#') ? href.slice(href.indexOf('#')) : ''))
        .catch((error) => setError(message(error)))
    },
    [api, article, doc?.id, guard, navigate, select, setError],
  )

  async function output(action: 'copy' | 'pdf' | 'markdown') {
    if (!article || !name || busy || exporting || !source) return
    setExporting(true)
    if (!saveFailed) setError('')
    try {
      if (action === 'markdown') {
        await copyText(source)
        setNotice('已复制 Markdown 原文')
        return
      }
      const { exportPDF, formattedArticle } = await import('./export')
      const { withSnapshot } = await import('./snapshot')
      if (api !== desktop()) return
      await withSnapshot({ ...article, text: source }, draft?.images ?? [], async (content) => {
        if (action === 'pdf') {
          if (await exportPDF(content, article.id, name, api)) setNotice('PDF 已导出')
        } else {
          const { html, text } = await formattedArticle(content, name)
          await api.copy({ html, text })
          setNotice('已复制排版内容')
        }
      })
    } catch (error) {
      setError(message(error))
    } finally {
      setExporting(false)
    }
  }
  function drop(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    if (busy || dialog || !active) return
    const dropped = Array.from(event.dataTransfer.files)
    if (dropped.length !== 1 || !/\.md$/i.test(dropped[0].name)) return setError('请一次拖入一个 .md 文件。')
    openNew(undefined, dropped[0])
  }
  return (
    <WritingSurface.Provider value={root}>
    <div
      ref={root}
      className="wr-page"
      data-testid="writing-page"
      onDragEnter={(e) => {
        if (
          e.dataTransfer.types.includes('Files') &&
          !Array.from(e.dataTransfer.items).some((item) => item.type.startsWith('image/'))
        ) {
          e.preventDefault()
          dragDepth.current++
          setDragging(true)
        }
      }}
      onDragLeave={() => {
        if (--dragDepth.current <= 0) {
          dragDepth.current = 0
          setDragging(false)
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDrop={drop}
    >
      {dragging && <div className="wr-drop">松开鼠标，选择文件夹导入 Markdown</div>}
      {drawer && (
        <button
          type="button"
          className="wr-scrim"
          data-mm-label="收起资料库"
          aria-label="收起资料库"
          onClick={() => setLibraryOpen(false)}
        />
      )}
      <div
        ref={libraryWrap}
        className={'wr-library-wrap' + (drawer ? ' is-drawer' : '')}
        hidden={!libraryVisible}
        inert={!libraryVisible}
      >
        <LibraryPanel
          library={library}
          current={current}
          pendingDrafts={pendingDrafts}
          onDraft={selectDraft}
          busy={busy}
          onSelect={selectFile}
          onNew={openNew}
          onSettings={openFolders}
        />
      </div>
      <section className="wr-work" inert={drawer}>
        <div className="wr-bar wr-document-bar">
          <Button
            label={libraryVisible ? '收起资料库' : '打开资料库'}
            icon={PanelLeft}
            aria-expanded={libraryVisible}
            onClick={() => setLibraryOpen(!libraryVisible)}
          />
          {!libraryVisible && (
            <Button label="新建文章" icon={FilePlus2} disabled={busy} onClick={() => openNew()} />
          )}
          <span className="wr-name-label" title={current?.location || current?.name || library.title}>
            {current?.name || library.title}
          </span>
          {article?.readonly && <span className="wr-access" title="修改会保留为本机草稿，原文只读">
            {changed ? '本机草稿 · 原文只读' : '原文只读'}
          </span>}
          {article && <span className="wr-count">{count.toLocaleString('zh-CN')} 字</span>}
          {doc && 'audio' in doc && <div className="wr-paging">
            <Button label="上一集" caption="上一集" disabled={busy || position <= 0}
              onClick={() => selectFile(list[position - 1].id)} />
            <Button label="下一集" caption="下一集" disabled={busy || position < 0 || position >= list.length - 1}
              onClick={() => selectFile(list[position + 1].id)} />
          </div>}
          {article && (
            <Button
              icon={List}
              label="文章目录"
              aria-expanded={showOutline}
              onClick={() => setOutlineOpen(!showOutline)}
            />
          )}
          {active && article && <div className="wr-tools">
            <ArticleActions
              previous={position > 0 ? () => selectFile(list[position - 1].id) : undefined}
              next={position >= 0 && position < list.length - 1 ? () => selectFile(list[position + 1].id) : undefined}
              doc={{ id: article.id, name: name || current?.name || '未命名文章' }}
              navigate={navigate}
              editorRef={editorRef}
              key={article.id}
              changed={changed}
              saving={saving}
              failed={saveFailed}
              busy={busy || exporting || paused}
              hasText={!!source}
              copyOnly={copyOnly}
              save={copyOnly ? () => setDialog({ type: 'copy' }) : saveNow}
              retry={saveFailed && changed && !article.readonly && !draft?.base.readonly
                ? () => void retrySave().catch((error) => setError(message(error)))
                : undefined}
              output={(action) => void output(action)}
              open={(type) => setDialog({ type })}
            />
          </div>}
        </div>
        {(warning || (recovered && doc?.id !== acknowledged)) && <div className="wr-host-notice" role="status">
          <span>{warning || '已恢复上次编辑的草稿。保存前请核对内容。'}</span>
          {!warning && draft && <Button label="对照原稿" disabled={busy} onClick={() => setDialog({ type: 'compare' })}>
            对照原稿
          </Button>}
          <Button label="关闭通知" icon={X} onClick={() => warning ? dismissWarning?.() : acknowledge(doc?.id)} />
        </div>}
        {recoveryError && <div className="wr-error" role="alert">
          <span>{recoveryError}</span>
          <Button label="重试同步恢复草稿" disabled={retrying} onClick={() => void retryRecovery()}>
            {retrying ? '重试中…' : '重试同步'}
          </Button>
        </div>}
        {error && (
          <div role="alert" className="wr-error">
            <span>{error}</span>
            {saveFailed && changed && article && !article.readonly && !draft?.base.readonly && (
              <Button label="重试保存" caption="重试保存" disabled={busy || exporting || paused}
                onClick={() => void retrySave().catch(error => setError(message(error)))} />
            )}
            {saveFailed && changed && <Button label="另存为本地副本" caption="另存副本" disabled={busy}
              onClick={() => setDialog({ type: 'copy' })} />}
            {saveFailed && changed && !!source && (
              <Button
                label="复制当前 Markdown"
                title="复制当前 Markdown 文字和图片路径"
                disabled={busy || exporting || paused}
                onClick={() => void output('markdown')}
              >
                复制当前 Markdown
              </Button>
            )}
            <Button label="重新读取" onClick={() => guard(() => void refresh())}>
              重新读取
            </Button>
            <Button label="关闭提示" icon={X} onClick={() => setError('')} />
          </div>
        )}
        {notice && (!error || saveFailed) && (
          <div className="wr-notice" role="status">
            {notice}
          </div>
        )}
        {!doc && (
          <div className="wr-empty">
            <strong>{files.length ? '选择文章开始阅读' : '资料库里还没有文章'}</strong>
            <p>
              {files.length ? '从资料库选择一篇文章或一集播客。' : '添加已有的文章目录，或拖入一篇 Markdown 文件。'}
            </p>
            <Button
              label="管理文件夹"
              icon={FolderPlus}
              caption="管理文件夹"
              className="wr-primary"
              onClick={openFolders}
            />
          </div>
        )}
        {doc && 'audio' in doc && <Podcast doc={doc} key={doc.id} name={name} />}
        {article && (
          <div className="wr-layout" inert={copying}>
            <div className="wr-preview">
              <div ref={scroll} className="wr-scroll">
                <Editor
                  editorRef={editorRef}
                  key={article.id}
                  rendered={rendered}
                  article={article}
                  draft={draft}
                  update={update}
                  active={active && !drawer && !dialog && !continuation}
                  pauseSave={pauseSave}
                  onCount={setCount}
                  onError={setError}
                  onNotice={setNotice}
                  onLink={onLink}
                />
              </div>
            </div>
            {showOutline && (
              <div className={'wr-outline-wrap' + (wide ? '' : ' is-floating')}>
                <Outline
                  key={article.id}
                  article={rendered}
                  text={deferred}
                  close={() => {
                    if (!wide) setOutlineOpen(false)
                  }}
                />
              </div>
            )}
          </div>
        )}
      </section>
      {continuation && draft && active && (
        <Unsaved
          cancel={() => setContinuation(null)}
          keep={keepDraft ? async () => {
            await keepDraft()
            setContinuation(null)
            continuation()
          } : undefined}
          discard={() => {
            discard(draft.base.id)
            setContinuation(null)
            continuation()
          }}
          copyOnly={copyOnly}
          save={async () => {
            await saveDraft(true)
            setContinuation(null)
            continuation()
          }}
        />
      )}
      {active && draft && dialog?.type === 'compare' && (
        <CompareDraft key={draft.base.id} draft={draft} name={name || '未命名文章'} close={close}
          copy={() => setDialog({ type: 'copy' })}
          discard={current => { useOriginal(current); close() }} />
      )}
      {article && active && dialog?.type === 'copy' && (
        <SaveCopy name={name || '未命名文章'} destinations={listing.destinations}
          managed={library.mounts.find(mount => mount.managed && mount.kind === 'article')?.id}
          save={(title, directory) => saveCopy(title, false, directory)} close={close} />
      )}
      {article && active && name && dialog?.type === 'history' && (
        <PublicationLog key={'history-' + article.id} article={article} name={name} close={close}
          returnTo={dialog.returnTo} navigate={(path, postId) => {
            setDialog({ type: 'history', returnTo: postId, forDocument: article.id })
            navigate(path)
          }} />
      )}
      {dialog?.type === 'folders' && active && (
        <FolderManager library={library} update={replaceLibrary} close={close} refresh={() => { close(); void refresh() }} />
      )}
      {dialog?.type === 'new' && active && (
        <NewArticle
          destinations={listing.destinations}
          preferred={dialog.directory}
          file={dialog.file}
          close={close}
          addFolder={openFolders}
          create={async (input) => {
            await create(input)
            setLibraryOpen(undefined)
            close()
          }}
        />
      )}
      {article && (
        <IllustrationTool
          key={article.id}
          doc={article}
          open={active && dialog?.type === 'illustrate'}
          close={close}
          refresh={afterIllustration}
        />
      )}
      {article && active && name && (dialog?.type === 'wechat' || dialog?.type === 'website') && (
        <Suspense fallback={null}>
          <Publish initial={dialog.type} doc={article} name={name} close={close} />
        </Suspense>
      )}
    </div>
    </WritingSurface.Provider>
  )
}
