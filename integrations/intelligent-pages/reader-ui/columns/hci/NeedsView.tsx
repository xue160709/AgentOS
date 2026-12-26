import { HciNavigation } from './Navigation'
import { ReaderMatches } from './Related'
import './style.css'
import { useLayoutEffect, useState } from 'react'
import { Section } from '../../ui/components/Section'
import { useCurrentRow } from './useCurrentRow'
import {
  Empty,
  Filter,
  Fold,
  MoreResults,
  ResultList,
  SearchBox,
  Warnings,
  fmt,
  usePage,
  conceptUrl,
} from '../world/ui/shared'
import { hciPaper, hciTopic, hciNeedsUrl, needsUrl } from './routes'
import { groups, sourceName, sources, tierLabels } from './evidence'

const axes = { need: '需求', pain: '痛点', role: '人群' }
type Axis = keyof typeof axes
type Facet = { id: string; name: string; n: number }
type Observation = {
  pid: string
  number: string
  rawRole: string
  role: string
  method: string
  body: string
  goal: string
  need: string
  needName: string
  pain: string
  painName: string
  evidence: string
  tier: number
  atlasTier: number
  variant?: boolean
  disputed?: boolean
  refs: { namespace: string; id: string; name: string }[]
  paper: { title: string; venue: string; year: number; category: string }
  locations?: string
  approach?: string
}
type Page = {
  rows: Observation[]
  warnings: string[]
  total: number
  available: number
  facets: Facet[]
  scope: Record<Axis, string>
  needs: number
  pains: number
  roles: number
  papers: number
  firstHand: number
  unverified: number
  start: number
  groups: string[]
  years: number[]
  topic?: string
  topicFamily?: string
  paper?: string
  node?: string
  description?: string
}

const keys = ['topic', 'pid', 'number', 'ns', 'node', 'evidence', 'need', 'pain', 'role', 'q', 'tier', 'group', 'year'] as const

export function NeedsView({ embedded = false }: { embedded?: boolean } = {}) {
  const { get, selection, search } = usePage()
  // 同一阅读会话中，从痛点库和 HCI 两个入口返回都保留本次筛选。
  useLayoutEffect(() => {
    if (!selection) return
    const query = new URLSearchParams(search)
    const params = Object.fromEntries(['axis', ...keys].map((key) => [key, query.get(key)]))
    if (embedded) selection.set('knowledge:hci:needs', hciNeedsUrl(params))
    else selection.set('hci:needs', needsUrl(params))
  }, [embedded, selection, search])
  const axis: Axis = get('axis') === 'pain' ? 'pain' : get('axis') === 'role' ? 'role' : 'need'
  const request = { axis, ...Object.fromEntries(keys.map((k) => [k, get(k)])) }
  const reset = embedded ? needsUrl() : hciNeedsUrl()
  const page = (
    <div className="ks hci-root hn">
      {!embedded && <HciNavigation active="needs" />}
      <ResultList<Page>
        method="columnHci.needs"
        request={(start) => [{ ...request, start }]}
        field="rows"
        size={10}
      >
        {(data) => <Results axis={axis} data={data} reset={reset} />}
      </ResultList>
    </div>
  )
  return embedded ? page : <Section kind="hci" compact>{page}</Section>
}

function Facets({ axis, data }: { axis: Axis; data: Page }) {
  const [filter, setFilter] = useState('')
  const { link, get } = usePage()
  const facets = data.facets.filter((t) => t.name.toLowerCase().includes(filter.toLowerCase().trim()))
  const label = axes[axis]
  const list = useCurrentRow(get(axis), data.facets)

  return (
    <aside className="hn-facets">
      <nav aria-label="需求全景分组">
        {Object.entries(axes).map(([id, name]) => (
          <a
            key={id}
            href={link({ axis: id })}
            data-mm-label={'按' + name + '浏览'}
            aria-current={axis === id ? 'page' : undefined}
          >
            按{name}
          </a>
        ))}
      </nav>
      <div className="hn-filter">
        <input
          type="search"
          aria-label={'筛选' + label}
          data-mm-label={'筛选' + label}
          placeholder={'在 ' + data.facets.length + ' 个' + label + '分类中查找'}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {filter && (
          <button
            type="button"
            data-mm-label="清除分类搜索"
            aria-label="清除分类搜索"
            onClick={() => setFilter('')}
          >
            ×
          </button>
        )}
      </div>
      <div className="hn-facet-list" ref={list}>
        <a
          href={link({ [axis]: null })}
          aria-current={!get(axis) ? 'true' : undefined}
          data-mm-label={'全部' + label}
        >
          全部{label}
          <b>{fmt(data.available)}</b>
        </a>
        {facets.map((t) => (
          <a
            key={t.id}
            data-mm-label={t.name}
            href={link({ [axis]: t.id })}
            aria-current={t.id === get(axis) ? 'true' : undefined}
          >
            {t.name}
            <b>{fmt(t.n)}</b>
          </a>
        ))}
        {!facets.length && <span className="ks-caption">没有匹配的分类</span>}
      </div>
    </aside>
  )
}

