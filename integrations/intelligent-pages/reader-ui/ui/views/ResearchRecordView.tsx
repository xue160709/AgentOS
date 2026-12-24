import { href, route } from '../../shared/catalog.js'
import { dailyEntries, judgment, question } from '../client/research'
import type { Attributes, DailyEntry } from '../client/types'
import { Prose } from '../components/Article'
import { ReaderTools, Save } from '../components/DeskTools'
import { eventKindNames, Fold, Issues, stateName, time, Title } from '../components/ResearchParts'
import { Section } from '../components/Section'
import { dateKey, iso, localDay } from '../model/research/records-shared'
import { warmQueries, type QueryRequest } from '../runtime/client-query'
import { useReaderNavigation } from '../runtime/client-router'

const dailyId = /^B-(\d{4}-\d\d-\d\d)-\d{1,5}$/
const entryURL = (entry: string) => '/research/' + encodeURIComponent(entry)
const judgmentURL = (entry: string, id: string, v?: number) =>
  href('/research/judgment-' + encodeURIComponent(id), { v, entry })
const questionURL = (entry: string, id: string) => href('/research/' + encodeURIComponent(id), { entry })
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

function QuestionLinks({ entry }: { entry: DailyEntry }) {
  return <>
    <Title title="由这条情报提出的问题" small />
    {entry.questions.length ? <>
      <p className="r-quiet">这里展示当前进度，后续结果不倒填到当期分析。</p>
      {entry.questions.map(q => <a key={q.id} data-mm-label={q.title || q.id}
        className="r-row" href={questionURL(entry.id, q.id)}>
        <span className="r-meta">{stateName(q.status)} · {q.day || q.since}</span>
        <strong>{q.title || q.id} ↗</strong>
      </a>)}
    </> : <p className="r-quiet">此条暂未关联待查问题。</p>}
  </>
}

function JudgmentLinks({ entry }: { entry: DailyEntry }) {
  const calls: QueryRequest[] = entry.claims.map(c => ['research.judgment', [c.id, c.version, entry.id]])
  if (calls.length) warmQueries(calls)
  return <>
    <Title title="当时引用的判断" small />
    {entry.claims.length ? entry.claims.map(c => {
      const then = judgment(c.id, c.version, entry.id)
      return <div key={c.id + ':' + c.version}>
        {then?.record ? <a data-mm-label={'判断第 ' + then.version + ' 版'} className="r-row"
          href={judgmentURL(entry.id, c.id, c.version)}>
          <span className="r-meta">第 {then.version} 版 · {stateName(then.record.lifecycle)}</span>
          <strong>{then.record.headline || then.record.statement} ↗</strong>
        </a> : <p className="r-quiet">当时引用的判断版本已不可用。</p>}
        {c.now?.version && c.now.version !== then?.version &&
          <a data-mm-label={'查看最新第' + c.now.version + '版'} className="r-inline"
            href={judgmentURL(entry.id, c.id)}>查看最新第 {c.now.version} 版 →</a>}
      </div>
    }) : <p className="r-quiet">当时没有可核对的判断版本。</p>}
  </>
}

function BriefEntry({ entry, day, entries }: { entry: DailyEntry; day: string; entries: DailyEntry[] }) {
  const others = entries.filter(item => item.id !== entry.id)
  const record = { id: entry.id, title: entry.title, url: entryURL(entry.id), grp: '情报日报', day }
  const researchLinks = new Map<string,string>()
  for (const claim of entry.claims) {
    const url = judgmentURL(entry.id, claim.id, claim.now?.version ? undefined : claim.version)
    researchLinks.set('/read/judgment-' + claim.id, url)
    researchLinks.set('/research/judgment-' + claim.id, url)
  }
  for (const q of entry.questions) researchLinks.set('/research/' + q.id, questionURL(entry.id, q.id))
  return <div className="r-cover">
    <article className="r-feature">
      <div className="r-kicker">{entry.section}<span>{day}　情报第 {entry.id.split('-').at(-1)} 条</span></div>
      <h1>{entry.title}</h1>
      <Save full item={record} />
      <p className="r-quiet">这里保留当期分析。文中的判断名称指向当前档案，旁边列出当时引用的版本。</p>
      <ReaderTools item={record} source={entry.text}>
        <div className="r-prose"><Prose report md={entry.text} researchLinks={researchLinks} /></div>
      </ReaderTools>
      <a className="r-inline" data-mm-label="回到日报原文" href={route(entry.report) + '#' + entry.id}>回到日报原文这一条 →</a>
      <div className="r-bottom"><QuestionLinks entry={entry} /></div>
    </article>
    <aside className="r-rail">
      <JudgmentLinks entry={entry}/>
      {!!others.length && <section className="r-index-side">
        <Title title="同一期继续读" small link={route(entry.report)} action="情报原稿"/>
        {others.map(row => <a key={row.id} className="r-row" href={entryURL(row.id)} data-mm-label={row.title}>
          <span className="r-meta">{row.section} · 第 {row.id.split('-').at(-1)} 条</span>
          <strong>{row.title} ↗</strong>
        </a>)}
      </section>}
    </aside>
  </div>
}

