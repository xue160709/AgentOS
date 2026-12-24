import type { Attributes } from '../../client/types'
const titles: Record<string, string> = {
  collect: '列表采集',
  jev: 'Jev 初筛',
  bodies: '正文获取',
  analysis: '综合分析',
  ontology: '轻读入库',
  maintenance: '知识维护',
  views: '专题日报',
  signal: '信号复查',
  judgment: '判断复查',
  daily: '情报与主线',
  wiki: '知识页',
  rss: 'RSS',
  websearch: '网页搜索',
  arxiv: 'arXiv',
  github_trending: 'GitHub 趋势',
  producthunt: 'Product Hunt',
  opencli: 'OpenCLI',
  xiaohongshu: '小红书',
  twitter: 'X / Twitter',
  reddit: 'Reddit',
  hackernews: 'Hacker News',
  article_body: '网页正文',
  paper_full_text: '论文全文',
  repo_readme: '仓库 README',
  social_post: '其他社交帖',
  directory_links: '目录链接',
  'body.browser': '浏览器',
  'body.http': 'HTTP',
  'body.pdf': 'PDF',
  complete: '完成',
  completed: '完成',
  partial: '部分完成',
  needs_review: '待核对',
  failed: '失败',
  blocked: '受阻',
  zero: '无任务',
  not_run: '未运行',
  running: '运行中',
  pending: '等待',
  ready: '可用',
  dropped: '剔除',
  non_content: '非正文',
  links_only: '仅链接',
  pending_budget: '暂缓',
  ok: '成功',
  our_bug: '采集异常',
  rejected: '被拒',
  empty: '空结果',
  stale: '未更新',
  skipped: '跳过',
  budget_paused: '预算暂停',
  fetch: '待取正文',
  pending_source: '待补来源',
  analyze: '直接分析',
  pending_retry: '待重试',
  skip: '跳过',
  follow_links: '追踪链接',
  listing_unavailable: '列表不可用',
  site_paused: '站点暂停',
  unexpected_format: '返回格式异常',
  other: '其他',
  timeout: '超时',
  network: '网络异常',
  page_not_ready: '页面未就绪',
  risk_control: '风控',
  social_site_blocked: '站点停抓',
  social_site_limit: '站点额度',
  social_adapter_CommandFailed: '抓取命令失败',
  social_original_post_unavailable: '原帖不可用',
  pdf_too_large: 'PDF 过大',
  pdf_needs_ocr: '需要 OCR',
  body_exception_Error: '正文处理异常',
  body_blocked: '访问受阻',
  site_blocked: '站点受阻',
  body_empty: '正文为空',
  body_low_quality: '质量不足',
  body_non_content: '非正文',
  links_only_post: '仅含链接',
  readme_unavailable: 'README 不可用',
  calls: '调用',
  sent: '发送',
  cached: '缓存',
  deferred: '暂缓',
}
export const label = (k = '') => titles[k] || k
const tone = (k: string) =>
  ['failed', 'blocked', 'rejected', 'our_bug'].includes(k)
    ? 'bad'
    : ['ready', 'complete', 'completed', 'ok', 'calls', 'sent', 'cached'].includes(k)
      ? 'good'
      : ['zero', 'not_run', 'non_content', 'links_only', 'empty', 'stale'].includes(k)
        ? 'quiet'
        : 'warn'
const describe = (obj: Attributes) =>
  Object.entries(obj || {})
    .map(([k, n]) => label(k.split(':').at(-1)) + ' ' + n)
    .join(' · ')
const stages = (d: Attributes) => Object.fromEntries([...(d.front || []), ...d.stages])
const rowName = (k: string) =>
  k.startsWith('body.social.')
    ? '正文 · ' + label(k.split('.').at(-1))
    : k.startsWith('opencli.')
      ? '列表 · ' + label(k.split('.').at(-1))
      : label(k)

export default function Flow({ day }: { day: Attributes }) {
  const { sources = {}, bodyGroups = {}, modules = {}, blocked_sites = [], paused_sites = [] } = day
  const sites = [
    ...new Set([...blocked_sites, ...paused_sites, ...Object.keys(sources), ...Object.keys(bodyGroups)]),
  ]
  const issues = (k: string) =>
    blocked_sites.includes(k) ||
    paused_sites.includes(k) ||
    sources[k]?.our_bug ||
    sources[k]?.rejected ||
    bodyGroups[k]?.counts.failed
  sites.sort((a, b) => Number(!!issues(b)) - Number(!!issues(a)))
  const collectors = {
    ...day.collectors,
    ...Object.fromEntries(Object.entries<Attributes>(modules).map(([k, v]) => [k, v.status])),
  }
  return (
    <section id="flow">
      <h2>采集与正文</h2>
      <div className="run-sites">
        <div className="run-site-head">
          <small>来源或类型</small>
          <small>列表任务</small>
          <small>正文结果</small>
        </div>
        {sites.map((k) => {
          const body = bodyGroups[k],
            source = sources[k]
          return (
            <div key={k}>
              <b>
                {label(k)}
                {blocked_sites.includes(k) ? <em>停抓</em> : paused_sites.includes(k) ? <em>暂停</em> : null}
              </b>
              <div>
                <Counts values={source} />
                <small>{describe(day.sourceReasons?.[k])}</small>
              </div>
              <div>
                <Counts values={body?.counts} />
                <small>{describe(body?.reasons)}</small>
              </div>
            </div>
          )
        })}
      </div>
      {!sites.length && <p>未记录来源明细。</p>}
      <p>列表按任务计，正文按最终清单计。网页、论文和仓库正文按类型汇总。横线表示没有对应记录。</p>
      <details>
        <summary data-mm-label="采集模块与执行通道">采集模块与执行通道</summary>
        {Object.entries<string>(collectors).map(([k, v]) => (
          <div className="run-line" key={k}>
            <b>{label(k)}</b>
            <span className={tone(v)}>
              {label(v)}　
              {modules[k]?.fetched != null
                ? '抓取 ' + modules[k].fetched + ' · 新增 ' + (modules[k].new_items ?? '—')
                : ''}
            </span>
          </div>
        ))}
        {Object.entries<Attributes>(day.lanes || {}).map(([k, v]) => (
          <div className="run-line" key={k}>
            <b>{rowName(k)}</b>
            <span>{describe(v) || '—'}</span>
          </div>
        ))}
      </details>
      <h2>流程进度</h2>
      <div className="run-steps">
        {Object.entries(stages(day)).map(([k, v]) => (
          <div key={k}>
            {label(k)}
            <b className={tone(v)}>{label(v)}</b>
          </div>
        ))}
      </div>
      {day.jevCounts && <p>Jev 初筛　{describe(day.jevCounts)}</p>}
    </section>
  )
}

function Counts({ values }: { values: Attributes }) {
  if (!values) return <small>—</small>
  return (
    <div className="run-counts">
      {Object.entries(values).map(([k, n]) => (
        <span className={tone(k)} key={k}>
          {label(k)} {n}
        </span>
      ))}
    </div>
  )
}
