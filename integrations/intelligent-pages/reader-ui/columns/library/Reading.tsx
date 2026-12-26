// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
import type { Article, Attributes } from '../../ui/client/types'
import type { Atlas } from './models'
import { ArrowUpRight, NotebookPen, BookOpen } from 'lucide-react'
import { detail } from '../../ui/client/data'
import { Choose } from '../../ui/components/DeskTools'
import { deskName, useReaderHost } from '../../host'
import { Body, Passage, Prose } from '../../ui/components/Article'
import { Source, LocalLink } from '../../ui/components/ListParts'
import { href, route, shortItem } from '../../shared/catalog.js'
import { readQuery } from '../../ui/runtime/client-query'
import { ThinRow } from './Parts'
import { Pair } from './Topics'
import { Dilemma, dilemma, Voices } from './Signals'
import { ReadAcross } from './TrendMap'
import { previousDirection } from './renumber'
import { directionSections, basisItems, mergedSources, directionAssumptions } from './directions.js'
import './editorial.css'

const directionLabel = (g:Attributes) => g?.archive?.merge_into ? '已合并' :
  (({candidate:'候选',revised:'已修订',selected:'已选定',under_test:'验证中',realized:'已实现',abandoned:'已归档'} as Record<string,string>)[g.status] || '方向草案')
