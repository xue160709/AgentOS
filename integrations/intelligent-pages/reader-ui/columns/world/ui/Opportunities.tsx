import { useBatches } from '../../../ui/components/More'
import { Lookup } from './Lookup'
import type { Candidate, Criterion, Gap, Measurement, Research } from '../types'
import type { Context } from './Map'
import {
  conceptUrl,
  doiUrl,
  Empty,
  Evidence,
  External,
  Filter,
  Fold,
  labelOf,
  ontologyUrl,
  textMatch,
  usePage,
  worldUrl,
} from './shared'
import { HciReading, Papers, Quotes } from './Papers'

type Scope = Context & { research: Research }
const coverage = { direct: '有直接观测', subtask: '仅有子任务', none: '缺少观测' }
const stages = {
  simulated_by_human: '人工模拟',
  available_insufficient: '已用但不足',
  assumed: '假定可用',
  deferred_to_future: '留待未来',
  available: '当年已可用',
}
const types = { first: '首次观测', frontier: '最佳成绩变化', additional: '新增观测', context: '背景变化' }
const parts = [
  ['', '复验案例'],
  ['papers', '论文与技术观测'],
  ['conditions', '条件查询'],
  ['changes', '变化提醒'],
  ['gaps', '证据缺口'],
  ['radar', '语音雷达'],
]
const capability = (id: string) => conceptUrl({ namespace: 'tech', id })
function historyUrl(m: Measurement, domain?: string) {
  return worldUrl({ tab: 'trends', series: m.id, domain })
}

