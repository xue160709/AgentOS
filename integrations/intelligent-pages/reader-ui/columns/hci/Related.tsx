import { useState } from 'react'
import { labels, route } from '../../shared/catalog.js'
import { Block, Empty, Fold, SearchBox, Warnings, conceptUrl, fmt } from '../world/ui/shared'
import { hciPaper, hciTopic, needsUrl } from './routes'
import { sourceName } from './evidence'
import './related.css'

type Hit = { shared: string[]; matched: string[]; refs: { namespace: string; id: string; name: string }[] }
type RecordRef = { title: string; id: string; kind: string; lead: string; day: string }
type Study = Hit & {
  paper: { title: string; year: number; venue: string; category: string }
  item: {
    pid: string
    number: string
    body: string
    goal: string
    rawRole: string
    tier: number
    evidence: string
    disputed?: boolean
    variant?: boolean
  }
  approach?: string
  finding?: string
  locator?: string
  sameSection: boolean
  painLocator?: string
  limitation?: string
  limitationLocator?: string
}
type Matches = {
  top: Study[]
  concepts: { id: string; namespace: string; name: string; n: number; topic?: string; papers: number }[]
  related: (RecordRef & { reason: string })[]
  warnings: string[]
  total: number
}

function Why({ hit }: { hit: Hit }) {
  return (
    <div className="hr-why">
      <span>
        {hit.shared.length ? '可能相关 · ' + hit.shared.join('、') : '仅词语相同 · 待核实'}
        {hit.matched.length ? ' · ' + hit.matched.join('、') : ''}
      </span>
      {!!hit.refs?.length && (
        <div className="ks-line">
          原文和论文痛点共同标注
          {hit.refs.map((t) => (
            <a key={t.id} href={conceptUrl(t)} className="ks-link" data-mm-label={'共同标注' + t.name}>
              {t.name}
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

function StudyRow({ hit }: { hit: Study }) {
  const { item: t, paper: p } = hit
  return (
    <div className="hr-row">
      <Why hit={hit} />
      <p>{t.body}</p>
      <div className="hr-meta">
        {sourceName(t)} · {t.rawRole} · {p.venue} {p.year} · {t.number} {hit.painLocator}
      </div>
      <a href={hciPaper(t.pid)} className="hr-title" data-mm-label={'精读' + p.title}>
        {p.title} →
      </a>
      <details>
        <summary data-mm-label="核对方法和研究发现">方法与研究发现</summary>
        <p>目标 · {t.goal}</p>
        {t.disputed && <p className="ks-caption">图谱与精读库的证据分级不同，此处采用精读库。</p>}
        {t.variant && <p className="ks-caption">痛点或目标表述有差异，此处采用精读库。</p>}
        {hit.approach && (
          <p>
            {p.category === 'solution' ? '论文方案' : '研究方法'} · {hit.approach}
          </p>
        )}
        {hit.finding ? (
          <p>
            {hit.sameSection ? '同一章节中的发现' : '论文整体发现'} · {hit.finding} {hit.locator}
          </p>
        ) : (
          <p>没有可直接展示的研究发现，请核对论文原文。</p>
        )}
        {hit.limitation && (
          <p className="hr-limit">
            同一章节中的局限 · {hit.limitation} {hit.limitationLocator}
          </p>
        )}
        <a
          className="ks-link"
          data-mm-label="到需求全景核对"
          href={needsUrl({ pid: t.pid, number: t.number })}
        >
          在需求全景核对这条记录 →
        </a>
      </details>
    </div>
  )
}

function Suggestions({ id, text }: { id?: string; text?: string }) {
  const [q, setQ] = useState('')
  return (
    <>
      <SearchBox value={q} label="查找 HCI 痛点" placeholder="输入具体词语查论文痛点" onSearch={setQ} />
      <Block<Matches> method="columnHci.studies" args={[{ id, text: text?.slice(0, 360), q }]}>
        {(data) => (
          <>
            <Warnings items={data.warnings} />
            <div className="hr-meta">
              {q ? '按输入词检索' : '根据情境或用词推荐'}，仅供对照。请核对人群和任务后再引用。
            </div>
            {data.top.slice(0, 2).map((t) => (
              <StudyRow key={t.item.pid} hit={t} />
            ))}
            {data.top.length > 2 && (
              <Fold title={'再看 ' + (data.top.length - 2) + ' 篇'}>
                {data.top.slice(2).map((t) => (
                  <StudyRow key={t.item.pid} hit={t} />
                ))}
              </Fold>
            )}
            {!data.top.length && <Empty>未找到贴合这项任务的论文。可以换用具体动作或障碍检索。</Empty>}
            {!!data.concepts.length && (
              <div className="hr-concepts">
                <p className="hr-meta">按原文的本体标注扩大范围。以下仅表示概念相同。</p>
                <div className="ks-line">
                  {data.concepts.map((t) => (
                    <a
                      className="ks-chip"
                      key={t.namespace + ':' + t.id}
                      href={t.n ? needsUrl({ ns: t.namespace, node: t.id }) : hciTopic(t.topic!, t.id)}
                      data-mm-label={'按原文标注查看' + t.name}
                    >
                      {t.name} · {t.n ? fmt(t.n) + ' 条痛点' : fmt(t.papers) + ' 篇论文'}
                    </a>
                  ))}
                </div>
              </div>
            )}
            <a className="ks-link" href={needsUrl({ q })} data-mm-label="浏览需求全景">
              {q ? '在需求全景继续查找' : '浏览需求全景'} →
            </a>
            {!!data.related.length && (
              <div className="hr-editorial">
                <b>阅读库已有联读</b>
                {data.related.map((t) => (
                  <a key={t.id} data-mm-label={t.title} href={route(t.id)}>
                    <small>
                      {labels[t.kind]} · {t.reason}
                    </small>
                    {t.title}
                  </a>
                ))}
              </div>
            )}
          </>
        )}
      </Block>
    </>
  )
}

export function StudyLinks({ id, text, kind }: { id?: string; text?: string; kind?: string }) {
  if (
    kind &&
    ![
      'need',
      'case',
      'pulse',
      'opportunity',
      'topic',
      'new',
      'story',
      'fresh',
      'innovation',
      'angle',
      'weekly',
      'old',
      'future',
      'product',
      'tech',
      'judgment',
    ].includes(kind)
  )
    return null
  return (
    <div className="ks hr" key={id || text}>
      <Fold title="对照 HCI 研究">
        <Suggestions id={id} text={text} />
      </Fold>
    </div>
  )
}

export function ReaderMatches({ pid, number }: { pid: string; number?: string }) {
  return (
    <div className="hr" key={pid + '#' + (number || '')}>
      <Fold title="查找现实案例、机会与选题">
        <Block<(Hit & { item: RecordRef; number: string })[]> method="columnHci.reality" args={[{ pid, number }]}>
          {(rows) => (
            <>
              <div className="hr-meta">根据论文痛点匹配本地材料。线索未经核实，不能据此推断需求规模。</div>
              {rows.map((t) => (
                <div key={t.item.id} className="hr-row">
                  <span className="hr-meta">
                    {labels[t.item.kind]} · {t.item.day} · {t.number}
                  </span>
                  <a className="hr-title" href={route(t.item.id)} data-mm-label={t.item.title}>
                    {t.item.title} →
                  </a>
                  <Why hit={t} />
                  {t.item.lead && <p>{t.item.lead}</p>}
                </div>
              ))}
              {!rows.length && <Empty>暂无匹配的现实线索。</Empty>}
            </>
          )}
        </Block>
      </Fold>
    </div>
  )
}
