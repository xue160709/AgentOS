import { useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type {
  LibraryApi,
  LibraryDocument,
  LibraryPreview,
  LibraryRef,
  LibrarySnapshot,
  LibrarySource,
  LibraryTarget,
} from '../../library-contract'
import { Control, Icon, problem, useLanguage } from './common'
import { accessGroups, imagePreviewUrl, isLibraryImage, pageTarget, stepImageZoom, visibleLines } from './model'
import { findPreviewMatch } from '../preview-find'

type Props = {
  api: LibraryApi
  data: LibrarySnapshot
  doc: LibraryDocument
  target: LibraryTarget
  source?: LibrarySource
  query: string
  projectId?: string
  asking: boolean
  ask: (ref: LibraryRef) => void
  back: () => void
  manage: (source: LibrarySource) => void
}

type Result = { key: string; body?: LibraryPreview; error?: string }

export function LibraryReader({ api, data, doc, target, source, query, projectId, asking, ask, back, manage }: Props) {
  const tr = useLanguage()
  const image = isLibraryImage(doc.name)
  const imageRef = useRef<HTMLImageElement>(null)
  const [loaded, setLoaded] = useState<{ key: string; width: number; height: number }>()
  const [zoom, setZoom] = useState<number>()
  const pdf = /\.pdf$/i.test(doc.name)
  const markdown = /\.(?:md|mdx|markdown)$/i.test(doc.name)
  const [plain, setPlain] = useState(Boolean(target.line))
  const [offset, setOffset] = useState(0)
  const [result, setResult] = useState<Result>()
  const [retry, setRetry] = useState(0)
  const [locationError, setLocationError] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const key = [doc.id, doc.revision, offset, retry].join('/')
  const body = result?.key === key ? result.body : undefined
  const error = result?.key === key ? result.error : undefined
  const imageUrl = image ? imagePreviewUrl(body?.image) : undefined
  const size = loaded?.key === key ? loaded : undefined
  const oversized = image && doc.size > 5 * 1024 ** 2
  const changed = Boolean(body && target.revision && target.revision !== body.revision)
  const first = pdf ? (body?.page ?? 1) : (body?.startLine ?? 1)
  const max = (pdf ? body?.pageCount : body?.lineCount) || 1
  const last = body && !pdf ? first + visibleLines(body) - 1 : first
  const rich = markdown && !plain && (body?.text.length ?? 0) < 80_000
  const groups = accessGroups(data, doc.groupIds, projectId)
  const name = data.projects.find(item => item.id === projectId)?.name
  const reveal = tr('在文件管理器中显示', 'Show in file manager')
  const background = !projectId
    ? tr('需打开普通项目对话', 'Open a regular project chat')
    : groups.length
      ? tr('当前项目可主动查阅', 'Automatic lookup in this project')
      : tr('当前仅手动引用', 'Manual reference only')
  const controls = (
    <Control icon="back" className="lib-back" data-mm-label={tr('返回列表', 'Back to list')} onClick={back} />
  )

  useEffect(() => {
    let current = true
    const request = offset ? { documentId: doc.id, ...(pdf ? { page: offset } : { line: offset }) } : pageTarget(target)
    void api.preview(request).then(
      value => {
        if (!current) return
        if (image && !imagePreviewUrl(value.image)) setResult({ key, error: problem('library-image-invalid', tr) })
        else setResult({ key, body: value })
      },
      reason => {
        if (current) setResult({ key, error: problem(reason, tr) })
      },
    )
    return () => {
      current = false
    }
  }, [key, api, doc.id, image, pdf, target, offset, tr])

  useEffect(() => {
    const area = scroller.current
    if (!body || !area) return
    area.scrollTop = 0
    const focus = area.querySelector('.lib-line > mark') ?? area.querySelector('mark')
    focus?.scrollIntoView({ block: 'center' })
  }, [body, plain])

  const showFile = () => {
    setLocationError('')
    void api.reveal(doc.id).catch(reason => setLocationError(problem(reason, tr)))
  }
  const lookup = tr('询问 AI', 'Ask AI')
  const pageLabel = pdf ? tr('跳转到页码', 'Go to page') : tr('跳转到行号', 'Go to line')
  const canAsk = !!projectId && body && (image ? size && !oversized : !body.scanned && (body.text.trim() || max > 1))
  const changeScale = (direction: 1 | -1) => {
    const img = imageRef.current
    if (!img || !size) return
    const ratio = zoom ?? (img.clientWidth / size.width || 1)
    setZoom(stepImageZoom(ratio, direction))
  }

  return (
    <section className="lib-reader" data-testid="library-reader" aria-label={tr('资料预览', 'Document preview')}>
      <header className="lib-bar">
        {controls}
        <small className="lib-ellip lib-grow" title={groups.map(g => g.name).join(' · ')}>
          <Icon name="shield" />
          {background}
        </small>
        <Control data-mm-label={reveal} icon="folder" data-testid="library-btn-reveal" onClick={showFile} />
        {source && (
          <Control
            icon="moreHorizontal"
            data-mm-label={tr('管理来源', 'Manage source')}
            onClick={() => manage(source)}
          />
        )}
        <Control
          icon="message"
          variant="primary"
          data-testid="library-btn-ask"
          data-mm-label={lookup}
          title={
            name
              ? tr('添加到「' + name + '」对话草稿', 'Add to a draft in “' + name + '”')
              : tr('请先打开普通项目对话', 'Open a regular project chat first')
          }
          disabled={!canAsk || asking}
          onClick={() => ask({ kind: 'document', id: doc.id })}
        >
          {lookup}
        </Control>
      </header>
      <div ref={scroller} className="lib-body">
        <div>
          <h2>{doc.name}</h2>
          <div className="lib-meta">
            <span>
              {new Date(doc.modifiedAt).toLocaleString(undefined, {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
            <span>
              {doc.size >= 1048576 ? (doc.size / 1048576).toFixed(1) + ' MiB' : Math.ceil(doc.size / 1024) + ' KiB'}
            </span>
            {size && <span>{size.width} × {size.height} px</span>}
            {pdf && <span>{tr('PDF 提取文字', 'PDF text')}</span>}
          </div>
          <div className="lib-document-path" title={doc.path}>
            {doc.path}
          </div>
          {locationError && (
            <p role="alert" className="lib-error">
              {locationError}
            </p>
          )}
          {changed && (
            <p className="lib-note" role="status">
              {tr(
                '原文件有更新，引用位置可能已变化。下方显示当前版本。',
                'The original changed. The citation may have moved in the current version below.',
              )}
            </p>
          )}
          {body?.truncated && (
            <p className="lib-note">
              {tr(
                '仅部分内容可检索和预览。请打开原文件查看完整内容。',
                'Only part of the document is searchable and visible. See the original for the full text.',
              )}
            </p>
          )}
          {!body && !error && <p role="status">{tr('正在读取原文…', 'Loading original…')}</p>}
          {error && (
            <>
              <p role="alert" className="lib-error">
                {error}
              </p>
              <Control data-mm-label={tr('重试', 'Retry')} icon="refresh" onClick={() => setRetry(n => n + 1)}>
                {tr('重试', 'Retry')}
              </Control>
            </>
          )}
          {body && imageUrl && (
            <>
              <div className="lib-image-stage">
                <img
                  key={key}
                  ref={imageRef}
                  data-testid="library-image"
                  src={imageUrl}
                  alt={doc.name}
                  draggable={false}
                  decoding="async"
                  style={zoom && size ? { width: size.width * zoom, maxWidth: 'none', maxHeight: 'none' } : undefined}
                  onLoad={({ currentTarget }) => {
                    setZoom(undefined)
                    setLoaded({ key, width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })
                  }}
                  onError={() => setResult(prev => prev?.key === key
                    ? { key, error: problem('library-image-invalid', tr) }
                    : prev)}
                />
              </div>
              <p className="lib-image-hint">
                {oversized
                  ? tr('此图片仅可预览。发送给 AI 的图片每张不能超过 5 MiB。', 'Preview only. Each image sent to AI must be 5 MiB or smaller.')
                  : tr('按文件名检索。引用或授权查阅时，图片可能发送给支持看图的云端模型。', 'Search by file name. Referenced or authorized images may be sent to a cloud vision model.')}
                {/\.gif$/i.test(doc.name) && tr(' GIF 动画的识别效果取决于模型。', ' GIF animation support depends on the model.')}
              </p>
            </>
          )}
          {body && !image && (
            <article data-testid="library-text" className="lib-text">
              {body.scanned || !body.text.trim() ? (
                <p className="lib-note">
                  {pdf
                    ? tr(
                        '没有可提取的文字。扫描页需要先进行文字识别，请在本机查看原 PDF。',
                        'No text found. Scanned pages need OCR. View the original PDF on this device.',
                      )
                    : tr('此处没有正文。', 'No text here.')}
                </p>
              ) : rich ? (
                <Markdown
                  remarkPlugins={[remarkGfm]}
                  skipHtml
                  components={{
                    a: ({ children }) => <span>{children}</span>,
                    img: ({ alt }) => (alt ? <span>{alt}</span> : null),
                  }}
                >
                  {body.text}
                </Markdown>
              ) : pdf ? (
                <div className="lib-pdf">
                  <Highlight text={body.text} query={query} />
                </div>
              ) : (
                body.text
                  .split('\n')
                  .slice(0, visibleLines(body))
                  .map((text, i) => {
                    const line = first + i
                    const cited =
                      !offset &&
                      !changed &&
                      target.line &&
                      line >= target.line &&
                      line <= (target.endLine ?? target.line)
                    return (
                      <div key={line} className="lib-line" data-line={line}>
                        <span aria-hidden>{line}</span>
                        {cited ? (
                          <mark>{text || ' '}</mark>
                        ) : (
                          <div>
                            <Highlight query={query} text={text} />
                          </div>
                        )}
                      </div>
                    )
                  })
              )}
            </article>
          )}
        </div>
      </div>
      {body && image && size && (
        <footer className="lib-bar lib-zoom">
          <Control data-mm-label={tr('适应窗口', 'Fit to window')} aria-pressed={!zoom} onClick={() => setZoom(undefined)}>
            {tr('适应窗口', 'Fit')}
          </Control>
          <Control data-mm-label={tr('实际大小', 'Actual size')} aria-pressed={zoom === 1} onClick={() => setZoom(1)}>
            100%
          </Control>
          <div className="lib-grow" />
          <Control data-mm-label={tr('缩小图片', 'Zoom out')} disabled={!!zoom && zoom <= 0.05} onClick={() => changeScale(-1)}>
            −
          </Control>
          <span aria-live="polite">{zoom ? Math.round(zoom * 100) + '%' : tr('自动', 'Auto')}</span>
          <Control data-mm-label={tr('放大图片', 'Zoom in')} icon="plus" disabled={zoom === 4} onClick={() => changeScale(1)} />
        </footer>
      )}
      {body && !image && (
        <footer className="lib-bar">
          {markdown && body.text.length < 80_000 && (
            <Control
              variant="plain"
              data-mm-label={plain ? tr('排版预览', 'Formatted') : tr('显示行号', 'Show lines')}
              onClick={() => setPlain(!plain)}
            >
              {plain ? tr('排版预览', 'Formatted') : tr('显示行号', 'Show lines')}
            </Control>
          )}
          <div className="lib-grow" />
          <Control
            icon="back"
            data-testid="library-btn-prev"
            data-mm-label={tr('上一页', 'Previous')}
            disabled={first <= 1}
            onClick={() => setOffset(Math.max(1, first - (pdf ? 1 : 200)))}
          />
          <form
            key={first}
            className="lib-page"
            onSubmit={event => {
              event.preventDefault()
              const value = Number(new FormData(event.currentTarget).get('page'))
              if (Number.isInteger(value) && value >= 1 && value <= max) setOffset(value)
            }}
          >
            <input
              type="number"
              name="page"
              data-mm-sensitive="true"
              data-testid="library-input-page"
              defaultValue={first}
              min={1}
              max={max}
              aria-label={pageLabel}
              title={pageLabel}
              required
            />
            <span>
              {!pdf && first < last ? '–' + last : ''} / {max} {pdf ? tr('页', 'pages') : tr('行', 'lines')}
            </span>
          </form>
          <Control
            icon="forward"
            data-testid="library-btn-next"
            data-mm-label={tr('下一页', 'Next')}
            disabled={last >= max}
            onClick={() => setOffset(last + 1)}
          />
        </footer>
      )}
    </section>
  )
}

function Highlight({ text, query }: { text: string; query: string }) {
  const { start, end } = findPreviewMatch(text, query, 0)
  return start < 0 ? (
    text
  ) : (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  )
}