function Judgment({ entry, id, version }: { entry: DailyEntry; id: string; version?: string }) {
  const requested = version == null ? null : /^[1-9]\d{0,7}$/.test(version) ? Number(version) : 0
  const linked = entry.claims.find(c => c.id === id &&
    (requested === null || c.version === requested || c.now?.version === requested))
  if (!linked || requested === 0) {
    return <p className="notice">该判断版本不属于这条情报。</p>
  }
  const row = judgment(id, requested, entry.id)
  if (!row?.record) return <p className="notice">当前项目未找到可核对的判断版本。</p>
  const r = row.record
  const latest = linked.now?.version
  const historical = latest && row.version < latest
  const pinned = linked.version === row.version
  const then = pinned ? null : judgment(id, linked.version, entry.id)
  const title = r.headline || r.statement || id
  const conditions: [string, unknown][] = [
    ['支持条件', r.support_conditions], ['反例条件', r.counter_conditions],
    ['其他可能解释', r.alternatives], ['适用限制', r.limits],
  ]
  return <div className="r-cover">
    <article className="r-feature">
      <div className="r-kicker">{stateName(r.lifecycle)}{r.revision?.outcome && ' · ' + stateName(r.revision.outcome)}
        <span>{localDay(row.saved_at)}　{time(row.saved_at)}　v{row.version}</span></div>
      {historical && <p className="r-warning">正在读历史版本。此版为当时引用的判断。</p>}
      <h1>{title}</h1>
      {title !== r.statement && <p className="r-lead">{r.statement}</p>}
      <div className="r-change"><strong>第 {row.version} 版</strong><span>{pinned ? '当时引用' : '当前判断'}</span></div>
      {then?.record?.statement && then.record.statement !== r.statement && <div className="r-before">
        <b>对照当时引用的第 {then.version} 版</b>
        <p>{then.record.statement}</p>
      </div>}
      {!!text(r.scope?.conditions) && <Fold title="适用条件"><p>{r.scope.conditions}</p></Fold>}
      {!!text(r.revision?.after) && <div className="r-action"><b>本轮复查</b><p>{r.revision.after}</p></div>}
      {!!text(r.revision?.reason) && <Fold title="查看复核理由"><p>{r.revision.reason}</p></Fold>}
      {conditions.map(([name, values]) => {
        if (!Array.isArray(values) || !values.length) return null
        const rows = values.map(value => text(value?.text) || text(value)).filter(Boolean)
        return rows.length ? <Fold key={name} title={name} count={rows.length}>
          <ul>{rows.map((value, index) => <li key={index}>{value}</li>)}</ul>
        </Fold> : null
      })}
    </article>
    <aside className="r-rail">
      <Title title="版本对照" small />
      <a data-mm-label="查看当时引用的判断" className="r-row" aria-current={pinned ? 'page' : undefined}
        href={judgmentURL(entry.id, id, linked.version)}>当时引用 · 第 {linked.version} 版</a>
      {latest && latest !== linked.version &&
        <a data-mm-label={'查看最新第' + latest + '版'} className="r-row" aria-current={row.version === latest ? 'page' : undefined}
          href={judgmentURL(entry.id, id)}>查看最新第 {latest} 版 →</a>}
      {!latest && <p className="r-quiet">当前版本不可用。</p>}
      <QuestionLinks entry={entry} />
    </aside>
  </div>
}