export function Angles({ x }: { x: Article }) {
  const host = useReaderHost()
  return (
    <>
      {x.angles?.length > 0 && (
        <section id="angles" className="angles">
          <div className="sectionHead">
            <h2>{x.angles.length === 3 ? '三种写法' : '采写角度'}</h2>
            <a data-mm-label="我的书桌" href="/desk">
              {deskName(host)} →
            </a>
          </div>
          {x.angles.map((a, i) => (
            <div className="angle" key={a.name}>
              <b>0{i + 1}</b>
              <div>
                <h3>{a.name}</h3>
                <p>{a.plan}</p>
                <Choose item={shortItem(x)} angle={{ name: a.name, plan: a.plan }} />
              </div>
            </div>
          ))}
        </section>
      )}
      {(x.ask || x.test) && (
        <section className="ask" id="ask">
          {x.ask && (
            <>
              <div className="meta">
                <NotebookPen size={16} /> {x.guest ? '拟访 · ' + x.guest : '继续追问'}
              </div>
              <h3>{x.ask}</h3>
            </>
          )}
          {x.test && (
            <div>
              <strong>动笔前再查</strong>
              <p>{x.test}</p>
            </div>
          )}
        </section>
      )}
    </>
  )
}
function Interviews({ t, links }: { t: Attributes; links: Attributes[] }) {
  const { raw } = t
  const items = new Set(
    links
      .filter(
        (x) =>
          x.kind === 'interview' &&
          (['同题讨论', '相邻话题', '相邻参照', '一期一问'].includes(x.reason) ||
            x.reason?.startsWith('补听选段 · ')),
      )
      .map((x) => x.id),
  )
  const talks = [raw.talk, ...raw.replay].sort(
    (a, b) => Number(b.relation === '同题讨论') - Number(a.relation === '同题讨论'),
  )
  return (
    <section id="interview" className="stack">
      <div className="sectionHead">
        <h2>访谈与补读</h2>
      </div>
      <p className="muted">
        {t.same ? '本地有同题访谈材料。' : '本地访谈仅供相邻参照，另列站外采访。'}
        节目时间标在转写段首，引用前请回听。
      </p>
      {t.lead && <p className="brief">{t.lead}</p>}
      {raw.own && (
        <Passage
          b={{
            meta: '自有采访 · ' + raw.own.d + ' · 第 ' + raw.own.line + ' 行',
            title: raw.own.who,
            quote: raw.own.quote,
            body: raw.own.title,
          }}
        />
      )}
      {raw.reportQuotes.map((u: Attributes, i: number) => (
        <Passage
          key={'p' + i}
          b={{
            title: u.speaker,
            body: u.note,
            quote: u.text,
            url: u.url,
            meta: [u.role, u.d, u.relation].filter(Boolean).join(' · '),
          }}
        />
      ))}
      {talks.map((v, i) => {
        const ep = v.episode
        const id = 'talk-' + v.ep
        return (
          <Passage
            key={i}
            b={{
              title: v.speaker,
              quote: v.excerpt,
              body: [v.note, ep?.title || ep].filter(Boolean).join('\n\n'),
              url: ep?.url || v.url,
              meta: [v.relation, ep?.d, v.mark, '转写未回听'].filter(Boolean).join(' · '),
            }}
          >
            {items.has(id) && (
              <a data-mm-label="看这期节目选题" href={route(id)}>
                看这期节目选题 ↗
              </a>
            )}
          </Passage>
        )
      })}
      {raw.archiveReadings.map((v: Attributes, i: number) => {
        const id = 'interview-' + v.id
        return (
          <div className="field" key={i}>
            <div className="meta">
              {v.relation} · {v.section}
            </div>
            <h3>
              {items.has(id) ? (
                <a data-mm-label={v.headline || v.name} href={route(id)}>
                  {v.headline || v.name} ↗
                </a>
              ) : (
                v.headline || v.name
              )}
            </h3>
            <p>{v.note}</p>
            {v.url && <Source href={v.url}>{v.title}</Source>}
          </div>
        )
      })}
      {raw.web.map((v: Attributes, i: number) => (
        <Passage
          key={'web' + i}
          b={{
            title: v.title,
            url: v.url,
            body: v.note,
            meta: ['站外', v.type, v.person].filter(Boolean).join(' · '),
          }}
        />
      ))}
    </section>
  )
}
export function TopicBody({ t, x, sources }: { t: Attributes; x: Article; sources: string[] }) {
  const first = sources.indexOf(t.original?.src)
  return (
    <>
      <div className="opening" id="opening">
        <span className="eyebrow">
          <BookOpen size={16} />
          访谈与原文对读
        </span>
        <Pair
          t={t}
          full
          local={first >= 0 ? <LocalLink id={x.id} n={first} line={t.original.line} /> : null}
        />
      </div>
      <Angles x={x} />
      <section className="stack" id="topic-originals">
        <div className="sectionHead">
          <h2>
            原文与出处 <sup>{t.raw.originals.length}</sup>
          </h2>
        </div>
        {t.raw.originals.map((v: Attributes, i: number) => {
          const n = sources.indexOf(v.src)
          const meta = [v.label, v.d, '第 ' + v.line + ' 行'].filter(Boolean).join(' · ')
          return (
            <Passage key={i} b={{ title: v.title, meta, body: v.guide, quote: v.text, url: v.url }}>
              {n >= 0 ? <LocalLink id={x.id} n={n} line={v.line} /> : <small>此处提供存档摘录</small>}
            </Passage>
          )
        })}
      </section>
      <Interviews t={t} links={x.links} />
    </>
  )
}
const gapState: Record<string, string> = {
  open: '待处理',
  routed: '已交接',
  in_progress: '处理中',
  closed: '已关闭',
  reopened: '已重开',
  retired: '已退役',
}
function Research({ data }: { data: Attributes }) {
  if (!data) return null
  const { missions = [], gaps = [], status } = data
  return (
    <section className="futureSection researchLog" id="research">
      <h2>研究与缺口</h2>
      <p className="tip">
        方向{status || '状态未登记'}　·　{missions.length} 项研究　·　{gaps.length} 项登记缺口
      </p>
      <p className="tip">以下是研究记录。完成一轮研究不代表方向已获确认，缺口退役表示停止投入。</p>
      {missions.map((m: Attributes) => (
        <section className="study" key={m.id} id={'mission-' + m.id}>
          <div className="meta">
            <b>{m.status_zh}</b>　{m.id} · v{m.version}
          </div>
          <h3>{m.question}</h3>
          <a data-mm-label="查看研究任务" href={'/research/mission-' + encodeURIComponent(m.id)}>查看研究任务 →</a>
          {m.result && <p>{m.result}</p>}
          {m.waiting_for && (
            <p>
              <b>继续条件　</b>
              {m.waiting_for}
            </p>
          )}
          {gaps
            .filter((g: Attributes) => g.tasks?.includes(m.id))
            .map((g: Attributes) => (
              <a
                data-mm-label={'查看对应缺口 ·' + (gapState[g.status] || g.status)}
                key={g.id}
                href={'#gap-' + g.id}
              >
                查看对应缺口 · {gapState[g.status] || g.status} ↓
              </a>
            ))}
        </section>
      ))}
      {gaps.map((g: Attributes) => (
        <section className="study" key={g.id} id={'gap-' + g.id}>
          <div className="meta">
            <b>缺口{gapState[g.status] || g.status}</b>　{g.id} · v{g.version}
          </div>
          <h3>{g.statement}</h3>
          {g.reason && (
            <details open={g.status === 'retired'}>
              <summary data-mm-label={g.status === 'retired' ? '为什么停止投入' : '查看关闭依据'}>
                {g.status === 'retired' ? '为什么停止投入' : '查看关闭依据'}
              </summary>
              <p>{g.reason}</p>
            </details>
          )}
          {(g.tasks || []).filter((k: string) => missions.some((m:Attributes) => m.id === k)).map((k: string) => (
            <a data-mm-label={'回到研究 ·' + k} key={k} href={'#mission-' + k}>
              回到研究 · {k} ↑
            </a>
          ))}
        </section>
      ))}
    </section>
  )
}
function Future({ x }: { x: Article }) {
  const g = x.growth
  const compare = g?.recommendation
  const ideas = directionSections(x.md, { lead: x.lead, difference: g?.difference })
  const basis = basisItems(g, x.links)
  const merged = mergedSources(g)
  const assumptions = directionAssumptions(x.links)
  return (
    <>
      {g && (
        <section className="futureSection directionRecord">
          <h2>{g.archive ? '归档记录' : '方向进展'}</h2>
          <p className="meta">
            {x.code}　{directionLabel(g)}
            {g.created ? '　建档于 ' + g.created : ''}
          </p>
          {g.archive && (
            <p>
              {g.archive.date}　{g.archive.reason}{' '}
              {g.archive.merge_into && (
                <a
                  data-mm-label={'已并入' + g.archive.merge_into}
                  href={route('future-' + g.archive.merge_into.slice(2))}
                >
                  已并入 {g.archive.merge_into} →
                </a>
              )}
            </p>
          )}
          {merged.length > 0 && (
            <p>
              合并来源　
              {merged.map((m, i) => (
                <span key={m.code}>
                  {i > 0 ? '　' : ''}
                  {m.id ? (
                    <a data-mm-label={m.label} href={route(m.id)}>
                      {m.label}
                    </a>
                  ) : (
                    <span>{m.label}</span>
                  )}
                </span>
              ))}
            </p>
          )}
          {g.difference && <p>{g.difference}</p>}
          {g.discovery && (
            <p>
              <a
                data-mm-label={'查看发现时的问题和' + (g.discovery.refs || []).length + '条线索'}
                href={'/library/future?tab=explore&q=' + encodeURIComponent(g.discovery.id)}
              >
                查看发现时的问题和 {(g.discovery.refs || []).length} 条线索 →
              </a>
            </p>
          )}
          {basis.length > 0 && (
            <p>
              建档线索（版本号为当时记录，链接打开当前判断）　
              {basis.map((b, i) => (
                <span key={b.ref}>
                  {i > 0 ? '　' : ''}
                  {b.id ? (
                    <a data-mm-label={b.label} href={route(b.id)}>
                      {b.label}
                    </a>
                  ) : (
                    <span>{b.label}</span>
                  )}
                </span>
              ))}
            </p>
          )}
          {compare && !g.archive && (
            <div className="quarterNote">
              <h3>{compare.recommend ? '本季度建议优先验证' : '季度比较'}</h3>
              <p>
                {compare.value} {compare.feasibility}
              </p>
              <p>验证成本　{compare.cost}</p>
              <p>下一步　{compare.next}</p>
            </div>
          )}
          {g.changes?.length > 0 && (
            <details>
              <summary data-mm-label={'变化记录 ·' + g.changes.length + '次'}>
                变化记录 · {g.changes.length} 次
              </summary>
              {g.changes.map((c: Attributes, i: number) => (
                <p key={i}>
                  <time>{c.day}</time>　{c.text}
                </p>
              ))}
            </details>
          )}
        </section>
      )}
      <Research data={x.research} />
      {ideas.map(({ name, title, body }) => (
        <section className="futureSection" key={name}>
          <h2>{title}</h2>
          <Prose md={body} />
        </section>
      ))}
      {assumptions.length > 0 && (
        <section className="futureSection" id="assumptions">
          <h2>这条方向依赖哪些假设</h2>
          {assumptions.map((v) => (
            <a data-mm-label={v.title} className="assumption" href={route(v.id)} key={v.id}>
              {v.title}
              {v.source ? `（合并自 ${v.source}）` : ''} <ArrowUpRight size={15} />
            </a>
          ))}
        </section>
      )}
      <details className="fullDraft">
        <summary data-mm-label="查看完整方向草案及登记表">查看完整方向草案及登记表</summary>
        <Prose md={x.md || ''} />
      </details>
    </>
  )
}
function WeeklyContents({ x }: { x: Article }) {
  const rows = x.links.filter((v) => v.reason === '周选题单')
  return (
    <section className="weeklyContents">
      {x.blocks.map((b, i) => {
        const v = rows.find((r) => r.title === b.body && r.day === b.title?.slice(0, 10))
        return v ? <ThinRow key={v.id} index={i} x={v} category /> : <Passage b={b} key={i} />
      })}
    </section>
  )
}
function Cousins({ t, topics }: { t: Attributes; topics: Attributes[] }) {
  const other = topics, index = other.findIndex(q => q.id === t.id)
  if (other.length < 2 || index < 0) return null
  return (
    <nav className="cousins" aria-label="同方向选题">
      {[other[(index + other.length - 1) % other.length], other[(index + 1) % other.length]].map((v, i) => (
        <a data-mm-label={v.title} key={i} href={route(v.id)}>
          <span>
            {i ? '下一题' : '上一题'} · {v.code}
          </span>
          {v.title}
        </a>
      ))}
    </nav>
  )
}

