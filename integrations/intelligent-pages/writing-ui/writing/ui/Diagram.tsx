import { useEffect, useId, useState } from 'react'
import DOMPurify from 'dompurify'
import { copyText } from './client'
import { message } from '../contract'

type Graphic = { src: string; width: number; label: string }

// Mermaid needs a live DOM to measure labels. Keep that transient DOM separate, never run
// diagram-provided actions, and only expose the rasterized result to the host document.
async function render(id: string, code: string): Promise<Graphic> {
  if (code.length > 50000 || /(?:%%\s*\{|^\s*config\s*:|@import\b|url\s*\(\s*(?!#)|<\s*(?:image|img|iframe)\b)/im.test(code))
    throw Error('请移除图表内的配置或外部资源。')
  const { default: engine } = await import('mermaid')
  engine.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, maxTextSize: 50000,
    htmlLabels: false, flowchart: { htmlLabels: false },
    theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'neutral' })
  const host = document.createElement('div')
  host.inert = true
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;top:0;left:-10000px;width:740px;pointer-events:none;contain:layout style paint'
  const pane = document.createElement('div')
  // The renderer resolves its own transient labels via document.getElementById.
  host.append(pane)
  document.body.append(host)
  let svg: string
  try {
    svg = (await engine.render(id, code, pane)).svg
  } finally { host.remove() }
  const safe = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['a', 'foreignObject', 'script', 'image', 'use', 'animate', 'set'],
    FORBID_ATTR: ['href', 'xlink:href'],
  })
  const root = new DOMParser().parseFromString(safe, 'image/svg+xml').documentElement
  if (root.localName !== 'svg') throw Error('图表格式无效。')
  const [, , w, h] = (root.getAttribute('viewBox') || '').trim().split(/\s+|,/).map(Number)
  if (![w, h].every(n => Number.isFinite(n) && n > 0)) throw Error('图表尺寸无效。')
  const scale = Math.min(2, 4096 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(w * scale))
  canvas.height = Math.max(1, Math.ceil(h * scale))
  root.setAttribute('width', String(canvas.width))
  root.setAttribute('height', String(canvas.height))
  root.removeAttribute('style')
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root))
  await image.decode()
  const context = canvas.getContext('2d')
  if (!context) throw Error('图表输出失败。')
  context.drawImage(image, 0, 0)
  const label = [...root.querySelectorAll('text')].map(node => node.textContent?.trim()).filter(Boolean).join(' · ')
  return { src: canvas.toDataURL('image/png'), width: Math.ceil(w), label: label || '流程图' }
}
export function RichCodeBlock({ code }: { language: 'mermaid'; code: string }) {
  const id = useId().replace(/[^a-z0-9]/gi, '')
  const [graphic, setGraphic] = useState<Graphic>()
  const [failed, setFailed] = useState('')
  const [copied, setCopied] = useState('')
  useEffect(() => {
    let live = true
    setGraphic(undefined)
    setFailed('')
    void render('writing-diagram-' + id, code).then(result => {
      if (live) setGraphic(result)
    }, error => { if (live) setFailed(message(error).slice(0,200)) })
    return () => { live = false }
  }, [id, code])
  return <figure className="wr-diagram">
    {failed ? <div className="wr-diagram-error" title={failed}><span>图表未能渲染，请检查源码。</span><pre>{code}</pre></div>
      : graphic ? <img src={graphic.src} width={graphic.width} alt={graphic.label} />
        : <div className="wr-diagram-loading">正在绘制图表…</div>}
    <figcaption>
      <button type="button" data-mm-label="复制图表源码" onClick={() => {
        void copyText(code).then(() => setCopied('已复制'), e => setCopied(message(e)))
      }}>{copied || '复制图表源码'}</button>
    </figcaption>
  </figure>
}
