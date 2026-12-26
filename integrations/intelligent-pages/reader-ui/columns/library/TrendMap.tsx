// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
import type { Attributes } from '../../ui/client/types'
import type { Atlas as TrendAtlas, FilterParams as Params } from './models'
import { readQuery } from '../../ui/runtime/client-query'
import { ArrowUpRight, ArrowRight, Search, Telescope } from 'lucide-react'
import { Filters } from './Parts'
import { cut, href, route } from '../../shared/catalog.js'
import { Empty } from './Parts'



const base = '/library/trend'
const connect = (trail: string, kind = '') => href(base, { view: 'connections', trail, kind })
const areas = { tech: '技术与交互', application: '应用场景', social: '社会与制度', period: '宏观时期' }

function Reason({ link: l, full = false }: { link: Attributes; full?: boolean }) {
  return (
    <div className="connectionWhy">
      {full && (
        <div className="pairLinks">
          <a data-mm-label={l.a.title} href={route(l.a.id)}>
            {l.a.title} ↗
          </a>
          <span>与</span>
          <a data-mm-label={l.b.title} href={route(l.b.id)}>
            {l.b.title} ↗
          </a>
        </div>
      )}
      {!full && (
        <h3>
          <small>{l.kind}</small>
          {l.title}
        </h3>
      )}
      <p>{l.why}</p>
      <p className="verify">
        <Telescope size={16} /> 如何判断　{l.test}
      </p>
    </div>
  )
}

function LinkedTopics({ steps }: { steps: Attributes[] }) {
  const items = readQuery<Attributes[]>('columnLibrary.pitchesFor', [steps.map(({ card }) => card.id)])
  if (!items.length) return null
  return (
    <section className="routeTopics">
      <h3>沿这条线选题</h3>
      {items.map((v) => (
        <a data-mm-label={v.title} key={v.id} href={route(v.id)}>
          <span>{v.editorial || v.reason}</span>
          {v.title} <ArrowUpRight size={14} />
        </a>
      ))}
    </section>
  )
}
function Connections({ atlas, params }: { atlas: TrendAtlas; params: Params }) {
  const { trails, links } = atlas
  const current = trails.find((t) => t.id === params.trail) || trails[0]
  const kinds = [...new Set(links.map((l) => l.kind))]
  const selected = typeof params.kind === 'string' && kinds.includes(params.kind) ? params.kind : ''
  const filtered = links.filter((l) => !selected || l.kind === selected)
  return (
    <>
      <div className="shelfTitle">
        <div>
          <h1>趋势关系</h1>
          <span>
            {trails.length} 条阅读路线　·　{links.length} 组关系
          </span>
        </div>
        <a data-mm-label="逐组查看" className="textLink" href="#pairs">
          逐组查看 ↓
        </a>
      </div>
      <div className="wayfinder">
        <aside>
          <nav aria-label="阅读路线">
            {trails.map((t, i) => (
              <a
                data-mm-label={t.title}
                key={t.id}
                href={connect(t.id, selected)}
                aria-current={current === t ? 'page' : undefined}
              >
                <b>{String(i + 1).padStart(2, '0')}</b>
                {t.title}
                <ArrowRight size={15} />
              </a>
            ))}
          </nav>
        </aside>
        <article>
          <div className="eyebrow">
            观澜 <span>/</span> {current.steps.length} 条变化连起来看
          </div>
          <h2>{current.title}</h2>
          <p>{current.why}</p>
          <div className="stepFlow">
            {current.steps.map(({ card: v, after }, i) => (
              <section key={v.id}>
                <div className="turn">
                  <b>{i + 1}</b>
                  <div className="meta">
                    {v.name}　·　{v.status}　·　{v.stage}
                  </div>
                  <h3>
                    <a data-mm-label={v.title} href={route(v.id)}>
                      {v.title} <ArrowUpRight size={17} />
                    </a>
                  </h3>
                </div>
                {after && <Reason link={after} />}
              </section>
            ))}
          </div>
          <LinkedTopics steps={current.steps} />
        </article>
      </div>
      <div className="shelfTitle" id="pairs">
        <div>
          <h2>逐组看关系</h2>
          <span>{filtered.length} 组</span>
        </div>
      </div>
      <nav className="pills" aria-label="关系类型">
        {['', ...kinds].map((k) => (
          <a
            data-mm-label={k || '全部'}
            key={k}
            href={connect(current.id, k) + '#pairs'}
            aria-current={k === selected ? 'page' : undefined}
          >
            {k || '全部'}
          </a>
        ))}
      </nav>
      <div className="pairList">
        {filtered.map((l) => (
          <details key={l.a.id + '/' + l.b.id}>
            <summary data-mm-label={l.title}>
              <small>{l.kind}</small>
              {l.title}
            </summary>
            <Reason link={l} full />
          </details>
        ))}
      </div>
    </>
  )
}

