// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
import type { Attributes } from '../../ui/client/types'
import { ArrowUpRight, Scale, AudioLines, NotebookPen, Eye, FlaskConical, Quote } from 'lucide-react'
import { route, labels, crossLabels } from '../../shared/catalog.js'
const block = (x:Attributes, re:RegExp):string => x.blocks?.find((b:Attributes)=>re.test(b.title))?.body || ''
export const dilemma = (x:Attributes) => block(x,/^两难之间$/).split(/\n+/).filter(Boolean)
const position = (x:Attributes,side:string) => x.blocks?.find((b:Attributes)=>b.meta?.split(' · ').at(-1)===side)
const experiment = (x:Attributes) => block(x,/^(最小试验|如何试|试一试|如何验证)$/)


export const spotKinds = ['need', 'trend', 'voice', 'future', 'opportunity', 'interview', 'quote']
export function Dilemma({ x, full = false }: { x: Attributes; full?: boolean }) {
  const [one, two, ask, body, ...options] = dilemma(x)
  if (!one || !two) return null
  return (
    <div className="tension">
      <div className="meta">
        <Scale size={16} />
        两难之间
      </div>
      <div className="poles">
        <strong>{one}</strong>
        <span aria-hidden="true">
          <i />
          <i />
        </span>
        <strong>{two}</strong>
      </div>
      {ask && <h3>{ask}</h3>}
      {body && <p>{body}</p>}
      {full && options.length > 0 && (
        <div className="option">
          <strong>可以怎么试</strong>
          {options.map((s, i) => (
            <p key={i}>{s}</p>
          ))}
        </div>
      )}
    </div>
  )
}
export function Voices({ x }: { x: Attributes }) {
  const sides = ['支持', '反对'].flatMap((k) => {
    const block = position(x, k)
    return block ? [[k, block] as const] : []
  })
  if (!sides.length) return null
  return (
    <div className="voices">
      {sides.map(([side, b]) => (
        <div key={side} className={side === '支持' ? 'yes' : 'no'}>
          <div>
            <b>{side}</b>
            <strong>{b.title}</strong>
          </div>
          <p>{b.body || b.quote}</p>
        </div>
      ))}
    </div>
  )
}
export function FocusMaterial({ x }: { x: Attributes }) {
  if (x.kind === 'need' && dilemma(x).length >= 2) return <Dilemma x={x} />
  if (x.kind === 'voice') return <Voices x={x} />
  if (x.kind === 'trend') {
    const moments = x.blocks.filter((v: Attributes) => /^\d{4}/.test(v.meta)).slice(-2)
    if (moments.length)
      return (
        <div className="history">
          <div className="meta">
            <Eye size={16} />
            变化从哪里来
          </div>
          {moments.map((v: Attributes, i: number) => (
            <div className="moment" key={i}>
              <strong>
                {v.meta}　{v.title}
              </strong>
              <p>{v.body}</p>
            </div>
          ))}
        </div>
      )
  }
  const quote = x.blocks.find((v: Attributes) => v.quote)
  const [title, Icon, body, extra] = (
    {
      trend: ['接着观察', Eye, block(x, /观察/), x.ask],
      future: ['如何验证', FlaskConical, experiment(x)],
      opportunity: [
        x.blocks[0]?.title?.startsWith('建议') ? x.blocks[0].title : '最小试验',
        FlaskConical,
        experiment(x),
        block(x, /^停止条件|^何时停/),
      ],
      interview: [quote?.title || '访谈线索', AudioLines, quote?.quote || x.blocks[0]?.body, quote?.meta],
      quote: ['回到出处', Quote, block(x, /原文定位/) || x.lead, block(x, /核对|边界/)],
    } as Record<string, [string, typeof Eye, string, string?]>
  )[x.kind] || ['相关线索', NotebookPen, x.ask]
  if (!body && !extra) return null
  return (
    <div className="focusFact">
      <div className="meta">
        <Icon size={16} />
        {title}
      </div>
      {body && <p>{body}</p>}
      {extra && (
        <small>
          {x.kind === 'opportunity' ? '何时停 · ' : ''}
          {extra}
        </small>
      )}
    </div>
  )
}

export function Along({ items, limit = 3 }: { items: Attributes[]; limit?: number }) {
  if (!items?.length) return null
  return (
    <section className="along" aria-label="延伸阅读">
      {items.slice(0, limit).map((x) => (
        <a
          data-mm-label={[x.editorial || x.reason, x.title].filter(Boolean).join(' · ')}
          key={x.id}
          href={route(x.id)}
          title={[x.editorial || x.reason, x.title].filter(Boolean).join(' · ')}
        >
          <b>{crossLabels[x.kind] || labels[x.kind]}</b>
          <span>{x.title}</span>
          <ArrowUpRight size={14} />
        </a>
      ))}
    </section>
  )
}