export function Opportunities(props: Scope) {
  const { domain, data, research: r, q } = props
  const { get, link, go } = usePage()
  const batches = useBatches('Opportunities:changes')
  const part = get('part'),
    cap = get('cap'),
    criterion = get('criterion')
  const domainSeries = data.series.filter((s) => !domain || s.domains.includes(domain.id))
  const ids = new Set([
    ...domainSeries.map((s) => s.subject),
    ...(domain?.refs.map((n) => n.id) || []),
    ...(domain?.technologies.map((n) => n.id) || []),
  ])
  const fits = (id: string) => !domain || ids.has(id)
  const gaps = r.gaps.filter((g) => fits(g.id) || g.subtasks.some((s) => fits(s.id)))
  const tests = r.requirements.filter(
    (c) =>
      !domain || c.queries?.some((o) => o.domain === domain.id || fits(o.indicator) || fits(o.capability)),
  )
  const pilots = r.pilots.filter(
    (p) => (!domain || p.id === domain.id) && textMatch(q, p.title, p.scope, JSON.stringify(p.cases)),
  )
  const gap = gaps.find((g) => g.id === cap)
  const reset = worldUrl({ tab: 'research', part })
  const context = r.context.filter(
    (c) =>
      (!domain ||
        data.events.some((e) => e.id === c.event && e.domains.includes(domain.id)) ||
        domainSeries.some((s) => s.id === c.series)) &&
      textMatch(q, c.title),
  )
  const changes = r.changes.filter(
    (c) =>
      fits(c.cap) &&
      (!get('type') || c.type === get('type')) &&
      textMatch(
        q,
        c.day,
        c.cap,
        c.protocol,
        r.series.find((s) => s.cap === c.cap && s.protocol === c.protocol)?.name,
      ),
  )
  const filteredTests = tests.filter(
    (c) =>
      (!criterion || c.id === criterion) && textMatch(q, c.title, c.scope, c.missing, JSON.stringify(c.plan)),
  )
  return (
    <>
      <nav className="ks-tabs" aria-label="研究机会工具">
        {parts.map(([id, label]) => (
          <a
            data-mm-label={label}
            key={id}
            aria-current={part === id ? 'page' : undefined}
            href={link({
              part: id,
              cap: null,
              criterion: null,
              type: null,
              coverage: null,
              q: null,
              condition: null,
              measure: null,
              test: null,
              op: null,
              goal: null,
              at: null,
            })}
          >
            {label}
          </a>
        ))}
      </nav>
      {!part && (
        <>
          <div className="ks-section">
            <h1>哪些条件值得重新验证？</h1>
            <p className="ks-caption">
              同一测试的进展只说明该测量发生了变化。原任务是否可行，还要核对设备、场景与人群。
            </p>
            <div className="ks-line">
              <a data-mm-label="论文与技术观测" className="ks-chip" href={link({ part: 'papers' })}>
                {gaps.length} 项论文能力
              </a>
              <a data-mm-label="核对判据" className="ks-chip" href={link({ part: 'conditions' })}>
                {tests.length} 条判据
              </a>
              <a data-mm-label="查看变化提醒" className="ks-chip" href={link({ part: 'changes' })}>
                {changes.length} 条观测变化
              </a>
            </div>
          </div>
          {pilots.map((p) => (
            <section className="ks-section" key={p.id}>
              <h2>{p.title}</h2>
              <p className="ks-caption">{p.scope}</p>
              <div className="ks-grid">
                {p.cases.map((c) => (
                  <article className="ks-tile ks-stack" key={c.doi + c.name}>
                    <span className="ks-meta">
                      {c.year} · {c.action}
                    </span>
                    <h3>{c.name}</h3>
                    <p>{c.text}</p>
                    <p>{c.why}</p>
                    <div>
                      <h4>怎么验证</h4>
                      <p>{c.test}</p>
                    </div>
                    <div>
                      <h4>何时停止</h4>
                      <p>{c.stop}</p>
                    </div>
                    <External url={doiUrl(c.doi)}>{c.title}</External>
                    <HciReading paper={c} />
                    <Fold title="核对论文原句">
                      <Quotes items={c.refs} />
                    </Fold>
                    {r.series
                      .filter((m) => m.protocol === c.protocol && m.cap === c.cap)
                      .map((m) => (
                        <a data-mm-label={m.test} className="ks-link" key={m.id} href={historyUrl(m)}>
                          对照 {m.test} →
                        </a>
                      ))}
                  </article>
                ))}
              </div>
              <Fold title="场景限制与证据">
                {p.facets.map((f) => (
                  <div key={f.name}>
                    <h3>{f.name}</h3>
                    <p>{f.note}</p>
                    <Evidence ids={f.claims} />
                  </div>
                ))}
              </Fold>
            </section>
          ))}
          {!pilots.length && (
            <Empty reset={reset}>这里暂无复验案例。可查看上方关联的能力、判据和观测变化。</Empty>
          )}
        </>
      )}
      {(part === 'papers' || part === 'gaps') && (
        <>
          {part === 'papers' && q && !cap && (
            <Papers
              key={q + domain?.id}
              searchAll
              query={q}
              caps={domain ? gaps.map((g) => g.id) : undefined}
              catalog={r.gaps}
            />
          )}
          {part === 'gaps' && !domain && (
            <Fold remember="gaps:papers" title={'未关联能力的论文阻碍项 · ' + (r.summary?.blocker_unmapped ?? '')}>
              <Papers key={q} query={q} />
            </Fold>
          )}
          {cap ? (
            <div className="ks-section">
              <a data-mm-label="全部能力" className="ks-link" href={link({ cap: null })}>
                ← 全部能力
              </a>
              {gap ? (
                <GapDetail gap={gap} research={r} />
              ) : (
                <Empty reset={reset}>该能力尚未关联论文条目。</Empty>
              )}
            </div>
          ) : (
            <GapList rows={gaps} q={q} part={part} />
          )}
        </>
      )}
      {part === 'conditions' && (
        <>
          {!criterion && !q && <Lookup research={r} domain={domain?.id} gaps={gaps} />}
          <h2>论文判据 · {filteredTests.length}</h2>
          <p className="ks-caption">按同一任务的条件核验。每条路径里的要求需要同时成立，缺失条件保持未知。</p>
          {criterion && (
            <a data-mm-label="全部判据" className="ks-link" href={link({ criterion: null })}>
              ← 全部判据
            </a>
          )}
          {filteredTests.map((c) => (
            <CriterionCard key={c.id} item={c} expanded={!!criterion} />
          ))}
          {!filteredTests.length && <Empty reset={reset}>当前领域或搜索条件没有匹配的判据。</Empty>}
        </>
      )}
      {part === 'changes' && (
        <>
          {r.month && (
            <p className="ks-caption">
              全库 {r.month.since} 至 {r.month.through} 新公开 {r.month.public_batches} 批，历史补录{' '}
              {r.month.historical_additions.length} 条。下表按公开日排列。
            </p>
          )}
          <div className="ks-tools">
            <Filter
              label="变化"
              value={get('type')}
              options={[['', '全部测量'], ...Object.entries(types)]}
              onChange={(v) => go({ type: v })}
            />
            <span className="ks-meta">{changes.length} 条记录</span>
          </div>
          {!!context.length && (
            <Fold remember="changes:context" title={'政策与价格变化 · ' + context.length}>
              {context.map((c, i) => (
                <div className="ks-row" key={i}>
                  <a
                    data-mm-label={c.title}
                    href={
                      c.series ? worldUrl({ tab: 'trends', series: c.series }) : worldUrl({ event: c.event })
                    }
                  >
                    {c.day}　{c.title} →
                  </a>
                  {c.series && (
                    <p>
                      {c.before} → {c.after} {c.unit}
                    </p>
                  )}
                  <Evidence ids={c.claims} />
                </div>
              ))}
            </Fold>
          )}
          {changes.slice(0, batches.batch * 16).map((c, i) => {
            const m = r.series.find(
              (m) => m.cap === c.cap && m.protocol === c.protocol && m.metric === c.metric,
            )
            const now = m?.history.find((h) => h.day === c.day)
            const before = m?.history.filter((h) => h.day < c.day).at(-1)
            return (
              <div className="ks-row" key={i}>
                <div className="ks-meta">
                  {c.day} · {labelOf(types, c.type)} · 同能力涉及 {c.impact.papers} 篇论文
                </div>
                <h3>
                  {m?.name || c.cap} · {m?.test || c.protocol}
                </h3>
                {now && (
                  <p>
                    {before && before.value !== now.value ? before.value + ' → ' : ''}
                    {now.value} {m?.unit}　{now.label}
                  </p>
                )}
                {c.limits.map((l, k) => (
                  <p key={k}>{l}</p>
                ))}
                <Evidence ids={c.refs} />
                {m && (
                  <div className="ks-line">
                    <a data-mm-label="查看测试历史" className="ks-link" href={historyUrl(m)}>
                      查看测试历史 →
                    </a>
                    <a
                      data-mm-label="回到公开日核对"
                      className="ks-link"
                      href={worldUrl({
                        tab: 'research',
                        part: 'conditions',
                        measure: m.cap,
                        test: m.id,
                        at: c.day,
                      })}
                    >
                      回到公开日核对 →
                    </a>
                    {r.gaps.some((g) => g.id === m.cap) && (
                      <a
                        data-mm-label="关联论文"
                        className="ks-link"
                        href={worldUrl({ tab: 'research', part: 'papers', cap: m.cap })}
                      >
                        关联论文 →
                      </a>
                    )}
                  </div>
                )}
              </div>
            )
          })}
          {!changes.length && <Empty reset={reset}>当前范围暂无变化。</Empty>}
          {batches.footer(Math.ceil(changes.length / 16))}
        </>
      )}
      {part === 'radar' && <Radar {...props} />}
    </>
  )
}
function GapList({ rows, q, part }: { rows: Gap[]; q: string; part: string }) {
  const { get, go, link } = usePage()
  const batches = useBatches('Opportunities:list')
  const filter = get('coverage') || (part === 'gaps' ? 'insufficient' : 'all')
  const list = rows.filter(
    (g) =>
      textMatch(
        q,
        g.name,
        g.id,
        g.subtasks.map((s) => s.name),
      ) &&
      (filter === 'all' || (filter === 'insufficient' ? g.coverage !== 'direct' : g.coverage === filter)),
  )
  return (
    <div className="ks-section">
      <div className="ks-line">
        <Filter
          label="技术观测"
          value={filter}
          options={[['all', '全部覆盖情况'], ['insufficient', '缺少直接观测'], ...Object.entries(coverage)]}
          onChange={(coverage) => go({ coverage })}
        />
        <span className="ks-meta">{list.length} 项能力</span>
      </div>
      <p className="ks-caption">
        论文中的未实现项和未来工作按明确标注归类。子任务结果单独列出，不能替代原任务测量。
      </p>
      <div className="ks-grid">
        {list.slice(0, batches.batch * 24).map((g) => (
          <a data-mm-label={g.name} className="ks-tile ks-stack" key={g.id} href={link({ cap: g.id })}>
            <span className="ks-meta">
              {labelOf(coverage, g.coverage)} · {g.papers} 篇论文
            </span>
            <h3>{g.name} →</h3>
            <span>
              {g.items} 条记录 · {g.blockers} 条阻碍项
            </span>
          </a>
        ))}
      </div>
      {!list.length && <Empty reset={worldUrl({ tab: 'research', part })}>没有匹配的能力记录。</Empty>}
      {batches.footer(Math.ceil(list.length / 24))}
    </div>
  )
}
function GapDetail({ gap: g, research: r }: { gap: Gap; research: Research }) {
  return (
    <>
      <h1>{g.name}</h1>
      <div className="ks-line">
        <span className="ks-meta">
          {labelOf(coverage, g.coverage)} · {g.papers} 篇论文
        </span>
        <a data-mm-label="本体定义" className="ks-link" href={capability(g.id)}>
          本体定义 →
        </a>
      </div>
      {r.series
        .filter((m) => m.cap === g.id)
        .map((m) => (
          <a data-mm-label={m.test} className="ks-link" key={m.id} href={historyUrl(m)}>
            {m.test} · {m.history.length} 次记录 →
          </a>
        ))}
      {g.subtasks.map((t) => (
        <div className="ks-stack" key={t.id}>
          <h3>子任务 · {t.name}</h3>
          <p>{t.scope}</p>
          {r.series
            .filter((m) => m.cap === t.id)
            .map((m) => (
              <a data-mm-label={m.test} className="ks-link" key={m.id} href={historyUrl(m)}>
                {m.test} →
              </a>
            ))}
        </div>
      ))}
      <Papers key={g.id} cap={g.id} />
    </>
  )
}
function CriterionCard({ item: c, expanded }: { item: Criterion; expanded: boolean }) {
  const { link } = usePage()
  return (
    <article className="ks-row">
      <div className="ks-meta">
        {c.status} · {c.papers} 篇论文有明确关联
      </div>
      <h3>
        <a data-mm-label={c.title} href={link({ criterion: c.id })}>
          {c.title}
        </a>
      </h3>
      <p>{c.threshold}</p>
      <p>{c.missing}</p>
      <Fold remember={'condition:' + c.id} title="核对条件、观测和硬件" open={expanded}>
        <p>{c.scope}</p>
        <p>需要匹配　{c.plan.match}</p>
        {c.plan.any_of.map((path) => (
          <div className="ks-stack" key={path.path}>
            <h3>{path.path}</h3>
            {path.all_of.map((t, i) => (
              <div key={i}>
                <span className="ks-pill">{t.label}</span> {t.need} {t.op} {t.threshold} {t.unit}
              </div>
            ))}
          </div>
        ))}
        {c.readings.map((r, i) => (
          <div key={i}>
            <p>
              {r.scope} · {r.value}
            </p>
            <Evidence ids={r.claims} />
          </div>
        ))}
        {c.plan.hardware.map((h) => (
          <a
            data-mm-label={h.form + ' ' + h.name}
            key={h.slug + h.part}
            className="ks-link"
            href={ontologyUrl({ tab: 'graph', mode: 'hardware', slug: h.slug, slot: h.part })}
          >
            {h.form} · {h.name} →
          </a>
        ))}
        <a
          data-mm-label="判据定义"
          className="ks-link"
          href={conceptUrl({ namespace: 'convergence', id: c.id })}
        >
          判据定义 →
        </a>
      </Fold>
      <Fold remember={'papers:' + c.id} title="查看关联论文">
        <Papers criterion={c.id} />
      </Fold>
    </article>
  )
}

