import { ConceptResearch } from '../../hci/ConceptResearch'
import type { Concept } from '../types'
import {
  Block,
  conceptUrl,
  Fold,
  Empty,
  External,
  labelOf,
  ontologyUrl,
  usePage,
  Warnings,
  worldUrl,
} from '../../world/ui/shared'
import { Papers } from '../../world/ui/Papers'
import { clean, groupName, kindName } from './labels'
import { hardwareUrl } from './Graph'
import { Statements } from './Knowledge'

const status = {
  active: '使用中',
  supported: '有依据',
  proposed: '提案',
  local_provisional: '暂定',
  adopted: '已采纳',
  merged: '已合并',
  retired: '已停用',
}
function Value({ value: v }: { value: unknown }) {
  if (v == null) return null
  if (Array.isArray(v))
    return (
      <div className="ks-stack">
        {v.map((a, i) => (
          <Value key={i} value={a} />
        ))}
      </div>
    )
  if (typeof v === 'object')
    return (
      <dl className="ont-fields">
        {Object.entries(v).map(([k, x]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>
              <Value value={x} />
            </dd>
          </div>
        ))}
      </dl>
    )
  if (typeof v === 'boolean') return v ? '是' : '否'
  if (typeof v === 'string' && /^https?:\/\//i.test(v)) return <External url={v}>{v}</External>
  return <span className="ont-text">{clean(String(v))}</span>
}

export function ConceptPage() {
  const { get, link } = usePage()
  const back = get('from')
    ? link({
        ns: get('from') === 'all' ? null : get('from'),
        id: null,
        from: null,
        back: null,
        // The infinite list restores its own loaded batches. Its original
        // URL is the key the host uses to restore the exact scroll offset.
        p: null,
        month: null,
        current: null,
      })
    : ontologyUrl()
  return (
    <div className="ks-stack">
      <a data-mm-label="本体目录" className="ks-link" href={back}>
        ← 本体目录
      </a>
      <Block<Concept | null> method="columnOntology.concept" args={[get('ns'), get('id')]}>
        {(n) => {
          if (!n) return <Empty reset={ontologyUrl()}>这个编号未收录于当前本体。</Empty>
          return (
            <>
              <Warnings items={n.warnings} />
              <div className="ks-section ont-heading">
                <div className="ks-line">
                  <a
                    data-mm-label={groupName(n.namespace) + '本体'}
                    className="ks-link"
                    href={ontologyUrl({ ns: n.namespace })}
                  >
                    {groupName(n.namespace)}本体
                  </a>
                  <span className="ks-meta">/</span>
                  <a
                    data-mm-label={kindName(n.kind)}
                    className="ks-link"
                    href={ontologyUrl({ ns: n.namespace, kind: n.kind })}
                  >
                    {kindName(n.kind)}
                  </a>
                  {n.status && <span className="ks-pill">{labelOf(status, n.status)}</span>}
                </div>
                <h1>
                  {n.name} <span>{n.en}</span>
                </h1>
                <code>{n.id}</code>
                {n.aliases.length > 0 && <div className="ks-meta">别名　{n.aliases.join(' · ')}</div>}
                {n.definition && <p className="ont-text">{clean(n.definition)}</p>}
                <Fold title="属性与出处">
                  <dl className="ont-fields">
                    {n.attributes.map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>
                          <Value value={v} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <code>{n.source}</code>
                  {!!n.historical.length && (
                    <span className="ks-caption">兼容历史标注　{n.historical.join('、')}</span>
                  )}
                </Fold>
              </div>
              <ConceptResearch namespace={n.namespace} id={n.id} />
              <div className="ont-concept">
                <section className="ks-stack">
                  <Statements namespace={n.namespace} id={n.id} />
                </section>
                <aside className="ks-stack">
                  <Related n={n} />
                  <section className="ks-stack">
                    <h2>世界状态</h2>
                    {n.domains.map((d) => (
                      <a
                        data-mm-label={d.label}
                        key={d.id}
                        className="ks-link"
                        href={worldUrl({ domain: d.id })}
                      >
                        领域 · {d.label} →
                      </a>
                    ))}
                    {n.events.length > 0 && (
                      <Fold remember="concept:events" title={'直接关联事件 · ' + n.events.length} open={n.events.length <= 5}>
                        {n.events.map((e) => (
                          <a
                            data-mm-label={e.name}
                            key={e.id}
                            href={worldUrl({ event: e.id, domain: e.domain })}
                            className="ks-link"
                          >
                            {e.day}　{e.participant ? '参与组织 · ' : ''}
                            {e.name} →
                          </a>
                        ))}
                      </Fold>
                    )}
                    {n.series.length > 0 && (
                      <Fold remember="concept:series" title={'关联指标 · ' + n.series.length} open={n.series.length <= 5}>
                        {n.series.map((s) => (
                          <a
                            data-mm-label={s.name + ' ' + s.label}
                            key={s.id}
                            href={worldUrl({ tab: 'trends', domain: s.domain, series: s.id })}
                            className="ks-link"
                          >
                            {s.name} · {s.test || s.label} →
                          </a>
                        ))}
                      </Fold>
                    )}
                    {!!n.definitions.length && (
                      <Fold remember="concept:definitions" title={'指标定义 · ' + n.definitions.length} open={n.definitions.length <= 3}>
                        {n.definitions.map((o) => (
                          <a
                            data-mm-label={o.name}
                            key={o.id}
                            href={worldUrl({ tab: 'trends', indicator: o.id })}
                            className="ks-link"
                          >
                            {o.name} →
                          </a>
                        ))}
                      </Fold>
                    )}
                    {!n.domains.length && !n.events.length && !n.series.length && !n.definitions.length && (
                      <span className="ks-meta">暂无明确关联的领域、事件或指标。</span>
                    )}
                  </section>
                  <section className="ks-stack">
                    <h2>研究与机会</h2>
                    {n.gap && (
                      <a
                        data-mm-label="关联论文"
                        className="ks-link"
                        href={worldUrl({ tab: 'research', part: 'papers', cap: n.id })}
                      >
                        {n.gap.items} 条研究条件 · {n.gap.papers} 篇论文 →
                      </a>
                    )}
                    {n.criterion && (
                      <a
                        data-mm-label="核对判据"
                        className="ks-link"
                        href={worldUrl({ tab: 'research', part: 'conditions', criterion: n.id })}
                      >
                        核对判据 · {n.criterion.status} →
                      </a>
                    )}
                    <Fold remember="concept:papers" title="关联论文">
                      <Papers namespace={n.namespace} node={n.id} />
                    </Fold>
                  </section>
                  {!!n.forms?.total && (
                    <section className="ks-stack">
                      <h2>硬件组成 · {n.forms.total}</h2>
                      {n.forms.items.slice(0, 5).map((f) => (
                        <a data-mm-label={f.form} key={f.slug} className="ks-link" href={hardwareUrl(f.slug)}>
                          {f.form} →
                        </a>
                      ))}
                      <a
                        data-mm-label="全部形态"
                        className="ks-link"
                        href={ontologyUrl({ tab: 'graph', mode: 'hardware', node: n.id })}
                      >
                        全部形态 →
                      </a>
                    </section>
                  )}
                </aside>
              </div>
            </>
          )
        }}
      </Block>
    </div>
  )
}

function Related({ n }: { n: Concept }) {
  const parents = n.related.filter((t) =>
    ['上级概念', '下级概念', '当前归属', '历史归属'].includes(t.relation),
  )
  const related = n.related.filter((t) => !parents.includes(t))
  return (
    <section className="ks-stack">
      <h2>关联概念 · {n.related.length}</h2>
      {parents.length > 0 && (
        <div className="ks-chips">
          {parents.map((t, i) => (
            <a data-mm-label={t.relation + ' ' + t.name} key={i} href={conceptUrl(t)} className="ks-chip">
              {t.relation} · {t.name}
            </a>
          ))}
        </div>
      )}
      {!!related.length && (
        <Fold remember="concept:relations" title="关系与依据" open={related.length <= 4}>
          {related.map((t, i) => (
            <div className="ks-stack" key={i}>
              <a data-mm-label={t.name} href={conceptUrl(t)} className="ks-link">
                {groupName(t.namespace)} · {t.name} →
              </a>
              <span className="ks-meta">{t.relation}</span>
              {t.reason && <p className="ks-caption">{t.reason}</p>}
            </div>
          ))}
        </Fold>
      )}
      {!n.related.length && <span className="ks-meta">尚未登记直接关系。</span>}
    </section>
  )
}
