import { Section } from '../../ui/components/Section'
import { Empty, Filter, fmt, ontologyUrl, MoreResults, ResultList, SearchBox, usePage, useSectionLinks, Warnings } from '../world/ui/shared'
import type { Catalog } from './types'
import { ResultRail } from './ui/ResultRail'
import { ConceptPage } from './ui/Concept'
import { GraphPage } from './ui/Graph'
import { Knowledge } from './ui/Knowledge'
import { clean, groupName, kindName } from './ui/labels'
import './ui/ontology.css'

const pageSize = 32
const tabs = [
  ['', '本体目录'],
  ['graph', '关系图谱'],
  ['activity', '知识动态'],
]
export default function Ontology(_props: {url: URL}) {
  const { get } = usePage()
  const tab = get('tab')
  const tabLink = useSectionLinks('ontology', tab, !get('id'))
  return (
    <Section kind="ontology" compact>
      <div className="ks ont">
        <nav className="localNav" aria-label="本体栏目">
          {tabs.map(([id, name]) => (
            <a
              data-mm-label={name}
              key={id}
              href={tabLink(id, ontologyUrl({ tab: id }))}
              aria-current={id === tab ? 'page' : undefined}
            >
              {name}
            </a>
          ))}
          <span className="ks-spacer" />
        </nav>
        {get('id') ? (
          get('from') ? (
            <ResultRail />
          ) : (
            <ConceptPage key={get('ns') + ':' + get('id')} />
          )
        ) : tab === 'graph' ? (
          <GraphPage />
        ) : tab === 'activity' ? (
          <Knowledge />
        ) : (
          <Directory />
        )}
      </div>
    </Section>
  )
}

function Directory() {
  const { get, link, go, replace } = usePage()
  const namespace = get('ns'),
    kind = get('kind'),
    used = get('used') === '1',
    hci = get('hci') === '1',
    q = get('q')
  return (
    <ResultList<Catalog>
      method="columnOntology.catalog"
      request={(start) => [{ namespace, kind, used, hci, q, start }]}
      field="items"
      size={pageSize}
    >
      {(data) => {
        const category = data.groups.find((g) => g.id === namespace)
        return (
          <>
            <Warnings items={data.warnings} />
            <div className="ks-tools">
              <SearchBox
                live
                value={q}
                placeholder="概念、英文、别名、定义或编号"
                onSearch={(v) => replace(link({ q: v, kind: null }))}
              />
              <Filter
                label="类型"
                value={kind}
                options={[
                  ['', '全部类型'],
                  ...data.kinds.map(([k, n]) => [k, kindName(k) + ' · ' + n] as [string, string]),
                ]}
                onChange={(v) => go({ kind: v })}
              />
              {!(data.used == null && !used) && <button
                data-mm-label="有资讯标注"
                type="button"
                className="ks-btn"
                aria-pressed={used}
                onClick={() => go({ used: used ? null : 1, kind: null })}
              >
                有资讯标注{data.used != null ? ' · ' + fmt(data.used) : ''}
              </button>}
              {(data.hci != null || hci) && (
                <button
                  data-mm-label="HCI 研究"
                  type="button"
                  className="ks-btn"
                  aria-pressed={hci}
                  onClick={() => go({ hci: hci ? null : 1, kind: null })}
                >
                  HCI 研究{data.hci != null ? ' · ' + fmt(data.hci) : ''}
                </button>
              )}
            </div>
            <div className="ont-directory">
              <nav className="ont-groups" aria-label="本体分类">
                <a
                  data-mm-label="全部本体"
                  href={link({ ns: null, kind: null })}
                  aria-current={!namespace ? 'page' : undefined}
                >
                  全部本体<span>{fmt(data.all)}</span>
                </a>
                {data.groups.map((g) => (
                  <a
                    data-mm-label={groupName(g.id)}
                    href={link({ ns: g.id, kind: null })}
                    aria-current={g.id === namespace ? 'page' : undefined}
                    title={g.name}
                    key={g.id}
                  >
                    {groupName(g.id)}
                    <span>{fmt(g.count)}</span>
                  </a>
                ))}
                <div className="ks-meta">更新于 {data.updated}</div>
              </nav>
              <div className="ks-stack">
                <div className="ks-split">
                  <h1>{category?.name || '全部概念'}</h1>
                  <a
                    data-mm-label="查看关系图谱"
                    className="ks-link"
                    href={ontologyUrl({ tab: 'graph', ns: namespace || 'tech' })}
                  >
                    查看关系图谱 →
                  </a>
                </div>
                {category && <p className="ks-caption">{category.scope}</p>}
                <div className="ks-meta">{fmt(data.total)} 个概念 · 按关联陈述数排序</div>
                <div className="ks-list">
                  {data.items.map((n, index) => (
                    <a
                      data-mm-label={n.name}
                      key={n.namespace + ':' + n.id}
                      className="ks-row ont-result"
                      href={link({ id: n.id, ns: n.namespace, from: namespace || 'all', back: Math.floor(index / pageSize) * pageSize })}
                    >
                      <div className="ks-split">
                        <h3>
                          {n.name} <span className="ks-meta">{n.en}</span>
                        </h3>
                        <span className="ks-meta">
                          {groupName(n.namespace)} · {kindName(n.kind)}
                        </span>
                      </div>
                      {n.definition && <p>{clean(n.definition)}</p>}
                      <div className="ks-line">
                        <code>{n.id}</code>
                        {n.usage > 0 && <span className="ks-meta">{fmt(n.usage)} 条陈述</span>}
                        {n.hci != null && <span className="ks-meta">HCI · {fmt(n.hci)} 篇</span>}
                        {n.links > 0 && <span className="ks-meta">{n.links} 条关系</span>}
                      </div>
                    </a>
                  ))}
                </div>
                {!data.total && <Empty reset={ontologyUrl()}>当前筛选下没有概念。</Empty>}
                <MoreResults />
              </div>
            </div>
          </>
        )
      }}
    </ResultList>
  )
}
