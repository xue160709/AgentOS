// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
import type { Attributes } from '../../ui/client/types'
import { Search } from 'lucide-react'
import { readQuery } from '../../ui/runtime/client-query'
import { useQueryTail } from '../../ui/components/More'
import { route, href, number, labels } from '../../shared/catalog.js'
import { Filters } from './Parts'
import type { FilterParams } from './models'
type Pool = Attributes & {
  availableSources:Map<string,string>;poolStates:Record<string,string>;rows:Attributes[]
}
const base = '/library/future'
export function Exploration({ params }: { params: FilterParams }) {
  const pool = readQuery<Pool>('columnLibrary.exploration',[params])
  const { q, state, source, opinionCount, counts, all, page, pages, poolStates } = pool
  const { extra,end } = useQueryTail<Pool>('Exploration',params,pages-page+1,
    i=>['columnLibrary.exploration',[{...params,page:String(page+i)}]])
  const rows = [pool,...extra].flatMap(p=>p.rows)
  const available = new Map([pool,...extra].flatMap(p=>[...p.availableSources]))
  if (!pool.available) return <p className="notice" role="status">当前目录没有可读取的探索池记录。仍可查看已建档的方向。</p>
  const url = (change: Attributes) => href(base, { tab: 'explore', state, source, q, ...change })
  return (
    <section className="issuePool">
      <div className="shelfTitle">
        <div>
          <h1>探索池</h1>
          <span>{number(pool.total)} 个问题</span>
        </div>
      </div>
      <p className="muted">
        {pool.coverage.date && (
          <>
            截至 {pool.coverage.date}，已分 {pool.coverage.batches} 批送审 {number(pool.coverage.sources)}{' '}
            条公开线索。
          </>
        )}
        先发现问题，再比较已有方向。卡片只说明问题从哪来，假设还需验证。
      </p>
      <Filters base={base}>
        <input type="hidden" name="tab" value="explore" />
        {source && <input type="hidden" name="source" value={source} />}
        {state && <input type="hidden" name="state" value={state} />}
        <div className="query">
          <Search size={17} />
          <input
            data-mm-label="搜索探索池"
            type="search"
            name="q"
            defaultValue={q}
            maxLength={100}
            aria-label="搜索探索池"
            placeholder="搜索问题、试验或来源"
          />
          <button data-mm-label="查找">查找</button>
        </div>
        {q && (
          <a data-mm-label="清除搜索" href={url({ q: '' })}>
            清除搜索
          </a>
        )}
      </Filters>
      <nav className="pills" aria-label="按发现来源筛选">
        <a data-mm-label="所有来源" href={url({ source: '' })} aria-current={!source ? 'page' : undefined}>
          所有来源
        </a>
        <a
          data-mm-label={'从观点发现' + opinionCount}
          href={url({ source: 'opinions' })}
          aria-current={source ? 'page' : undefined}
        >
          从观点发现 {opinionCount}
        </a>
      </nav>
      {source && (
        <p className="muted">
          从公开主张、原话摘录和众说分歧中提出。下面的问题是系统的推演，点开来源可核对发言人原意。
        </p>
      )}
      <nav className="pills" aria-label="按探索进度筛选">
        <a data-mm-label={'全部' + all} href={url({ state: '' })} aria-current={!state ? 'page' : undefined}>
          全部 {all}
        </a>
        {Object.entries(poolStates).map(([key, label]) => (
          <a
            data-mm-label={label}
            key={key}
            href={url({ state: key })}
            aria-current={state === key ? 'page' : undefined}
          >
            {label} {counts[key]}
          </a>
        ))}
      </nav>
      {!rows.length && (
        <p className="notice">
          暂无符合条件的问题。
          <a data-mm-label="查看全部" href={href(base, { tab: 'explore' })}>
            查看全部
          </a>
        </p>
      )}
      {rows.map((r) => {
        const d = r.decision,
          target = d.target
        return (
          <article className="issueEntry" key={r.id}>
            <div className="meta">
              {poolStates[d.status]}　·　{r.date}　·　{r.refs.length} 条线索
            </div>
            <h2>{r.question}</h2>
            <p>{d.reason}</p>
            {d.next && (
              <p>
                下次复查　{d.due}　{d.next}
              </p>
            )}
            {target &&
              (r.into ? (
                <a data-mm-label={'同一问题' + r.into} href={url({ state: '', source: '', q: target })}>
                  同一问题　{r.into} →
                </a>
              ) : (
                /^F-\d+$/.test(target) && (
                  available.has('future-' + target.slice(2)) ?
                  <a data-mm-label={'查看方向' + target} href={route('future-' + target.slice(2))}>
                    查看方向 {target} →
                  </a> : <span>{target}（当前索引无此方向）</span>
                )
              ))}
            <details>
              <summary data-mm-label="如何验证与查看来源">如何验证与查看来源</summary>
              <p>
                <b>对照办法</b>　{r.test}
              </p>
              <p>
                <b>什么会推翻它</b>　{r.counter}
              </p>
              <ul>
                {r.refs.map((s: Attributes) => (
                  <li key={s.id}>
                    <span>
                      {(
                        { prediction: '预测', trend: '趋势', proposal: '建议', assessment: '评论' } as Record<
                          string,
                          string
                        >
                      )[s.category] || labels[s.kind]}
                      　{available.get(s.id)}{' '}
                    </span>
                    {available.has(s.id) ? (
                      <a data-mm-label={s.title || s.id} href={route(s.id)}>
                        {s.title || s.id}
                      </a>
                    ) : (
                      <span>{s.title}（原卡已不在站内）</span>
                    )}
                  </li>
                ))}
              </ul>
              <small className="meta">{r.id}</small>
            </details>
          </article>
        )
      })}
      {end}
    </section>
  )
}

