import { createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { Article, Attachment } from '../contract'
import { Markdown } from './Markdown'
import { normalizeMarkdown } from './normalize-markdown'

// Output is generated only on demand, with the same public reader renderer
// for PDF, rich copy and WeChat. Never export an editable DOM or a toolbar.
export async function withSnapshot<T>(
  doc: Article,
  images: Attachment[],
  action: (article: HTMLElement) => Promise<T>,
): Promise<T> {
  const host = document.createElement('div')
  host.className = 'wr-snapshot'
  host.inert = true
  host.setAttribute('aria-hidden', 'true')
  document.body.append(host)
  const root = createRoot(host)
  const ref = createRef<HTMLElement>()
  try {
    flushSync(() =>
      root.render(
          <Markdown
            article={ref}
            id={doc.id}
            revision={doc.revision}
            images={Object.fromEntries(images.map((item) => ['attachments/' + item.name, item.data]))}
            text={normalizeMarkdown(doc.text).text}
            onLink={() => {}}
          />
        ,
      ),
    )
    const article = ref.current
    if (!article) throw new Error('未能生成文章排版。')
    const deadline = performance.now() + 15000
    while (article.querySelector('[data-wr-pending],.wr-diagram-loading') && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    await document.fonts.ready
    return await action(article)
  } finally {
    root.unmount()
    host.remove()
  }
}
