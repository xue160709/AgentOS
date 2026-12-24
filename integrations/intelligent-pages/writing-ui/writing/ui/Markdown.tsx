import {
  Children,
  Component,
  isValidElement,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import ReactMarkdown, { defaultUrlTransform, type Components, type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkFrontmatter from 'remark-frontmatter'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import rehypeHighlight from 'rehype-highlight'
import rehypeSlug from 'rehype-slug'
import { ImageOff } from 'lucide-react'
import { RichCodeBlock } from './Diagram'
import { parseRecordLink } from '../../agentos/reader-link'
import { desktop } from './client'
import { articleHtml } from './blocks/html'
import { annotateText } from './highlight'
import 'katex/dist/katex.min.css'
import './article.css'

const remarkPlugins: Options['remarkPlugins'] = [
  remarkFrontmatter,
  articleHtml,
  remarkGfm,
  [remarkMath, { singleDollarTextMath: false }],
]
const rehypePlugins: Options['rehypePlugins'] = [
  [rehypeSlug, { prefix: 'writing-' }],
  annotateText,
  [rehypeKatex, { trust: false }],
  [rehypeHighlight, { plainText: ['mermaid'], detect: false }],
]
const embedded = /^data:image\/(?:png|gif|jpeg|webp|avif);base64,/i
const external = /^https?:\/\//i
function urlTransform(url: string, key: string) {
  if (key === 'src' && embedded.test(url)) return url
  if (key === 'href' && parseRecordLink(url)) return url
  return defaultUrlTransform(url)
}

function Image({ id, src, alt, title }: { id: string; src: string; alt: string; title?: string }) {
  const [local, setLocal] = useState<string>()
  const [failed, setFailed] = useState(false)
  const request = useRef<Promise<string> | undefined>(undefined)
  const remote = external.test(src) || embedded.test(src)
  useEffect(() => {
    if (remote || !src) return
    let disposed = false
    // StrictMode replays effects. The image is keyed by its article, revision
    // and URL, so both subscriptions can share one native read.
    request.current ??= desktop().image(id, src)
    void request.current.then(
      (data) => {
        if (!disposed) setLocal(data)
      },
      () => {
        if (!disposed) setFailed(true)
      },
    )
    return () => {
      disposed = true
    }
  }, [id, remote, src])
  if (failed || !src || external.test(src))
    return (
      <span className="wr-image-error" title={src}>
        <ImageOff size={15} aria-hidden />
        {alt || '图片无法读取'}
      </span>
    )
  return (
    <img
      src={remote ? src : local}
      alt={alt}
      title={title}
      referrerPolicy="no-referrer"
      data-wr-pending={!remote && !local ? 'true' : undefined}
      onError={() => setFailed(true)}
    />
  )
}

type MarkdownProps = {
  id: string
  revision: string
  text: string
  article: RefObject<HTMLElement | null>
  images: Record<string, string>
  onLink: (url: string) => void
}

// An unsupported construct in a local document should not unmount the
// workspace or the editor. A source change retries the preview.
class PreviewGuard extends Component<{ text: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidUpdate(prev: Readonly<{ text: string }>) {
    if (this.state.failed && prev.text !== this.props.text) this.setState({ failed: false })
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="wr-render-error" role="alert">
        <p>这篇文章暂时无法排版，已显示 Markdown 原文。可以继续编辑。</p>
        <pre>{this.props.text}</pre>
      </div>
    )
  }
}

export const Markdown = memo(function Markdown({ id, revision, text, article, images, onLink }: MarkdownProps) {
  const components: Components = useMemo(
    () => ({
      img({ src, alt, title }) {
        const raw = typeof src === 'string' ? src : ''
        return <Image key={id + revision + raw} id={id} src={images[raw] || raw} alt={alt ?? ''} title={title} />
      },
      a({ href, title, children }) {
        if (!href) return <span>{children}</span>
        return (
          <a
            href={href}
            title={title || href}
            data-mm-label={title || String(children)}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              onLink(href)
            }}
            onAuxClick={(event) => { event.preventDefault(); event.stopPropagation() }}
          >
            {children}
          </a>
        )
      },
      pre({ children }) {
        const code = Children.toArray(children)[0]
        if (
          isValidElement<{ className?: string; children?: string }>(code) &&
          code.props.className?.split(' ').includes('language-mermaid')
        ) {
          return <RichCodeBlock code={String(code.props.children).trimEnd()} language="mermaid" />
        }
        return <pre>{children}</pre>
      },
      table({ children }) {
        return (
          <div className="wr-table">
            <table>{children}</table>
          </div>
        )
      },
    }),
    [id, revision, images, onLink],
  )
  return (
    <article className="wr-article" ref={article}>
      <PreviewGuard text={text}>
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          urlTransform={urlTransform}
          skipHtml
          components={components}
        >
          {text}
        </ReactMarkdown>
      </PreviewGuard>
    </article>
  )
})

export function jump(article: HTMLElement | null, hash: string) {
  if (!article || !hash) return
  let id = hash.replace(/^#/, '')
  try {
    id = decodeURIComponent(id)
  } catch {
    return
  }
  const target =
    article.querySelector<HTMLElement>('#' + CSS.escape('writing-' + id)) ??
    article.querySelector<HTMLElement>('#' + CSS.escape(id))
  target?.scrollIntoView({ block: 'start' })
}

export function Outline({
  article,
  text,
  close,
}: {
  article: RefObject<HTMLElement | null>
  text: string
  close: () => void
}) {
  const [headings, setHeadings] = useState<HTMLElement[]>([])
  const [current, setCurrent] = useState('')
  const container = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = article.current
    const root = element?.closest('.wr-scroll')
    if (!element || !root) return
    const items = [...element.querySelectorAll<HTMLElement>('h1[id],h2[id],h3[id]')]
    setHeadings(items)
    let frame = 0
    function update() {
      const edge = root!.getBoundingClientRect().top + 48
      let active = items[0]
      if (root!.scrollTop > 0 && root!.scrollTop + root!.clientHeight >= root!.scrollHeight - 1) {
        active = items[items.length - 1]
      } else {
        for (const item of items) {
          if (item.getBoundingClientRect().top > edge) break
          active = item
        }
      }
      setCurrent(active?.id ?? '')
      frame = 0
    }
    const scroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    root.addEventListener('scroll', scroll, { passive: true })
    return () => {
      root.removeEventListener('scroll', scroll)
      cancelAnimationFrame(frame)
    }
  }, [text, article])
  useEffect(() => {
    const nav = container.current
    const selected = nav?.querySelector<HTMLElement>('[aria-current]')
    if (!nav || !selected) return
    const rect = selected.getBoundingClientRect()
    const bounds = nav.getBoundingClientRect()
    if (rect.top < bounds.top) nav.scrollTop -= bounds.top - rect.top
    else if (rect.bottom > bounds.bottom) nav.scrollTop += rect.bottom - bounds.bottom
  }, [current])
  return (
    <nav className="wr-outline" ref={container} aria-label="文章目录">
      <div className="wr-section">文章目录</div>
      {!headings.length && <div className="wr-muted">本文没有小节标题</div>}
      {headings.map((heading) => (
        <button
          key={heading.id}
          type="button"
          data-mm-label={heading.innerText}
          title={heading.innerText}
          aria-current={current === heading.id ? 'location' : undefined}
          data-level={heading.tagName}
          onClick={() => {
            heading.scrollIntoView({ block: 'start' })
            close()
          }}
        >
          {heading.innerText}
        </button>
      ))}
    </nav>
  )
}
