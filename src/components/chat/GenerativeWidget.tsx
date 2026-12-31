import { useVoiceState, useWorkspaceVoice, voiceEdit } from '../../multimodal/workspace-voice'
import { useRef, createContext, memo, useContext, useMemo, useState } from 'react'
import DOMPurify from 'dompurify'
import { useI18n } from '../../i18n/i18n'
import { evaluate, type GenerativeUiSegment } from './generative-ui'

type Widget = Extract<GenerativeUiSegment, { type: 'widget' }>
type Chart = Extract<Widget['nodes'][number], { values: unknown }>

export const ChatHtmlFallback = createContext(false)

function HtmlIllustration({ html, title, height }: NonNullable<Widget['fallback']>) {
  const srcDoc = useMemo(() => {
    // Parse in inert template content before any resource-bearing markup is mounted.
    const template = document.createElement('template')
    template.innerHTML = html
    const clean = DOMPurify.sanitize(template.content, {
      USE_PROFILES: { html: true, svg: true },
      FORBID_TAGS: ['a', 'area', 'form', 'input', 'button', 'iframe', 'object', 'embed', 'base',
        'meta', 'link', 'script', 'foreignObject', 'audio', 'video', 'image', 'img', 'use', 'set', 'animate'],
      FORBID_ATTR: ['href', 'xlink:href', 'src', 'srcset', 'action', 'formaction', 'target', 'ping'],
    })
    return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
      <style>body{font:14px/1.5 system-ui;margin:12px;color:CanvasText;background:Canvas;color-scheme:light dark}svg{max-width:100%}@media(prefers-reduced-motion:reduce){*{animation:none!important}}</style>${clean}`
  }, [html])
  return <iframe className="generative-widget aui-illustration" sandbox="" referrerPolicy="no-referrer"
    title={title} height={height} srcDoc={srcDoc} />
}

function Plot({ node, values, format }: { node: Chart; values: number[]; format: (value: number) => string }) {
  const finite = values.filter(Number.isFinite)
  const low = Math.min(0, ...finite), high = Math.max(0, ...finite)
  const span = Math.max(Math.abs(high), Math.abs(low)) || 1
  const position = (n: number) => 100 * ((n / span - low / span) / ((high / span - low / span) || 1))
  const zero = position(0)
  const line = node.type === 'line' && finite.length === values.length
  return <div className="aui-chart">
    <strong>{node.label}</strong>
    {line && <svg aria-hidden="true" viewBox="0 0 400 110">
      <path d={`M8 ${105 - zero} H392`} stroke="currentColor" opacity=".25" />
      <polyline points={values.map((v, i) => `${8 + 384 * i / Math.max(1, values.length - 1)},${105 - position(v)}`).join(' ')}
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      {values.map((v, i) => <circle key={i} cx={8 + 384 * i / Math.max(1, values.length - 1)} cy={105 - position(v)} r="3" fill="currentColor" />)}
    </svg>}
    <div className={line ? 'aui-legend' : 'aui-bars'}>
      {node.labels.map((label, i) => {
        const end = Number.isFinite(values[i]) ? position(values[i]) : zero
        return <div key={i}>
          <span>{label}</span>
          {!line && <div className="aui-track"><div style={{ marginLeft: Math.min(zero, end) + '%', width: Math.abs(end - zero) + '%' }} /></div>}
          <b>{format(values[i])}{node.unit}</b>
        </div>
      })}
    </div>
  </div>
}

/** State belongs to this message block, independent of streaming snapshots. */
export const GenerativeWidget = memo(function GenerativeWidget({ widget }: { widget: Widget }) {
  const { locale, t } = useI18n()
  const [edits, setEdits] = useState<Map<string, string>>(() => new Map())
  const allowHtml = useContext(ChatHtmlFallback)
  const { nodes, fallback } = widget
  const card = useRef<HTMLElement>(null)
  const values = useVoiceState(edits)
  const reset = () => setEdits(new Map())
  useWorkspaceVoice(edits.size > 0 && [widget.source, [...edits]], {
    resetWidget: () => {
      const node = card.current
      if (node?.closest('#chat-transcript')) return voiceEdit(widget.source, reset,
        () => !values.current.size, node.getAttribute('aria-label') ?? undefined)
    },
  }, card)
  if (fallback && allowHtml) return <HtmlIllustration {...fallback} />
  const error = fallback ? 'invalid' : widget.error
  if (error) return <details className="generative-widget aui-source">
    <summary data-mm-label={t('chat.generativeUiShowCode')}>{t(error === 'legacy' ? 'chat.uiLegacy' : 'chat.uiInvalid')}</summary>
    <pre className="generative-widget__code">{widget.source}</pre>
  </details>
  if (!nodes.length) return <div className="generative-widget-pending" role="status"><span />{t('chat.generativeUiPreparing')}</div>
  const state = new Map<string, number>()
  for (const node of nodes) {
    if (!('id' in node)) continue
    const raw = edits.get(node.id)
    const value = raw === undefined ? node.value : Number(raw)
    state.set(node.id, raw === '' || ('min' in node && (value < node.min || value > node.max)) ? NaN : value)
  }
  const update = (id: string, value: string) => setEdits(old => new Map(old).set(id, value))
  const format = (n: number, digits = 2) => Number.isFinite(n) ? n.toLocaleString(locale, { maximumFractionDigits: digits }) : '—'
  const title = nodes.find(n => n.type === 'title')
  return <section ref={card} className="generative-widget aui" aria-label={title && 'text' in title ? title.text : t('chat.generativeUiAria')}>
    {nodes.map((node, i) => {
      const key = 'id' in node ? node.id : i
      switch (node.type) {
        case 'title': return <strong className="aui-title" key={key}>{node.text}</strong>
        case 'text': return <div key={key}>{node.text}</div>
        case 'slider':
        case 'number': return <label key={key} className="aui-control">
          <span>{node.label}</span>
          {node.type === 'slider' && <b>{format(state.get(node.id)!, 6)}</b>}
          <input type={node.type === 'slider' ? 'range' : 'number'} aria-label={node.label} data-mm-label={node.label}
            min={node.min} max={node.max} step={node.step} value={edits.get(node.id) ?? node.value}
            onChange={e => update(node.id, e.currentTarget.value)} />
        </label>
        case 'select': return <label key={key} className="aui-control"><span>{node.label}</span>
          <select value={state.get(node.id)} aria-label={node.label} data-mm-label={node.label} onChange={e => update(node.id, e.currentTarget.value)}>
            {node.options.map((name, j) => <option key={j} value={j}>{name}</option>)}
          </select></label>
        case 'toggle': return <label key={key} className="aui-control"><span>{node.label}</span>
          <input type="checkbox" data-mm-label={node.label} checked={Boolean(state.get(node.id))}
            onChange={e => update(node.id, e.currentTarget.checked ? '1' : '0')} /></label>
        case 'metric': return <div key={key} className="aui-metric">
          <span>{node.label}</span><output>{format(evaluate(node.value, state), node.digits)}<small>{node.unit}</small></output>
        </div>
        case 'bars':
        case 'line': return <Plot key={key} node={node} values={node.values.map(v => evaluate(v, state))} format={v => format(v)} />
        case 'table': return <div key={key} className="aui-table" tabIndex={0}><table>
          <thead><tr>{node.columns.map((c, j) => <th scope="col" key={j}>{c}</th>)}</tr></thead>
          <tbody>{node.rows.map((row, j) => <tr key={j}>{row.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody>
        </table></div>
      }
    })}
    {state.size > 0 && <button type="button" className="btn btn-toolbar" data-mm-label={t('chat.uiReset')}
      onClick={reset}>{t('chat.uiReset')}</button>}
  </section>
})
