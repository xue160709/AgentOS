import type { Attributes, Params } from '../client/types'
import { ArrowRight } from 'lucide-react'
import { href } from '../../shared/catalog.js'
import { dailyRun, libraryDays, experiment, readerExperiment, linkExperiment } from '../client/research'
import { dateKey, iso, localDay } from '../model/research/records-shared'
import { warmQueries } from '../runtime/client-query'
import { useReaderNavigation } from '../runtime/client-router'
import { Issues, Title, Fold, time, num, briefDate, hub } from './ResearchParts'
import { ReadCost } from './Scenario'

const names: Record<string, string> = {
  ontology: '轻读与入库',
  maintenance: '知识维护',
  views: '三个专题',
  signal: '信号复查',
  judgment: '判断复查',
  daily: '情报与主线',
  wiki: '知识页',
}
const roles: Record<string, string> = {
  tech: '技术摘要',
  needs: '需求摘要',
  product: '产品摘要',
  history: '七日查重',
  personal: '个人备料',
}
const percent = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) + '%' : '—')
const compared = (base: number, newSize: number) =>
  base === newSize ? '相同' : (base > newSize ? '少 ' : '多 ') + percent(Math.abs(newSize - base), base)
function Timeline({ day, info }: { day: string; info: Attributes }) {
  const flow = Array.isArray(info?.flow) ? info.flow : []
  const steps = [{ key: 'start', at: info?.start, status: info?.start ? 'complete' : '' }, ...flow]
  const label = (s: string) =>
    ({ complete: '完成', completed: '完成', partial: '部分完成', pending: '待完成', failed: '失败', blocked: '受阻', skipped: '跳过', running: '执行中' })[
      s
    ] || '无回执'
  const deadline = info?.deadline
  const miss = Array.isArray(deadline?.missing) ? deadline.missing : null
  return (
    <>
      <Title title="从采集到交付" link={'/runs?day=' + day} action="运行日历" />
      {steps.some((s) => s.at || s.status) ? (
        <ol className="r-run">
          {steps.map(({ key, at, status }) => (
            <li key={key} className={status === 'complete' ? 'done' : ''}>
              <b>{key === 'start' ? '开始采集' : names[key] || key}</b>
              <span>
                {localDay(at)
                  ? (status === 'complete' || status === 'completed' ? '' : label(status) + ' · ') +
                    (day === localDay(at) ? '' : briefDate(localDay(at)) + ' ') + time(at)
                  : label(status)}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="r-quiet">缺少该日运行记录。</p>
      )}
      {info?.invalidDeadline && <p className="r-warning">晨检回执的日期、时间或缺报名单不完整，无法确认当时交付情况。</p>}
      {miss && (
        <div className={'r-deadline' + (miss.length ? ' late' : '')}>
          <b>{time(deadline.checked_at) || '截止'} 检查</b>
          <span>
            {miss.length ? '检查时尚缺' + miss.join('、') + '。' : '当时四份日报都已交付。'}
            {deadline.stuck?.stage && names[deadline.stuck.stage]
              ? '当时停在' + names[deadline.stuck.stage] + '。'
              : ''}
          </span>
        </div>
      )}
      <p className="r-quiet">
        以上海时间列出各阶段最近一次完成时刻。并行环节和重试可能重叠。下方按当前交付版本核对，保留早间检查的历史结果。
      </p>
      <Issues day={day} full checking />
    </>
  )
}
function Heatmap({ runs }: { runs: Attributes[] }) {
  const versions = new Set()
  const days = Array.from(
    new Set(
      runs.flatMap((r) => [...Object.keys(r.roles.history?.inputs || {}), ...(r.roles.history?.missing || [])]),
    ),
  ).sort()
  if (!days.length) return null
  return (
    <div className="r-matrix">
      <div className="r-table-scroll" role="region" aria-label="各次查重所用旧稿" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>备料日期</th>
              {days.map((d) => (
                <th key={d}>{briefDate(d)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runs.map((r, i) => {
              const h = r.roles.history
              return (
                <tr key={i}>
                  <th scope="row">
                    {briefDate(r.day)}{' '}
                    {r.status === 'failed' ? '未完成' : runs[i - 1]?.day === r.day ? '重试' : ''}
                  </th>
                  {days.map((day) => {
                    const hash = h?.inputs?.[day]
                    const key = day + ':' + hash
                    const name = hash
                      ? versions.has(key)
                        ? '复用'
                        : '首读'
                      : h?.missing?.includes(day)
                        ? '缺稿'
                        : '范围外'
                    if (hash) versions.add(key)
                    return (
                      <td key={day} data-use={name} title={day + ' · ' + name}>
                        <span aria-label={name}>
                          {name === '范围外' ? '' : name === '缺稿' ? '—' : name === '首读' ? '首' : '复'}
                        </span>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="r-quiet">
        横列是旧稿日期。深绿为首次解析，浅绿为相同日期与全文指纹再次出现，横线表示窗口内缺稿。表中只模拟解析复用，原任务照常运行。
      </p>
    </div>
  )
}
function BytesChart({ history: h }: { history: Attributes }) {
  const rows = [
    ['旧助手交回', h.returned_bytes],
    ['标题与事实首句', h.event_bytes],
    ['含首句及尾节', h.packet_bytes],
    ['仅标题索引', h.short_bytes],
  ]
  return (
    <div className="r-chart r-benchmark">
      <b>同一批任务，文本有多长？</b>
      {rows.map(([label, value]) => (
        <div className="r-bar" key={label}>
          <span>{label}</span>
          <div>
            <i style={{ width: percent(value, Math.max(...rows.map((x) => x[1]))) }} />
          </div>
          <b>{num(value)} B</b>
        </div>
      ))}
      <p className="r-quiet">
        按 UTF-8 字节计算。七日原稿共 {num(h.source_bytes)} B，属于另一个环节。首句版覆盖 {h.matched_event_ids}/
        {h.ids} 个正文编号，有 {h.event_smaller}/{h.n} 次比原助手交回的文字短。
      </p>
    </div>
  )
}
function RelayMeasure({ data }: { data: Attributes }) {
  const r = data?.relay
  if (!r?.all?.calls) return null
  const { all: a, per_run: one, completed: done, views, excluded, flows } = r
  const who: Record<string, string> = { ...roles, draft: '条目起草' }
  const scopes = { within: '单次内', retry: '同日重试', prior: '跨日' }
  const samples = [
    ['每次独立复用', one],
    ['跨批复用，含重试', a],
    ['跨批复用，只看成功', done],
    ['只看三个专题备料', views],
  ]
  return (
    <section className="r-experiment" id="relay">
      <div className="r-head">
        <div>
          <div className="r-kicker">
            离线还原 · {data.start} 至 {data.end}
          </div>
          <h2>哪几个人在反复读同一段？</h2>
          <p>
            对照专题摘要、七日查重和条目起草的读取记录。只有请求参数和返回文字都相同，才让多位研究员共用一份材料。共{' '}
            {a.calls} 次读取，按原次序逐条还原，内容全部一致。
          </p>
        </div>
        <div className="r-number">
          <strong>{compared(one.plain, one.packed)}</strong>
          <span>单次内共享 · 材料包字节</span>
        </div>
      </div>
      <div className="r-repeats">
        {Object.entries(scopes).map(([id, label]) => (
          <section key={id}>
            <h3>
              {label}
              <b>{r.repeats[id] || 0} 次</b>
            </h3>
            {flows
              .filter((f: Attributes) => f.scope === id)
              .map((f: Attributes) => (
                <p key={f.source + f.target}>
                  <span>
                    {who[f.source]} → {who[f.target]}
                  </span>
                  <b>{f.n}</b>
                </p>
              ))}
            {!r.repeats[id] && <p>没有相同调用</p>}
          </section>
        ))}
      </div>
      <p className="r-quiet">
        每次重复归到上一次相同读取，箭头表示先后。失败后整批重试也会重复读取，因此单列。不同研究员仍要各自看材料，模型上下文没有因此缩短。
      </p>
      <div className="r-table-scroll" role="region" tabIndex={0} aria-label="材料包原样还原对比">
        <table>
          <thead>
            <tr>
              <th>复用范围</th>
              <th>读取 → 唯一</th>
              <th>原包 B</th>
              <th>共享包 B</th>
              <th>字节变化</th>
              <th>双方均 gzip 后</th>
            </tr>
          </thead>
          <tbody>
            {samples
              .filter(([, s]) => s)
              .map(([name, s]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>
                    {s.calls} → {s.unique}
                  </td>
                  <td>{num(s.plain)}</td>
                  <td>{num(s.packed)}</td>
                  <td>{compared(s.plain, s.packed)}</td>
                  <td>{compared(s.gzip_plain, s.gzip_packed)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <Fold title="哪些读取可以纳入">
        <p>
          只核对指定子任务的 Read
          调用和对应返回，逐次匹配父任务及工具编号。限日报、原件和来源页。排除个人备料、其他工具，另有{' '}
          {excluded.truncated || 0} 次截断、{excluded.other_path || 0} 次范围外、
          {excluded.unmatched_or_other_format || 0} 次未配对或格式不符。
        </p>
        <p>
          左列原包用 JSON
          依次保存各次返回的文字。共享包只存唯一文字和顺序索引，计入索引开销，再逐项解包核对。每次独立打包会多几组括号。压缩列对两边同时使用
          gzip。只保存汇总，不写入原文。结果反映离线打包空间，未改动实际传输或模型调用。
        </p>
      </Fold>
    </section>
  )
}
function ViewPrep({ data }: { data: Attributes }) {
  if (!data?.views) return null
  const rows = Object.entries<Attributes>(data.views).filter(([, r]) => r.n)
  if (!rows.length) return null
  const sum = (k: string) => rows.reduce((total, [, r]) => total + r[k], 0)
  return (
    <Fold title="可以直接取消三个专题摘要吗？">
      <p>
        对照本机对应日期的专题稿。技术、需求保留全稿。产品先读导语、正文和概况，表格、返榜和统计按需另查。这样交给主笔，文字量合计比历史摘要
        {compared(sum('returned_bytes'), sum('packet_bytes'))}。
      </p>
      <div className="r-table-scroll" tabIndex={0} role="region" aria-label="三个专题备料对照">
        <table>
          <thead>
            <tr>
              <th>专题</th>
              <th>次数 / 不同稿件</th>
              <th>专题全文 B</th>
              <th>直接提取 B</th>
              <th>原助手交回 B</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([key, r]) => (
              <tr key={key}>
                <th scope="row">{roles[key]}</th>
                <td>
                  {r.n} / {r.unique}
                </td>
                <td>{num(r.source_bytes)}</td>
                <td>{num(r.packet_bytes)}</td>
                <td>{num(r.returned_bytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        在有提示指纹的 {sum('matched_prompts')} 次中，提示和对应稿件都相同的记录共 {sum('repeated_tasks')}{' '}
        次。稿件按本机现存版本回放，无法复原当时的全部上下文。直接提取还缺少跨来源的核对和取舍，保留原摘要任务。
      </p>
    </Fold>
  )
}
function Replay({ data }: { data: Attributes }) {
  if (!data?.history?.n) return <p className="r-empty">暂未生成可比回放。网页不会为此启动模型。</p>
  const { observations: runs, history: h, totals, issues } = data
  const { timing: t } = h,
    base = t.independent.median_ms,
    shared = t.shared.median_ms
  const successful = runs.filter((r: Attributes) => r.status === 'completed').length
  const views = ['tech', 'needs', 'product'].reduce((sum, k) => sum + totals[k].tokens, 0)
  const eligible = runs.filter(
    (r: Attributes) => Number.isFinite(r.views_tail_ms) && Number.isFinite(r.history_tail_ms),
  )
  const end = (key: string) => eligible.filter((r: Attributes) => r[key] > 0).length
  const net = h.packet_bytes - h.returned_bytes
  const batches = runs.flatMap((r: Attributes, i: number) => {
    const s = r.roles.history
    if (!(s?.returned_bytes > 0 && s.event_bytes > 0 && s.supplement_bytes >= 0)) return []
    return [
      {
        key: i,
        failed: r.status === 'failed',
        label: briefDate(r.day) + (r.status === 'failed' ? ' 未完成' : runs[i - 1]?.day === r.day ? ' 重试' : ''),
        base: s.returned_bytes,
        events: s.event_bytes,
        extra: s.supplement_bytes,
      },
    ]
  })
  return (
    <section id="reuse" className="r-experiment">
      <div className="r-head">
        <div>
          <div className="r-kicker">
            离线对照 · {data.start} 至 {data.end}
          </div>
          <h2>重复看过的稿子，还要再分析吗？</h2>
          <p>同一批次按顺序重放。每份原稿依然读取、校验，只有日期和全文指纹相同才复用解析结果。</p>
        </div>
        <div className="r-number">
          <strong>{percent(h.hits, h.documents)}</strong>
          <span>
            可免重复解析 · {h.hits} / {h.documents} 份次
          </span>
        </div>
      </div>
      <Heatmap runs={runs} />
      <div className="r-compare">
        <section>
          <div className="r-meta">本机实测 · 整组 {h.n} 次备料</div>
          <h3>
            {base.toFixed(2)} <ArrowRight size={20} /> {shared.toFixed(2)} 毫秒
          </h3>
          <p>
            {t.repeats} 轮交替测试的中位数，缩短 {percent(base - shared, base)}。{t.checks}{' '}
            对结果逐字相同。原稿仍然读盘，省下的只是整理时间。
          </p>
        </section>
        <section>
          <div className="r-meta">原助手交回 → 含首句及尾节的索引</div>
          <h3>
            {net > 0 ? '增加 ' : net < 0 ? '减少 ' : ''}
            {num(Math.abs(net))} 字节
          </h3>
          <p>
            自动整理保留 {h.matched_packet_ids}/{h.ids} 个正文编号和 {h.matched_tail}/{h.tail_count}{' '}
            条尾节文字。覆盖了编号，不代表能代替语义查重。
          </p>
        </section>
      </div>
      <BytesChart history={h} />
      {!!batches.length && <ReadCost rows={batches} />}
      <p className="r-quiet">
        分开补读会重列日期和缺期提示，省略正文分组标题。一次给全和分开补读的总字节会有差异。
      </p>
      <div className="r-action">
        <b>为什么还不能报模型节省比例？</b>
        <p>
          历史上七日查重共记录 {num(totals.history.tokens)} tokens，三个专题备料共 {num(views)}{' '}
          tokens。其中还包含独立核对、思考和写作。线上未撤掉这些任务，尚无实测账单降幅。
        </p>
      </div>
      <ViewPrep data={data} />
      <Fold title="模型与等待时间" count={runs.length + ' 次尝试 · ' + successful + ' 次主流程成功'}>
        <div className="r-table-scroll" tabIndex={0} role="region" aria-label="五类备料历史消耗">
          <table>
            <thead>
              <tr>
                <th>备料</th>
                <th>次数</th>
                <th>历史 tokens</th>
                <th>工具次数</th>
                <th>累计秒</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(roles).map(([key, name]) => {
                const r = totals[key]
                return (
                  <tr key={key}>
                    <th scope="row">{name}</th>
                    <td>{r.n}</td>
                    <td>{num(r.tokens)}</td>
                    <td>{r.tools}</td>
                    <td>{(r.ms / 1000).toFixed(1)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p>
          按原启动时刻估算，七日查重在 {end('history_tail_ms')}/{eligible.length}{' '}
          次单独决定五项备料的结束时间，三个专题合计在 {end('views_tail_ms')}/{eligible.length}{' '}
          次决定。未调整并发排队，也未扣除主笔并行工作。累计秒不能直接从总流程减掉。
        </p>
        <p className="r-quiet">
          子任务的 total_tokens 只代表回执用量，不和主笔账单相加。个人备料只展示合计，不列个人原文。
        </p>
      </Fold>
      <Fold title="样本与校验边界">
        <p>
          {h.documents} 份次来自 {h.unique} 份不同稿件，窗口内另有 {h.gaps} 次缺稿。{h.matched_early}{' '}
          份次可核到当时已存在的同版全文，{h.witnesses.same_body || 0} 份次仅正文相同。旧回执覆盖{' '}
          {h.matched_baseline_ids}/{h.ids} 个当期正文编号，另提到 {h.extra_baseline_ids} 个其他编号，其中{' '}
          {h.outside_window} 个在窗口之前。
        </p>
        <p>
          原日志有 {h.reads} 次读旧稿调用，{h.read_matches}/{h.n} 次备料所读日期与回放一致。{h.prompt_count}{' '}
          份原提示中，提示和文件集合完全重复 {h.identical_prompt_inputs} 次。不能直接跳过整个子任务。
        </p>
        <p>
          独立解析与复用解析的第 90 百分位分别是 {t.independent.p90_ms} 和 {t.shared.p90_ms} 毫秒。{t.repeats} 轮中{' '}
          {t.wins} 轮复用更快。每轮清空索引，复用仅限该轮内部。若文章被修订则重新解析。
        </p>
        <p>
          有 {issues.length} 项日志异常。{runs.length - h.n}{' '}
          次未取得成对输入。日志中的工具输出可能截断，不用于换算计费。这里只读取已保存的本机回放。
        </p>
      </Fold>
    </section>
  )
}
function EvidenceMeasure({ data: r }: { data: Attributes }) {
  if (!r?.independent?.reads?.median || !r?.grouped?.reads?.median) return null
  const { independent: a, grouped: b } = r
  return (
    <section id="source-perf" className="r-experiment">
      <div className="r-head">
        <div>
          <div className="r-kicker">网页已启用 · 按问题合并核读</div>
          <h2>一篇原件里有几条线索，需要读几遍？</h2>
          <p>
            模拟依次查看 {r.questions}{' '}
            条有来源编号的问题。同一问题内，共用一对来源页与原件，逐条核实引文。切换问题后重新读取。
          </p>
        </div>
        <div className="r-number">
          <strong>{compared(a.reads.median, b.reads.median)}</strong>
          <span>文件读取次数</span>
        </div>
      </div>
      <div className="r-table-scroll" tabIndex={0} role="region" aria-label="逐条与合并核读对照">
        <table>
          <thead>
            <tr>
              <th>核对方式</th>
              <th>打开的文件</th>
              <th>读取字节</th>
              <th>中位毫秒</th>
              <th>P90 毫秒</th>
              <th>CPU 中位毫秒</th>
            </tr>
          </thead>
          <tbody>
            {[
              [a, '逐条读取'],
              [b, '同一问题读一次'],
            ].map(([s, title]) => (
              <tr key={title}>
                <th scope="row">{title}</th>
                <td>{num(s.reads.median)}</td>
                <td>{num(s.bytes.median)}</td>
                <td>{s.ms.median}</td>
                <td>{s.ms.p90}</td>
                <td>{s.cpu.median}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        用时{compared(a.ms.median, b.ms.median)}，CPU 用时{compared(a.cpu.median, b.cpu.median)}。{r.repeats}{' '}
        轮交替测试，{r.wins} 轮合并更快。
        {r.citations} 处引用核到 {r.matched} 处，覆盖 {r.covered}{' '}
        条问题。每轮的原件指纹、引文、行号、顺序和未匹配位置全部一致。
      </p>
      <p className="r-quiet">
        计量的是应用读取的文件字节数，物理硬盘流量还受系统缓存影响。回执能定位原句，仍需检查这句话是否足以支持结论。
      </p>
    </section>
  )
}
function LinkMeasure({ data: r }: { data: Attributes }) {
  if (!r) return null
  const { original, siblings } = r.measurements
  return (
    <section id="link-perf" className="r-experiment">
      <div className="r-head">
        <div>
          <div className="r-kicker">网页已启用 · {localDay(r.created_at)} 本机查询对照</div>
          <h2>从一份原件，找出哪些栏目也用过它</h2>
          <p>
            从 {num(r.registrations)} 条登记中逐一反查 {r.paths}{' '}
            份原件。用网站的两条查询，对照有无“按原件路径查栏目”的索引。
          </p>
        </div>
        <div className="r-number">
          <strong>{num(siblings.indexed.rows)} 条</strong>
          <span>联读关联 · 内容和顺序一致</span>
        </div>
      </div>
      <div className="r-table-scroll" tabIndex={0} role="region" aria-label="同批原件的反查总耗时">
        <table>
          <thead>
            <tr>
              <th>查询</th>
              <th>命中原件</th>
              <th>原来合计（毫秒）</th>
              <th>加索引合计（毫秒）</th>
              <th>原来 CPU（毫秒）</th>
              <th>加索引 CPU（毫秒）</th>
            </tr>
          </thead>
          <tbody>
            {[
              [original, '定位原文入口'],
              [siblings, '找同源栏目'],
            ].map(([s, name]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>
                  {s.indexed.matched} / {r.paths}
                </td>
                <td>{s.plain.ms.toFixed(2)}</td>
                <td>{s.indexed.ms.toFixed(2)}</td>
                <td>{s.plain.cpu_ms.toFixed(2)}</td>
                <td>{s.indexed.cpu_ms.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        同源联读共查 {r.paths} 次，累计用时从 {(siblings.plain.ms / 1000).toFixed(2)} 秒降到{' '}
        {siblings.indexed.ms.toFixed(2)} 毫秒。
        {original.indexed.matched < r.paths && (
          <>其中 {r.paths - original.indexed.matched} 份材料没有符合条件的日报原文入口，两种方式都留空。</>
        )}
      </p>
      <p className="r-quiet">
        按原件路径交错分成 {r.groups} 组，轮换先后顺序。每组都和本机阅读库逐项对照。仅在内存副本上切换索引。
        索引在本机占 {(r.index_bytes / 1048576).toFixed(2)} MiB，在内存中建立的中位耗时为{' '}
        {r.median_build_ms.toFixed(2)} 毫秒。
        这里只计算数据库查询，未计后续原件复核、去重、权限过滤和页面渲染。一份材料被多次采用仍只算一份依据。
      </p>
    </section>
  )
}
function TaskSummary({ data }: { data: Attributes }) {
  const history = data?.history
  const views = Object.values<Attributes>(data?.views || {})
  if (
    !history?.n ||
    !views.length ||
    !views.every((v) => Number.isInteger(v.matched_prompts) && Number.isInteger(v.repeated_tasks))
  )
    return null
  const n = views.reduce((a, v) => a + v.matched_prompts, history.prompt_count)
  const repeated = views.reduce((a, v) => a + v.repeated_tasks, history.identical_prompt_inputs)
  if (!(n > 0) || !Number.isSafeInteger(repeated)) return null
  return (
    <div className="r-action">
      <b>能省掉多少次完整分析？</b>
      <p>
        {data.start} 到 {data.end}，核对了 {n} 项专题摘要和七日查重。同类任务里，提示词和对应稿件都相同的有{' '}
        {repeated} 项。
        {repeated
          ? '还要核对当时的其他上下文，才能判断能否整项复用。'
          : '目前保留独立分析，只合并可核对的重复工作。'}
        模型费用和整条流程的净节省仍待验证。
      </p>
    </div>
  )
}
function ReaderMeasure({ data: r }: { data: Attributes }) {
  if (!r) return null
  const { cold: a, warm: b } = r
  return (
    <section className="r-experiment" id="reader-perf">
      <div className="r-head">
        <div>
          <div className="r-kicker">网页已启用 · {localDay(r.created_at)} 本机对照</div>
          <h2>再打开研究档案，可以少算多少？</h2>
          <p>
            同一进程内整理 {num(r.claims)} 条判断、{num(r.pending)} 条问题。交替清空或沿用解析结果，共 {r.repeats}{' '}
            对。每对输出摘要完全相同。
          </p>
        </div>
        <div className="r-number">
          <strong>{compared(a.cpu.median, b.cpu.median)}</strong>
          <span>档案整理 CPU 用时</span>
        </div>
      </div>
      <div className="r-table-scroll" tabIndex={0} role="region" aria-label="研究档案本机测试">
        <table>
          <thead>
            <tr>
              <th>条件</th>
              <th>中位毫秒</th>
              <th>P90 毫秒</th>
              <th>CPU 中位毫秒</th>
              <th>重复利用的文件</th>
            </tr>
          </thead>
          <tbody>
            {[
              [a, '清空缓存'],
              [b, '复用未改档案'],
            ].map(([item, name]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{item.ms.median}</td>
                <td>{item.ms.p90}</td>
                <td>{item.cpu.median}</td>
                <td>{num(item.hits.median)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="r-quiet">
        每次都复核文件状态，原件另做内容校验。缓存文件总大小 {(r.memo / 1048576).toFixed(1)}{' '}
        MiB，解析后的实际内存占用另计。仅测档案整理，未计传输、渲染、模型或整条流水线。
      </p>
    </section>
  )
}
export function Methods({ opts }: { opts: Params }) {
  const nav = useReaderNavigation()
  const days = libraryDays()
  const requested = typeof opts.day === 'string' ? opts.day : ''
  const day = iso(requested) && requested <= dateKey() ? requested : days[0] || dateKey()
  warmQueries([
    ['research.dailyRun', [day]],
    ['research.experiment', []],
    ['research.readerExperiment', []],
    ['research.linkExperiment', []],
    ['research.bulletin', [day]],
  ])
  const info = dailyRun(day),
    archive = experiment(),
    measurement = readerExperiment(),
    links = linkExperiment()
  const hasMeasurements = !!(archive || measurement || links)
  const dates = [...new Set([day, ...days])].sort().reverse()
  return (
    <div className="researchDesk">
      <div className="r-head">
        <div>
          <div className="r-kicker">运行与方法</div>
          <h1>{day === dateKey() ? '今天' : day + ' '}交付了什么？</h1>
          <p>保留每日底稿的核对记录，也检查重复分析花了多少资源。</p>
        </div>
        {hasMeasurements && <a data-mm-label="跳到重复分析实测" href="#resources" className="r-inline">
          跳到重复分析实测 ↓
        </a>}
      </div>
      {requested && requested !== day && (
        <p className="r-warning" role="status">
          指定日期不可用，已显示最近一期。
        </p>
      )}
      <nav className="r-options" aria-label="交付日期">
        <select aria-label="全部交付日期" data-mm-label="全部交付日期" value={day}
          onChange={event => nav.replace(hub('methods', { day:event.target.value }))}>
          {dates.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
        {Array.from(new Set([...days.slice(0, 7), day])).map((d) => {
          const target = hub('methods', { day: d })
          return (
            <a
              data-mm-label={briefDate(d)}
              key={d}
              href={target}
              aria-current={d === day ? 'date' : undefined}
              onClick={(e) => {
                if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                e.preventDefault()
                nav.replace(target)
              }}
            >
              {briefDate(d)}
            </a>
          )
        })}
      </nav>
      <nav className="edition-jumps" aria-label="查阅当天资料">
        <a data-mm-label="回看当日选读" href={href('/', {day})}>当日选读</a>
        <a data-mm-label="当日主线" href={href('/library/thread', {day})}>当日主线</a>
        <a data-mm-label="当日全部报告" href={href('/library/report', {day})}>当日全部报告</a>
      </nav>
      <Timeline info={info} day={day} />
      {hasMeasurements ? <section id="resources" className="r-bottom">
        <Title title="重复分析，究竟省在哪？" />
        <TaskSummary data={archive} />
        <nav className="r-options" aria-label="查看资源实测">
          {measurement && (
            <a data-mm-label="网页整理 · 已启用" href="#reader-perf">
              网页整理 · 已启用 ↓
            </a>
          )}
          {measurement?.evidence && (
            <a data-mm-label="引文核对 · 已启用" href="#source-perf">
              引文核对 · 已启用 ↓
            </a>
          )}
          {links && (
            <a data-mm-label="跨栏目反查 · 已启用" href="#link-perf">
              跨栏目反查 · 已启用 ↓
            </a>
          )}
          {archive?.relay && (
            <a data-mm-label="共用材料 · 离线还原" href="#relay">
              共用材料 · 离线还原 ↓
            </a>
          )}
          {archive?.history?.n > 0 && (
            <a data-mm-label="查重与摘要 · 离线回放" href="#reuse">
              查重与摘要 · 离线回放 ↓
            </a>
          )}
        </nav>
      </section> : <p className="r-quiet">当前资料中没有可核对的重复分析实测记录。</p>}
      <ReaderMeasure data={measurement} />
      <EvidenceMeasure data={measurement?.evidence} />
      <LinkMeasure data={links} />
      <RelayMeasure data={archive} />
      <Replay data={archive} />
    </div>
  )
}