function SectionLinks({x,t,change}: {x: Article; t?: Attributes | null; change?: Attributes | null}) {
  const jumps = new Map<string,string>()
  if (t) jumps.set('opening','访谈对读')
  if (x.angles?.length) jumps.set('angles',x.angles.length+' 种写法')
  if (x.ask || x.test) jumps.set('ask',x.angles?.length ? '采访与核实' : '追问')
  if (t) {
    jumps.set('topic-originals',t.originalsCount+' 条原文')
    jumps.set('interview','访谈与补读')
  }
  if (x.kind==='future') {
    if (x.research) jumps.set('research','研究与缺口')
    if (directionAssumptions(x.links).length) jumps.set('assumptions','登记假设')
  }
  if (['need','trend','opportunity','voice','review'].includes(x.kind)) {
    x.blocks.forEach((b,i)=>{
      if (/^(编辑解读|产品构想|待验证假设|最小试验|反例|观察信号|接下来观察|变化与解释|下一次查什么)/.test(b.title))
        jumps.set('passage-'+i,b.title.split(' · ')[0])
    })
    const quote=x.blocks.findIndex(b=>b.quote)
    if (quote>=0) jumps.set('passage-'+quote,'查原话')
  }
  if (change?.angles) jumps.set('perspectives','换个角度追问')
  return jumps.size ? <nav className="jumps" aria-label="本文要点">
    {[...jumps].map(([anchor,title])=><a key={anchor} data-mm-label={title} href={'#'+anchor}>{title}</a>)}
  </nav> : null
}

