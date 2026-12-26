import { HciReading } from '../../world/ui/Papers'
import { Structure } from './Structure'
import { useState } from 'react'
import type { Device, Forms, Graph } from '../types'
import {
  Block,
  Chips,
  conceptUrl,
  doiUrl,
  Empty,
  External,
  Filter,
  Fold,
  ontologyUrl,
  MoreResults,
  ResultList,
  SearchBox,
  usePage,
  useSectionLinks,
  worldUrl,
} from '../../world/ui/shared'
import { groups, groupName } from './labels'

const networks = Object.entries(groups).filter(([k]) => k !== 'core')
export const hardwareUrl = (slug: string, slot?: string) =>
  ontologyUrl({ tab: 'graph', mode: 'hardware', slug, slot })
function EndpointLink({ node: n }: { node: Graph['edges'][number]['from'] }) {
  if (n.namespace === 'ws')
    return (
      <a data-mm-label={n.name} href={worldUrl({ tab: 'trends', indicator: n.id })} className="ks-link">
        {n.name} →
      </a>
    )
  return n.missing ? (
    <code>{n.id}</code>
  ) : (
    <a data-mm-label={n.name} className="ks-chip" href={conceptUrl(n)}>
      {n.name}
    </a>
  )
}
export function GraphPage() {
  const { get, link, go } = usePage()
  const subLink = useSectionLinks('ont-graph', get('mode'), !get('slug'))
  const ns = get('ns') || 'tech',
    to = get('to'),
    q = get('q'),
    hardware = get('mode') === 'hardware',
    structure = get('mode') === 'structure'
  return (
    <>
      <nav className="ks-tabs" aria-label="关系视图">
        <a
          data-mm-label="概念关系"
          href={subLink('', ontologyUrl({ tab: 'graph' }))}
          aria-current={!hardware && !structure ? 'page' : undefined}
        >
          概念关系
        </a>
        <a
          data-mm-label="本体结构"
          href={subLink('structure', ontologyUrl({ tab: 'graph', mode: 'structure', ns }))}
          aria-current={structure ? 'page' : undefined}
        >
          本体结构
        </a>
        <a
          data-mm-label="硬件组成"
          href={subLink('hardware', ontologyUrl({ tab: 'graph', mode: 'hardware' }))}
          aria-current={hardware ? 'page' : undefined}
        >
          硬件组成
        </a>
      </nav>
      {hardware ? (
        <Hardware />
      ) : structure ? (
        <Structure />
      ) : (
        <>
          <div className="ks-tools">
            <Filter label="起点" value={ns} options={networks} onChange={(v) => go({ ns: v, to: null })} />
            <SearchBox value={q} placeholder="概念、编号或关联依据" onSearch={(q) => go({ q, to: null })} />
          </div>
          <ResultList<Graph>
            method="columnOntology.graph"
            request={(start) => [ns, to, q, start]}
            field="edges"
            size={24}
          >
            {(r) => {
              const pairs = r.pairs.slice().sort((a, b) => b[1] - a[1])
              return (
                <>
                  {!!pairs.length && (
                    <div className="ont-network">
                      <a
                        data-mm-label={groupName(ns)}
                        className="ont-hub ks-tile"
                        aria-current={!to ? 'true' : undefined}
                        href={link({ to: null })}
                      >
                        <strong>{groupName(ns)}</strong>
                        <span className="ks-meta">{pairs.reduce((v, p) => v + p[1], 0)} 条关系</span>
                      </a>
                      <div className="ont-edges">
                        <svg viewBox={'0 0 100 ' + pairs.length * 44} preserveAspectRatio="none" aria-hidden>
                          {pairs.map(([k, n], i) => {
                            const y = pairs.length * 22,
                              ty = i * 44 + 22
                            return (
                              <path
                                fill="none"
                                key={k}
                                className={k === to ? 'selected' : ''}
                                vectorEffect="non-scaling-stroke"
                                strokeWidth={1 + Math.sqrt(n / pairs[0][1]) * 4}
                                d={'M 0 ' + y + ' C 52 ' + y + ' 48 ' + ty + ' 100 ' + ty}
                              />
                            )
                          })}
                        </svg>
                      </div>
                      <div className="ont-targets">
                        {pairs.map(([k, n]) => (
                          <a
                            data-mm-label={k === ns ? '本体内部' : groupName(k)}
                            className="ks-split"
                            key={k}
                            href={link({ to: k === to ? null : k })}
                            aria-current={k === to ? 'true' : undefined}
                          >
                            <span>{k === ns ? '本体内部' : groupName(k)}</span>
                            <strong>{n}</strong>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="ks-split">
                    <h2>
                      {groupName(ns)}
                      {to ? ' 与 ' + groupName(to) : ''} · {r.total} 条关系
                    </h2>
                    <span className="ks-meta">按原始关联方向显示</span>
                  </div>
                  <div className="ks-list">
                    {r.edges.map((e, i) => (
                      <div key={i} className="ks-row">
                        <div className="ks-line">
                          <EndpointLink node={e.from} />
                          <span aria-label="指向">→</span>
                          <EndpointLink node={e.to} />
                        </div>
                        <p>{e.reason}</p>
                        <code>{e.relation}</code>
                      </div>
                    ))}
                  </div>
                  {!r.edges.length && (
                    <Empty reset={ontologyUrl({ tab: 'graph' })}>未收录符合条件的关系。</Empty>
                  )}
                  <MoreResults />
                </>
              )
            }}
          </ResultList>
        </>
      )}
    </>
  )
}

function Hardware() {
  const { get, link, go } = usePage()
  const slug = get('slug'),
    q = get('q'),
    node = get('node')
  if (slug)
    return (
      <>
        <a
          data-mm-label="全部硬件"
          className="ks-link"
          href={link({ slug: null, slot: null, back: null })}
        >
          ← 全部硬件
        </a>
        <Block<Device | null> method="columnOntology.hardware" args={[{ slug }]}>
          {(device) =>
            device ? <Assembly key={device.slug} device={device} /> : <Empty>该形态未收录。</Empty>
          }
        </Block>
      </>
    )
  return (
    <>
      <div className="ks-tools">
        <SearchBox value={q} placeholder="设备、部件或作用" onSearch={(q) => go({ q })} />
        {node && (
          <a data-mm-label="清除部件筛选" className="ks-link" href={link({ node: null })}>
            清除部件筛选
          </a>
        )}
      </div>
      <ResultList<Forms>
        method="columnOntology.hardware"
        request={(start) => [{ q, start, node }]}
        field="items"
        size={36}
      >
        {(r) => (
          <>
            <div className="ks-meta">{r.total} 种形态 · 查看组成、工作过程和设计取舍</div>
            <div className="ks-grid ks-section">
              {r.items.map((f) => (
                <a
                  data-mm-label={f.form}
                  className="ks-tile ks-stack"
                  key={f.slug}
                  href={link({ slug: f.slug })}
                >
                  <div className="ks-meta">
                    {f.category} · {f.count} 个部件
                  </div>
                  <h3>{f.form} →</h3>
                </a>
              ))}
            </div>
            {!r.items.length && (
              <Empty reset={ontologyUrl({ tab: 'graph', mode: 'hardware' })}>未找到匹配的硬件形态。</Empty>
            )}
            <MoreResults />
          </>
        )}
      </ResultList>
    </>
  )
}
function Assembly({ device: d }: { device: Device }) {
  const { get, link, selectSibling } = usePage()
  const [details, setDetails] = useState(false)
  const slot = get('slot'),
    p = slot ? d.parts.find((part) => part.id === d.slug + '/' + slot) : d.parts[0]
  const steps = d.flow?.steps || []
  return (
    <div className="ks-section">
      <div className="ks-split">
        <h1>{d.form}</h1>
        <a data-mm-label="硬件定义" className="ks-link" href={conceptUrl({ namespace: 'tech', id: d.id })}>
          硬件定义 →
        </a>
      </div>
      {steps.length > 0 && (
        <div className="ks-stack">
          <h3>{d.flow?.title}</h3>
          <div className="ks-line">
            {steps.map((s, i) => (
              <a
                data-mm-label={s.action}
                className="ks-chip"
                aria-current={p?.id === d.slug + '/' + s.part ? 'step' : undefined}
                key={i}
                onClick={selectSibling}
                href={link({ slot: s.part })}
              >
                {i + 1} · {s.action}
              </a>
            ))}
          </div>
          {steps
            .filter((s) => d.slug + '/' + s.part === p?.id)
            .map((s, i) => (
              <p key={i}>
                {s.explain} {s.watch}
              </p>
            ))}
        </div>
      )}
      <div className="ont-directory">
        <nav className="ont-groups" aria-label="组成部件">
          {d.parts.map((item) => (
            <a
              data-mm-label={item.name}
              key={item.id}
              onClick={selectSibling}
              href={link({ slot: item.id.split('/').slice(1).join('/') })}
              aria-current={item === p ? 'page' : undefined}
            >
              {item.name}
              {item.optional ? '（可选）' : ''}
            </a>
          ))}
        </nav>
        {!p && <Empty reset={slot ? link({ slot: null }) : undefined}>未找到对应部件。</Empty>}
        {p && (
          <section className="ks-stack">
            <div className="ks-meta">
              {p.group}　{p.variant}
            </div>
            <h2>{p.name}</h2>
            <p>{p.role}</p>
            <Chips items={p.components.map((t) => ({ ...t, namespace: 'tech' }))} />
            <p>{p.question}</p>
            <p>{p.tradeoff}</p>
            <p className="ks-caption">{p.note}</p>
            {p.issues.map((v, i) => (
              <div className="ks-tile ks-stack" key={i}>
                <h3>{v.prompt}</h3>
                <p>{v.action}</p>
                {v.doi && <External url={doiUrl(v.doi)}>查看论文原文</External>}
                <HciReading paper={v} />
              </div>
            ))}
            {p.sources.map((s, i) => (
              <External key={i} url={s.url}>
                {s.title} {s.locator}
              </External>
            ))}
            {p.papers.length > 0 && (
              <Fold remember={'examples:' + p.id} title={'论文实例 · ' + p.papers.length}>
                {p.papers.map((v) => (
                  <div key={v.file_stem} className="ks-stack">
                    <External url={v.doi ? doiUrl(v.doi) : undefined}>{v.relation}</External>
                    <HciReading paper={v} />
                    <p>{v.note}</p>
                  </div>
                ))}
              </Fold>
            )}
            {p.components.length > 0 && (
              <>
                <button
                  data-mm-label="查看使用同类部件的设备"
                  type="button"
                  className="ks-link"
                  onClick={() => setDetails(!details)}
                  aria-expanded={details}
                >
                  查看使用同类部件的设备
                </button>
                {details &&
                  p.components.map((c) => (
                    <a
                      data-mm-label={c.name}
                      key={c.id}
                      className="ks-chip"
                      href={ontologyUrl({ tab: 'graph', mode: 'hardware', node: c.id })}
                    >
                      {c.name} →
                    </a>
                  ))}
              </>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