const paths: [string, [number, string][]][] = [
  [
    '工作交给 AI 后，人还要决定什么？',
    [
      [1, '交接'],
      [2, '决策'],
      [11, '平台托管'],
      [17, '代理对外交涉'],
    ],
  ],
  [
    '有了成品，怎么知道人真的会做？',
    [
      [10, '独立能力'],
      [13, '能力证明'],
      [15, '新人培养'],
      [18, '先有成果再有理解'],
    ],
  ],
  [
    '一个人能做得更多，团队怎么分工？',
    [
      [21, '哪些工作先交给 AI'],
      [22, '何时需要同伴'],
      [8, '合作规则'],
      [5, '自己搭工具'],
    ],
  ],
  [
    '内容越做越快，谁来核对和纠错？',
    [
      [14, '把关'],
      [3, '更正'],
      [4, '研究'],
      [6, '推演'],
    ],
  ],
  [
    'AI 随时能回答，人的价值体现在哪里？',
    [
      [23, '为真人参与付费'],
      [19, '专家不在场时'],
      [16, '原创回报'],
    ],
  ],
  [
    '工具进入共同活动，谁能改变规则？',
    [
      [7, '空间'],
      [9, '时机'],
      [12, '退出'],
      [20, '非使用者的选择权'],
    ],
  ],
]

export function ReadingPaths({ ids }: { ids: string[] }) {
  const active = new Set(ids)
  return (
    <section className="futurePaths" aria-label="按问题读方向">
      {paths.map(([title, links]) => {
        const visible = links
          .map(([id, label]) => ['future-' + String(id).padStart(2, '0'), label])
          .filter(([id]) => active.has(id))
        return (
          visible.length > 0 && (
            <div key={title}>
              <h2>{title}</h2>
              {visible.map(([id, label]) => (
                <a data-mm-label={label} key={id} href={route(id)}>
                  {label}
                </a>
              ))}
            </div>
          )
        )
      })}
    </section>
  )
}
