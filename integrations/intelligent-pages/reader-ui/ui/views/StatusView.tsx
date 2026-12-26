// Adapted from IntelligentOS-APP agentos/ui/views/StatusView.tsx (MIT).
import { labels, number } from '../../shared/catalog.js'
import { useReaderHost } from '../../host'
import { stats } from '../client/data'
import type { Attributes } from '../client/types'
import { Section } from '../components/Section'
import { DeliveryHealthPanel } from '../components/status/DeliveryHealth'
import { FactReview } from '../components/status/FactReview'
import { readQuery, warmQueries } from '../runtime/client-query'
import { useReaderNavigation } from '../runtime/client-router'
import '../components/status/status.css'

const kinds: Record<string,string> = { ...labels, inspiration: '灵感' }
const states: Record<string,string> = {
  accepted:'已通过', empty:'无新增材料', pending:'编选中', failed:'编选失败', interrupted:'调用中断',
  rejected:'引用或结构未通过', no_pick:'本批没有入选题', quota:'额度或冷却限制', busy:'日报优先，暂缓编选',
  no_auth:'未配置模型', bad_batch:'通过版损坏',
}
const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 ? number(value) : '—'
const total = (values: unknown) => {
  const nums = Object.values(values || {})
  return nums.length && nums.every(n => Number.isSafeInteger(n) && Number(n) >= 0)
    ? count(nums.reduce<number>((n, v) => n + Number(v), 0)) : '—'
}
const date = (value: unknown) => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? value : ''
function Shelves({ rows, dates }: { rows: Attributes; dates?: boolean }) {
  return <section className="statusShelves">
    {Object.entries(rows).filter(([k]) => Object.hasOwn(kinds,k)).map(([k,v]) =>
      <a key={k} data-mm-label={kinds[k]} href={k === 'novelty' ? '/novelty' : '/library/' + k}>
        {kinds[k]}<span>{dates ? date(v) || '暂无日期' : count(v) + ' ↗'}</span>
      </a>)}
  </section>
}
function Innovation({ index }: { index?: Attributes }) {
  const run = readQuery<Attributes | null>('columnStatus.innovation')
  const version = run && typeof index?.versions?.[run.day] === 'string' ? index.versions[run.day] : ''
  const skipped = Array.isArray(index?.skipped) ? index.skipped.map(date).filter(Boolean).slice(0,32) : []
  return <div className="notice">
    <a data-mm-label="创新侧写" href="/library/innovation">创新侧写 ↗</a>
    {'　'}{run ? run.day + ' 采集 · ' + (Object.hasOwn(states,run.state) ? states[run.state] : '状态待核') : '暂无编选记录'}
    {version && version === run?.version ? ' · ' + count(run?.count) + ' 题已入站'
      : date(index?.latest) ? ' · 最近收录 ' + date(index?.latest) : ' · 暂无收录'}
    {run && <p>候选 {count(run.inputs)} 份 · 模型调用 {count(run.calls)} 次 · 通过版 {run.version || '无'} · 当日收录版 {version || '无'}</p>}
    {skipped.length > 0 && <p>未通过原件校验的批次　{skipped.join('、')}</p>}
  </div>
}
function Discovery() {
  const result = readQuery<{ items: Attributes[]; total_count: number }>('columnSocial.problems',[null,null])
  const list = result.items?.filter(row => row.valid && row.current_question) || []
  return <section aria-label="主动问题回查">
    <h2>主动问题回查</h2>
    {list.length === 0 && <p className="muted">当前资料中没有可回查的问题。</p>}
    {list.slice(0,6).map(item => <a key={item.problem_id} href={'/discovery/' + encodeURIComponent(item.problem_id)}
      className="row" data-mm-label={item.current_question}>
      <div className="meta">{[item.status_label,item.decision_label,item.next_review && '复查 · ' + item.next_review].filter(Boolean).join('　')}</div>
      <h3>{item.current_question}</h3>
    </a>)}
    <a data-mm-label="查看全部主动问题" href="/discovery">查看全部主动问题{result.total_count ? ' · ' + count(result.total_count) : ''} →</a>
  </section>
}

export default function StatusView() {
  const nav = useReaderNavigation()
  const { sourceSelector } = useReaderHost()
  const week = new URLSearchParams(nav.search).get('week') || ''
  warmQueries([['data.stats'], ['columnStatus.innovation'], ['columnStatus.audit',[week]], ['columnSocial.problems',[null,null]]])
  const s = stats()
  const checked = s.integrity
  const generated = typeof s.generated === 'string' && date(s.generated.slice(0,10)) ? s.generated.slice(0,16).replace('T',' ') : ''
  const available = !!generated || Number.isSafeInteger(s.items) || Object.keys(s.counts || {}).length > 0
  return <Section kind="archive">
    <div className="narrow readerStatus">
      <div className="crumb">
        <button type="button" data-reader-back data-mm-label={nav.returnLabel || '返回'} onClick={() => nav.goBack()}>← {nav.returnLabel || '返回'}</button>
        {sourceSelector}
        <button type="button" data-mm-label="重新读取收录信息" onClick={() => nav.refresh()}>重新读取</button>
      </div>
      <div className="eyebrow">私人资料 · 仅限本机</div>
      <h1>收录与更新</h1>
      <a data-mm-label="运行日历 · 查看每日耗时、用量与缺报" href="/runs">运行日历 · 查看每日耗时、用量与缺报 →</a>
      {available ? <p className="intro">{generated && '本版生成于 ' + generated + '。'}共 {count(s.items)} 条阅读记录，
        {count(s.relations)} 处关联，包含自动匹配。</p>
        : <div className="notice">当前目录没有可用的阅读索引。{s.localOnly && <a href="/library/report?view=local">查看本地原稿 →</a>}</div>}
      {checked && typeof checked === 'object' && <div className="notice">
        <b>本版引用核对记录</b>
        <p>{count(checked.thread_links)} 条主线引用、{total(checked.cards)} 组报告与卡片的对应关系、{total(checked.originals)} 份本地原件。</p>
        {checked.cards?.snapshot > 0 && <p>其中 {count(checked.cards.snapshot)} 处引用保留了出报时的技术卡，后续深读曾更新或移除这些内容。</p>}
        打开原件时会再次核对文件摘要。这里只核对出处和版本，材料中的说法仍需查证。
      </div>}
      <nav className="sourceActions" aria-label="查看相关记录">
        <a data-mm-label="看各阶段进度与重复分析回放" href="/research?view=methods">看各阶段进度与重复分析回放 →</a>
        <a data-mm-label="我的判断如何影响下一轮" href="/decisions">我的判断如何影响下一轮 →</a>
        <a data-mm-label="核对采集设置与执行结果" href="/decisions?group=source">核对采集设置与执行结果 →</a>
      </nav>
      <Innovation index={s.innovation} />
      <DeliveryHealthPanel health={s.delivery_health} />
      <FactReview week={week} />
      <Discovery />
      {available && <>
        <h2>最近收录</h2>
        <p className="muted">下表是各栏目最近可见的材料日期。收到部分新卡并不代表全天采集、编辑或日报已完成。</p>
        <Shelves dates rows={{topic:s.edition,report:s.reports,fresh:s.pitches,digest:s.dialogue,need:s.needs,
          opportunity:s.opportunity,...s.feeds}}/>
        <h2>全部内容</h2>
        <Shelves rows={s.counts || {}}/>
        <p className="muted">同一份原件可能出现在多个栏目。编辑选读、同一原件和关键词候选分开标记，不能按关联数推断证据强弱。书摘仅供个人对读。</p>
      </>}
    </div>
  </Section>
}