function Question({ entry, id }: { entry: DailyEntry; id: string }) {
  if (!entry.questions.some(item => item.id === id)) return <p className="notice">该问题不属于这条情报。</p>
  const row = question(id, entry.id)
  if (!row) return <p className="notice">当前项目未找到可核对的问题记录。</p>
  const events: Attributes[] = Array.isArray(row.events) ? row.events : []
  const facets: Attributes[] = Array.isArray(row.facets) ? row.facets : []
  const source = text(row.sourceRequirement) || text(row.condition?.source_requirement) || text(row.condition)
  const subject = text(row.subject) || text(row.condition?.subject)
  return <div className="r-cover">
    <article className="r-feature">
      <div className="r-kicker">{stateName(row.status)}<span>{row.id} · {row.since} 登记{row.round > 1 && ' · 第 ' + row.round + ' 轮'}</span></div>
      <h1>{row.title}</h1>
      {row.originalQuestion && row.originalQuestion !== row.title && <Fold title="问题登记时的表述"><p>{row.originalQuestion}</p></Fold>}
      {row.outcome && <p className="r-quiet">当前结果　{stateName(row.outcome)}</p>}
      {['paused','stopped','closed','expired','withdrawn'].includes(row.status) &&
        <p className="r-warning">当前状态为「{stateName(row.status)}」。到期、暂停、停止或结案归档不计作已回答。</p>}
      {row.status === 'negative' && <p className="r-warning">当前问题已记为「负结果」，不代表正向证实。</p>}
      {row.remaining && <div className="r-action"><b>还需核对</b><p>{row.remaining}</p></div>}
      {!!facets.length && <Fold title="问题分项" count={facets.length}>
        {facets.map(f => <div className="r-row" key={f.id}><b>{f.id} · {stateName(f.status)}</b>
          <p>{f.text}</p>{f.remaining && <p className="r-quiet">{f.remaining}</p>}</div>)}
      </Fold>}
      <Title title="每次查到了什么" small/>
      {!events.length && <p className="r-quiet">尚未收录进展回执。</p>}
      <ol className="r-timeline">{events.map((event,i) =>
        <li key={i} id={'receipt-' + (i + 1)}>
          <div className="r-meta"><strong className="r-tag">
            {eventKindNames[event.kind] || (event.kind === 'open' ? '登记' : '进展回执')}
          </strong>{event.day || localDay(event.at)} · {time(event.at)}　{stateName(event.status)}
            {event.outcome && <span>{stateName(event.outcome)}</span>}
            {event.availableDate && <span>来源可得日 {event.availableDate}</span>}
            {event.factDate && <span>事实日 {event.factDate}</span>}
            {event.round > 1 && <span>第 {event.round} 轮</span>}
            {!!event.facetIds?.length && <span>分项　{event.facetIds.join('、')}</span>}
            {event.sources > 0 && <span>提及 {event.sources} 条陈述</span>}
            {event.evidenceCount > 0 && <span>补漏原件 {event.evidenceCount} 处</span>}
          </div>
          <p>{event.note || '该次未附说明'}</p>
          {event.remaining && <p className="r-quiet">此次后剩余待查　{event.remaining}</p>}
          {event.applicableScope && <p className="r-quiet">适用范围　{event.applicableScope}</p>}
          {event.responsible && <p className="r-quiet">责任方　{event.responsible}</p>}
        </li>)}</ol>
    </article>
    <aside className="r-rail">
      <Title title="核对条件" small/>
      {subject && <p>{subject}</p>}
      {source && <p>{source}</p>}
      <p className="r-quiet">{row.expires || '未设到期日'}
        {['open','partial'].includes(row.status) && row.expires && row.expires < dateKey() ? ' · 待复核' : ''}</p>
      <JudgmentLinks entry={entry} />
    </aside>
  </div>
}

export default function ResearchRecordView({ id, query }: { id: string; query: Record<string,string> }) {
  const nav = useReaderNavigation()
  const main = dailyId.test(id)
  const origin = main ? id : query.entry || ''
  const day = dailyId.exec(origin)?.[1]
  if (!iso(day)) return <Section kind="research"><p className="notice">请从当日情报进入判断或问题。</p>
    <a data-mm-label="返回日报" href="/library/report" data-reader-back>返回日报</a></Section>
  const entries = dailyEntries(day)
  const entry = entries.find(row => row.id === origin)
  const fallback = main ? href('/', { day }) : entryURL(origin)
  return <Section kind="research" compact>
    <div className="researchDesk r-record">
      <div className="crumb returnBar">
        <button data-reader-back data-mm-label={nav.returnLabel || '返回情报详情'} type="button"
          onClick={() => nav.goBack(fallback)}>← {nav.returnLabel || '返回情报详情'}</button>
        {!main && <a data-mm-label="查看原情报" href={entryURL(origin)}>查看原情报</a>}
        <a data-mm-label="当日选读" href={href('/', { day })}>当日选读</a>
      </div>
      {!entry ? <p className="notice">未找到这条情报的已核版本。请按日期核对当日底稿。</p>
        : main ? <BriefEntry key={entry.id} entry={entry} day={day} entries={entries} />
          : id.startsWith('judgment-') ? <Judgment entry={entry} id={id.slice(9)} version={query.v}/>
          : <Question entry={entry} id={id}/>}
      <div className="handLinks">
        <a data-mm-label="当日运行" href={href('/runs', { day })}>当日运行</a>
        <a data-mm-label="核对交付" href={href('/research', { view:'methods', day })}>核对交付</a>
        <a data-mm-label="查看同期全部报告" href={href('/library/report', {day})}>查看同期全部报告</a>
      </div>
      {main && <Issues day={day} full/>}
    </div>
  </Section>
}