function Results({ axis, data: d, reset }: { axis: Axis; data: Page; reset: string }) {
  const { get, link, go, replace } = usePage()
  const chips: [string, string, Record<string, null>][] = []
  for (const k of Object.keys(axes) as Axis[]) {
    if (get(k)) chips.push([k, d.scope[k], { [k]: null }])
  }
  if (get('topic')) chips.push(['topic', d.topic || '未知研究范围', { topic: null }])
  if (get('node')) chips.push(['node', d.node || '未知本体', { node: null, ns: null }])
  if (get('pid')) {
    chips.push(['pid', (d.paper || '指定论文') + (get('number') ? ' ' + get('number') : ''), { pid: null, number: null }])
  }
  const scope = get(axis) ? d.scope[axis] : d.node || d.topic || d.paper || '全部研究记录'

  return (
    <>
      <Warnings items={d.warnings} />
      <div className="ks-split">
        <div>
          <h1>需求全景</h1>
          <div className="ks-caption">
            从 HCI 图谱论文追溯痛点、使用者和预期目标。记录数不代表用户人数或需求强度。
          </div>
        </div>
      </div>
      <div className="ks-tools hn-toolbar">
        <SearchBox
          live
          label="搜索研究记录"
          placeholder="搜索痛点、目标、人群、论文或 DOI"
          value={get('q')}
          onSearch={(q) => replace(link({ q }))}
        />
        <Filter
          label="需求组"
          value={get('group')}
          options={[['', '全部'], ...d.groups.map((id): [string, string] => [id, groups[id] || id])]}
          onChange={(group) => go({ group, need: null })}
        />
        <Filter
          label="依据"
          value={get('evidence')}
          options={[['', '全部'], ['firstHand', '全部一手材料'], ...Object.entries(sources)]}
          onChange={(evidence) => go({ evidence })}
        />
        <Filter
          label="图谱分级"
          value={get('tier')}
          options={[['', '全部'], ...Object.entries(tierLabels)]}
          onChange={(tier) => go({ tier })}
        />
        <Filter
          label="年份"
          value={get('year')}
          options={[['', '全部'], ...d.years.map((v): [string, string] => [String(v), String(v)])]}
          onChange={(year) => go({ year })}
        />
        {keys.some(get) && (
          <a className="ks-link" data-mm-label="重置需求全景" href={reset}>
            重置
          </a>
        )}
      </div>
      {!!chips.length && (
        <div className="ks-line hn-chips">
          {chips.map(([k, label, remove]) => (
            <a key={k} className="ks-chip" data-mm-label={'取消筛选' + label} href={link(remove)}>
              {label} ×
            </a>
          ))}
        </div>
      )}
      <div className="hn-split">
        <Facets key={[axis, get('topic'), get('node'), get('pid'), get('q')].join('|')} axis={axis} data={d} />
        <div className="hn-results">
          <div className="ks-split">
            <h2>{scope}</h2>
            {d.topic && (
              <a
                href={hciTopic(d.topicFamily || 'fields', get('topic'))}
                data-mm-label="返回 HCI 研究"
                className="ks-link"
              >
                HCI 研究 →
              </a>
            )}
            {d.node && (
              <a className="ks-link" data-mm-label="返回本体" href={conceptUrl({ namespace: get('ns'), id: get('node') })}>
                本体定义 →
              </a>
            )}
          </div>
          {d.description && <p>{d.description}</p>}
          <div className="hn-counts">
            <strong>{fmt(d.total)} 条痛点</strong>
            <span>{fmt(d.papers)} 篇论文</span>
            {!get('evidence') || get('evidence') === 'firstHand' ? (
              <a
                className="ks-link"
                href={link({ evidence: get('evidence') === 'firstHand' ? null : 'firstHand' })}
                data-mm-label={get('evidence') === 'firstHand' ? '清除一手材料筛选' : '只看一手材料'}
              >
                {fmt(d.firstHand)} 条一手材料{get('evidence') === 'firstHand' ? ' ×' : ''}
              </a>
            ) : (
              <span>{fmt(d.firstHand)} 条一手材料</span>
            )}
            <span>{d.needs} 类需求</span>
            <span>{d.pains} 类痛点</span>
            <span>{d.roles} 类已映射人群</span>
          </div>
          {d.unverified > 0 && (
            <p className="ks-caption">有 {fmt(d.unverified)} 条记录仅有图谱分级，未计入一手材料。</p>
          )}
          {get('topic') && (
            <p className="ks-caption">范围包括带此标签的论文中的全部痛点，请逐条核对实际人群。</p>
          )}
          {get('node') && <p className="ks-caption">只计精读记录中直接标注此概念的痛点。</p>}
          {!d.total && <Empty reset={reset}>当前条件下没有痛点记录。</Empty>}
          {d.rows.map((r) => (
            <ObservationRow key={r.pid + '#' + r.number} r={r} />
          ))}
          <MoreResults />
        </div>
      </div>
    </>
  )
}