function Radar({ research: r, domain, q }: Scope) {
  const { get, go } = usePage()
  const batches = useBatches('Opportunities:list')
  const list = r.speech.filter(
    (c) =>
      (!domain || domain.id === 'speech_dialogue') &&
      (!get('condition') || c.condition === get('condition')) &&
      textMatch(q, c.title, c.text, c.doi, c.caveat),
  )
  return (
    <>
      <div className="ks-tools">
        <Filter
          label="当年条件"
          value={get('condition')}
          options={[['', '全部状态'], ...Object.entries(stages)]}
          onChange={(condition) => go({ condition })}
        />
        <span className="ks-meta">{list.length} 篇论文</span>
      </div>
      <p className="ks-caption">
        以发表前一年年底为起点，对照相同协议下最新公开的成绩。只有测试条件和阈值都匹配，才能判断实际任务是否可行。
      </p>
      {list.slice(0, batches.batch * 10).map((c) => (
        <CandidateRow key={c.key} item={c} series={r.series} />
      ))}
      {!list.length && (
        <Empty reset={worldUrl({ tab: 'research', part: 'radar' })}>语音雷达仅覆盖语音与对话试点。</Empty>
      )}
      {batches.footer(Math.ceil(list.length / 10))}
    </>
  )
}
function CandidateRow({ item: c, series }: { item: Candidate; series: Measurement[] }) {
  const tests = series.filter((m) =>
    c.protocols ? c.protocols[m.cap]?.includes(m.protocol) : c.caps.includes(m.cap),
  )
  return (
    <div className="ks-row">
      <div className="ks-meta">
        {c.year} · {labelOf(stages, c.condition)} · {c.protocols ? '已挑选对口测试' : '未挑选对口测试'}
      </div>
      <h3>
        <External url={doiUrl(c.doi)}>{c.title}</External>
      </h3>
      <HciReading paper={c} />
      <p>{c.text}</p>
      {c.caveat && <p className="ks-caption">{c.caveat}</p>}
      <Fold title={'前后对照 · ' + tests.length + ' 组测试'}>
        {tests.map((m) => {
          const before = m.history.filter((h) => Number(h.day.slice(0, 4)) < c.year).at(-1),
            latest = m.history.at(-1)
          return (
            <div key={m.id} className="ks-row">
              <a data-mm-label={m.test} className="ks-link" href={historyUrl(m)}>
                {m.test} →
              </a>
              <p>
                {before ? before.day + '　' + before.value + ' ' + m.unit : '当年缺测'}　→　
                {latest ? latest.day + '　' + latest.value + ' ' + m.unit : '暂无观测'}
              </p>
              <Evidence ids={[...new Set([...(before?.refs || []), ...(latest?.refs || [])])]} />
            </div>
          )
        })}
        {!tests.length && <p>没有可用于对照的测量。</p>}
        <h3>场景要求</h3>
        {c.thresholds.map((t, i) => (
          <div key={i}>
            <p>
              {t.metric_id} {t.operator} {t.value} {t.unit} ·{' '}
              {t.reference ? '仅作参考' : t.matches_protocol ? '需核对协议' : '协议未匹配，结论未知'}
            </p>
            <p className="ks-caption">
              {t.rationale} {t.measured_under}
            </p>
          </div>
        ))}
        {!c.thresholds.length && <p>尚未给出可核对的阈值，能否满足原任务仍未知。</p>}
      </Fold>
      <Fold title="论文原句">
        {c.quotes.map((e, i) => (
          <div key={i}>
            第 {e.page} 页<blockquote>{e.quote}</blockquote>
          </div>
        ))}
      </Fold>
    </div>
  )
}