export function Perspective({
  atlas,
  lens,
  tag,
  url,
  fields = false,
}: {
  atlas: TrendAtlas
  lens: string
  tag: string
  url: (delta: Attributes) => string
  fields?: boolean
}) {
  return (
    <nav className="pills lenses" aria-label="观察角度">
      {['', ...Object.keys(atlas.lenses)].map((k) => (
        <a
          data-mm-label={atlas.lenses[k] || '所有角度'}
          key={k}
          href={url({ lens: k, group: '' })}
          aria-current={k === lens ? 'page' : undefined}
        >
          {atlas.lenses[k] || '所有角度'}
        </a>
      ))}
      {fields && (
        <a data-mm-label="同时查本期变化" href={href(base, { lens, tag })}>
          同时查本期变化 ↗
        </a>
      )}
    </nav>
  )
}
function Fields({ atlas, params }: { atlas: TrendAtlas; params: Params }) {
  const lens = Object.hasOwn(atlas.lenses,params.lens) ? params.lens : ''
  const tag = Object.hasOwn(atlas.tags,params.tag) ? params.tag : ''
  const q = cut(params.q),
    terms = q.toLowerCase().split(/\s+/)
  const section = typeof params.area === 'string' && Object.hasOwn(areas, params.area) ? params.area : ''
  const url = (delta: Attributes) => href(base, { view: 'fields', q, tag, lens, area: section, ...delta })
  const rows = atlas.fields.filter(
    (v) =>
      (!section || section === v.field) &&
      (!lens || v.lens.includes(lens)) && (!tag || v.tags.includes(tag)) &&
      terms.every((w) =>
        [v.name, v.scope, v.title, v.question, ...Object.values(v.angles)].join(' ').toLowerCase().includes(w),
      ),
  )
  return (
    <>
      <div className="shelfTitle">
        <div>
          <h1>领域地图</h1>
          <span>{rows.length} 个领域　·　按变化寻找问题</span>
        </div>
      </div>
      <Perspective {...{ atlas, lens, tag, url }} fields />
      <Filters base={base}>
        <div className="query">
          <Search size={17} />
          <input
            data-mm-label="查领域"
            aria-label="查领域"
            defaultValue={q}
            name="q"
            maxLength={100}
            type="search"
            placeholder="查领域、技术或问题"
          />
          <button data-mm-label="查找">查找</button>
        </div>
        <input type="hidden" value="fields" name="view" />
        {lens && <input type="hidden" name="lens" value={lens} />}
        <select data-mm-label="领域分类" name="area" aria-label="领域分类" defaultValue={section}>
          <option value="">全部领域分类</option>
          {Object.entries(areas).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <select data-mm-label="关注主题" name="tag" aria-label="关注主题" defaultValue={tag}>
          <option value="">全部关注主题</option>
          {Object.entries(atlas.tags).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <button data-mm-label="筛选" className="solid">
          筛选
        </button>
        {(section || q || lens || tag) && (
          <a data-mm-label="重置" href={base + '?view=fields'}>
            重置
          </a>
        )}
      </Filters>
      {!rows.length && <Empty kind="trend" reset={base + '?view=fields'} q={q} />}
      {Object.entries(areas).map(([key, label]) => {
        const group = rows.filter((v) => v.field === key)
        return (
          group.length > 0 && (
            <section className="fieldZone" key={key}>
              <h2>
                {label} <sup>{group.length}</sup>
              </h2>
              <div>
                {group.map((v) => (
                  <article key={v.id}>
                    <div className="kicker">
                      <b>{v.name}</b>
                      {v.stage} · {v.status}
                    </div>
                    <h3>
                      <a data-mm-label={v.title} href={route(v.id)}>
                        {v.title} <ArrowUpRight size={15} />
                      </a>
                    </h3>
                    <p>{v.angles[lens] || v.question}</p>
                    {v.anchors?.length > 0 && (
                      <details>
                        <summary data-mm-label={'回看' + v.anchors.length + '个节点'}>
                          回看 {v.anchors.length} 个节点
                        </summary>
                        {v.anchors.map((a: Attributes, i: number) => (
                          <div key={i}>
                            <b>{a.year}</b>
                            {a.title}
                          </div>
                        ))}
                        <a data-mm-label="读原话与来源" href={route(v.id)}>
                          读原话与来源 →
                        </a>
                      </details>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )
        )
      })}
    </>
  )
}

export function Atlas({ atlas, params }: { atlas: TrendAtlas; params: Params }) {
  if (params.view === 'fields') return <Fields atlas={atlas} params={params} />
  if (!atlas.trails.length) return <p className="notice">当前版本暂无阅读路线。</p>
  return <Connections atlas={atlas} params={params} />
}

export function ReadAcross({ atlas, id }: { atlas: TrendAtlas; id: string }) {
  const current = atlas.changes.get(id)
  if (!current) return null
  const trails = atlas.trails.filter((t) => t.steps.some((s) => s.card === current))
  const pairs = atlas.links.filter((l) => l.a === current || l.b === current)
  return (
    <section className="directions" id="perspectives">
      <h2>换个角度追问</h2>
      {Object.entries(current.angles).map(([k, q]) => (
        <div key={k}>
          <a data-mm-label={atlas.lenses[k]} href={href(base, { lens: k })}>
            {atlas.lenses[k]} ↗
          </a>
          <span>{q}</span>
        </div>
      ))}
      {trails.map((v) => (
        <a data-mm-label={v.title} className="textLink" key={v.id} href={connect(v.id)}>
          连起来看 · {v.title} →
        </a>
      ))}
      {current.field && (
        <a
          data-mm-label="同类领域与时间线"
          className="textLink"
          href={href(base, { view: 'fields', area: current.field })}
        >
          同类领域与时间线 →
        </a>
      )}
      {pairs.length > 0 && (
        <div className="pairList">
          {pairs.map((l) => (
            <details key={l.a.id + '/' + l.b.id}>
              <summary data-mm-label={l.title}>
                <small>{l.kind}</small>
                {l.title}
              </summary>
              <Reason link={l} full />
            </details>
          ))}
        </div>
      )}
    </section>
  )
}
