import { useBatches } from '../../../ui/components/More'
import {
  Block,
  Chips,
  Empty,
  External,
  Filter,
  Fold,
  fmt,
  labelOf,
  ontologyUrl,
  MoreResults,
  ResultList,
  SearchBox,
  textMatch,
  usePage,
  Warnings,
} from '../../world/ui/shared'
import { groups, groupName } from './labels'
import type { Activity, Missing } from '../types'

const statuses = { open: '待核对', proposed: '已有提案', candidate: '候选', backfilled: '已回填' }
const views = Object.entries(groups).filter(([k]) =>
  ['human', 'context', 'tech', 'interaction', 'org', 'policy'].includes(k),
)
export function Knowledge() {
  const { get, link, go } = usePage()
  const batches = useBatches('Knowledge:rows')
  const gaps = get('mode') === 'gaps',
    ns = get('ns'),
    q = get('q'),
    status = get('status')
  return (
    <>
      <nav className="ks-tabs" aria-label="动态类型">
        <a
          data-mm-label="近期陈述"
          href={ontologyUrl({ tab: 'activity', ns })}
          aria-current={!gaps ? 'page' : undefined}
        >
          近期陈述
        </a>
        <a
          data-mm-label="本体缺口"
          href={ontologyUrl({ tab: 'activity', ns, mode: 'gaps' })}
          aria-current={gaps ? 'page' : undefined}
        >
          本体缺口
        </a>
      </nav>
      <div className="ks-tools">
        <Filter
          label="本体"
          value={ns}
          options={[['', '全部'], ...views]}
          onChange={(v) => go({ ns: v, month: null })}
        />
        <SearchBox
          value={q}
          placeholder={gaps ? '缺口名称或定义' : '陈述或资料标题'}
          onSearch={(v) => go({ q: v, month: null })}
        />
        {gaps && (
          <Filter
            label="状态"
            value={status}
            options={[['', '全部'], ...Object.entries(statuses)]}
            onChange={(v) => go({ status: v })}
          />
        )}
      </div>
      {gaps ? (
        <Block<Missing[]> method="columnOntology.gaps">
          {(items) => {
            const rows = items.filter(
              (g) =>
                (!ns || g.namespace === ns) &&
                (!status || g.status === status) &&
                textMatch(q, g.name, g.definition),
            )
            return (
              <>
                <p className="ks-caption">
                  {rows.length} 项 · 来自 newAgentOS 的标注缺口。邻近概念仅供核对。
                </p>
                {rows.slice(0, batches.batch * 16).map((g) => (
                  <article key={g.id} className="ks-row">
                    <div className="ks-meta">
                      {g.date} · {groupName(g.namespace)} · {labelOf(statuses, g.status)}
                    </div>
                    <h3>{g.name}</h3>
                    <p>{g.definition}</p>
                    <Chips items={g.refs} />
                  </article>
                ))}
                {!rows.length && (
                  <Empty reset={link({ status: null, ns: null, q: null })}>没有匹配的缺口。</Empty>
                )}
                {batches.footer(Math.ceil(rows.length / 16))}
              </>
            )
          }}
        </Block>
      ) : (
        <Statements namespace={ns} q={q} />
      )}
    </>
  )
}

export function Statements({ namespace, id, q }: { namespace: string; id?: string; q?: string }) {
  const { get, go, link, replace, selectSibling } = usePage()
  const filter = (changes: Parameters<typeof go>[0]) => id ? replace(link(changes)) : go(changes)
  const month = get('month'),
    current = get('current') === '1'
  return (
    <ResultList<Activity>
      method="columnOntology.activity"
      request={(start) => [{ namespace, id, q, month, current, start }]}
      field="items"
      size={16}
    >
      {(r) => {
        const max = Math.max(1, ...r.histogram.map((h) => h.n))
        return (
          <div className="ks-stack">
            <Warnings items={r.warnings} />
            <div className="ks-split">
              <h2>关联陈述 · {fmt(r.total)}</h2>
              <div className="ks-line">
                <Filter
                  label="月份"
                  value={month}
                  options={[
                    ['', '全部月份'],
                    ...r.histogram
                      .filter((h) => h.month)
                      .map((h) => [h.month, h.month + ' · ' + fmt(h.n)] as [string, string]),
                  ]}
                  onChange={(month) => filter({ month })}
                />
                <button
                  data-mm-label="仅当前版本"
                  type="button"
                  className="ks-btn"
                  aria-pressed={current}
                  onClick={() => filter({ current: current ? null : 1, month: null })}
                >
                  仅当前版本
                </button>
              </div>
            </div>
            {r.histogram.length > 1 && (
              <div className="ont-histogram" aria-label="按资料日期统计陈述，每列一个月">
                {r.histogram
                  .filter((h) => h.month)
                  .slice(0, 12)
                  .reverse()
                  .map((h) => (
                    <a
                      data-mm-label={h.month + ' 的陈述'}
                      key={h.month}
                      onClick={id ? selectSibling : undefined}
                      href={link({ month: month === h.month ? null : h.month })}
                      aria-current={month === h.month ? 'true' : undefined}
                      title={h.month + ' · ' + h.n + ' 条'}
                    >
                      <span>{fmt(h.n)}</span>
                      <i style={{ height: Math.max(2, (h.n / max) * 42) }} />
                      <span>{h.month.slice(2).replace('-', '/')}</span>
                    </a>
                  ))}
              </div>
            )}
            <p className="ks-caption">
              按资料日期排列。来源陈述和观点未经独立核验，可展开核对原句及同一版本的阅读材料。
            </p>
            <div className="ks-list">
              {r.items.map((s) => (
                <article className="ks-row" key={s.id}>
                  <div className="ks-meta ks-line">
                    <span>
                      {s.date || '日期未知'} · {s.current ? '当前版本' : '历史版本'}
                    </span>
                    <External url={s.url}>{s.title || '查看来源'}</External>
                  </div>
                  <p>{s.text}</p>
                  <Chips items={s.refs.filter((n) => n.id !== id || n.namespace !== namespace)} limit={5} />
                  <Fold remember={'statement:' + s.id} title={'核对原句与资料' + (s.links.length ? ' · ' + s.links.length : '')}>
                    {s.quotes.map((t, i) => (
                      <blockquote key={i}>{t}</blockquote>
                    ))}
                    {!s.quotes.length && <span className="ks-caption">此条未附原文摘录。</span>}
                    {s.links.map((l) => (
                      <a
                        data-mm-label={l.title}
                        key={l.id}
                        className="ks-link"
                        href={'/read/' + encodeURIComponent(l.id)}
                      >
                        {l.title} →
                      </a>
                    ))}
                    <span className="ks-meta">
                      提取于 {s.extracted || '未知'} · 本体版本 {s.version || '未知'}
                    </span>
                    <code>{s.id}</code>
                  </Fold>
                </article>
              ))}
            </div>
            {!r.items.length && <Empty>该范围暂无已匹配的资料。</Empty>}
            <MoreResults />
          </div>
        )
      }}
    </ResultList>
  )
}