export function LibraryBody({x,md,sources,shared,children}: {
  x:Article;md:string;sources:string[];shared?:Attributes[];children?:React.ReactNode
}) {
  const {id,kind}=x
  const chapter = kind === 'note' && x.blocks[0]?.title
  const sameChapter = chapter && href('/library/note',{book:x.title,chapter})
  const t=kind==='topic' ? readQuery<Attributes | null>('columnLibrary.topic',[id]) : null
  const atlas=kind==='trend' ? readQuery<Atlas | null>('columnLibrary.atlas') : null
  const change=atlas?.changes.get(id) || atlas?.groups.get(id)
  const prior=previousDirection(id)
  const previous=prior && x.title !== prior.title ? detail(prior.id) : null
  const twoSides=kind==='need' && dilemma(x).length>=2
  const hasDraft=kind==='future' && !!(x.md || x.growth || x.research)
  const weekly=kind==='weekly' && x.blocks.length>0
  // 专用内容复用通用正文中的原件、引文和存档核对。只移除已单独渲染的部分，保留段落下标。
  const special = twoSides || hasDraft || weekly || change
  const body = special ? <Body x={{
    ...x,
    blocks:weekly ? [] : twoSides ? x.blocks.map(b=>b.title==='两难之间'?{...b,title:'',body:''}:b) : x.blocks,
  }} md={hasDraft?'':md} sources={sources} change={change} shared={shared} /> : children
  return <>
    {previous && previous.title===prior?.title && <p className="muted">查找调整编号前的文章？
      <a data-mm-label={previous.title} href={route(previous.id)}>{previous.code} · {previous.title}</a>
    </p>}
    {kind==='future' && <div className="notice">未来情景与待验假设，供讨论和设计试验使用。</div>}
    {['pulse','review','weekly'].includes(kind) && <div className="notice">自动整理的采写线索，仍需核对来源和适用范围。</div>}
    {change && <div className="meta">{[change.name,change.status,change.stage].filter(Boolean).join(' · ')}</div>}
    {kind==='note' && <nav className="jumps" aria-label="继续读这本书">
      <a data-mm-label="查看全书笔记" href={href('/library/note',{book:x.title})}>查看全书笔记</a>
      {sameChapter && <a data-mm-label="同章笔记" href={sameChapter.length > 1800
        ? href('/library/note',{book:x.title,chapterRef:id}) : sameChapter}>同章笔记</a>}
    </nav>}
    {t && <nav className="jumps" aria-label="选题分类">
      <a data-mm-label={t.grp} href={href('/library/topic',{group:t.grp})}>{t.grp}</a>
      <a data-mm-label={t.section} href={href('/library/topic',{section:t.section})}>{t.section}</a>
    </nav>}
    <SectionLinks x={x} t={t} change={change} />
    {t ? <>
      <TopicBody x={x} t={t} sources={sources} />
      <Cousins t={t} topics={t.siblings} />
    </> : <>
      {twoSides && <Dilemma x={x} full />}
      {Array.isArray(x.votes) && x.votes.length>=2 && <>
        <div className="notice">明确支持 {x.votes[0]} 人　明确反对 {x.votes[1]} 人　·　未见表态不代表共识</div>
        {x.votes.every((v:number)=>v>0) && <Voices x={x}/>}
      </>}
      <Angles x={x}/>
      {body}
      {weekly && <WeeklyContents x={x} />}
      {hasDraft && <Future x={x}/>}
      {atlas && <ReadAcross atlas={atlas} id={id}/>}
    </>}
    {kind==='innovation' && (x.audience || x.baseline || x.alternative) && <details className="notice">
      <summary data-mm-label="读者处境与另外两种写法">读者处境与另外两种写法</summary>
      {x.audience && <p>{x.audience}</p>}
      {x.baseline && <p>常规题　{x.baseline}</p>}
      {x.alternative && <p>备选题　{x.alternative}</p>}
    </details>}
  </>
}