function ObservationRow({ r }: { r: Observation }) {
  const { link } = usePage()
  return (
    <article className="hn-row">
      <div className="ks-line">
        <span className="hn-source" data-tier={r.tier}>
          {sourceName(r)}
        </span>
        <a
          className="ks-link"
          data-mm-label={'查看人群' + r.role}
          href={link({ axis: 'role', role: r.role })}
        >
          {r.role}
        </a>
        <span className="ks-meta">
          {r.paper?.venue} · {r.paper?.year}
        </span>
      </div>
      <p className="hn-body">{r.body}</p>
      {r.goal && (
        <p className="hn-goal">
          <strong>希望做到</strong>
          {r.goal}
        </p>
      )}
      <div className="ks-line">
        {r.pain && (
          <a className="ks-chip" data-mm-label={r.painName} href={link({ axis: 'pain', pain: r.pain })}>
            痛点 · {r.painName}
          </a>
        )}
        {r.need && (
          <a className="ks-chip" data-mm-label={r.needName} href={link({ axis: 'need', need: r.need })}>
            需求 · {r.needName}
          </a>
        )}
      </div>
      {r.paper && (
        <a className="hn-title ks-link" data-mm-label={'精读' + r.paper.title} href={hciPaper(r.pid)}>
          {r.paper.title} →
        </a>
      )}
      <Fold title="研究方法与证据出处">
        <p>
          {r.rawRole || r.role} · {r.number}
          {r.locations ? ' · ' + r.locations : ' · 未收录页内定位'}
        </p>
        {r.method && r.method !== 'exact' && (
          <p className="ks-caption">
            {r.method === 'unmapped'
              ? '原描述尚未对应标准人群。'
              : '人群为图谱归类，请以论文中的参与者描述为准。'}
          </p>
        )}
        {r.approach && (
          <p>
            <strong>{r.paper?.category === 'solution' ? '论文方案' : '研究方法'}　</strong>
            {r.approach}
          </p>
        )}
        {r.disputed && (
          <p className="ks-caption">图谱与精读库的证据分级不同，原记录为{tierLabels[String(r.atlasTier)] || '未分级'}，此处采用精读库。</p>
        )}
        {r.variant && <p className="ks-caption">两版表述有差异，此处显示精读库的痛点和目标，分类来自图谱。</p>}
        {!!r.refs?.length && (
          <div className="ks-line">
            <span className="ks-meta">本体标注</span>
            {r.refs.map((n) => (
              <a key={n.namespace + ':' + n.id} href={conceptUrl(n)} className="ks-chip" data-mm-label={n.name}>
                {n.name}
              </a>
            ))}
          </div>
        )}
      </Fold>
      <ReaderMatches pid={r.pid} number={r.number} />
    </article>
  )
}
