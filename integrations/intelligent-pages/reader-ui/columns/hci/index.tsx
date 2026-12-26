import { HciNavigation } from './Navigation'
import { PaperContext } from './PaperContext'
import { ReaderMatches } from './Related'
import { Section } from '../../ui/components/Section'
import { useCurrentRow } from './useCurrentRow'
import { StudyBreakdown, type StudyDetail } from './StudyBreakdown'
import { Cite } from './Cite'
import { NeedsView } from './NeedsView'
import { sourceName } from './evidence'
import { hciPaper, hciTopic, hciUrl, needsUrl } from './routes'
import {
  Empty,
  External,
  Filter,
  MoreResults,
  ResultList,
  SearchBox,
  Warnings,
  doiUrl,
  fmt,
  usePage,
  conceptUrl,
  ontologyUrl,
} from '../world/ui/shared'
import './style.css'

type Item = {
  id: string | number
  name: string
  n?: number
  meta?: string
  family?: string
  kind?: string
  year?: number
  venue?: string
  method?: string
}

type Detail = Item &
  StudyDetail & {
    concept?: { namespace: string; id: string } | null
    en?: string
    description?: string
    bio?: string
    country?: string
    sub?: string
    children?: Item[]
    people?: Item[]
    orgs?: Item[]
    papers?: Item[]
    topics?: Item[]
    solutions?: Item[]
    types?: { category: string; n: number }[]
    years?: { year: number; n: number }[]
    authors?: string[]
    painCount?: number
    pains?: { pid: string; evidence: string; tier: number; body: string; goal: string }[]
    questions?: { pid?: string; body: string; note: string }[]
    doi?: string
    ambiguousDoi?: boolean
    award?: string
    authorText?: string
    overview?: string
    problem?: string
    brief?: string
    site?: { question: string }[]
    siteMissingIdentity?: boolean
    evidence?: {
      prompt_version: string
      real_world_problem: string
      core_takeaway: string
      core_mechanism: string
      practical_implication: string
    }
  }

type Result = {
  rows: Item[]
  total: number
  start: number
  d?: Detail
  warnings: string[]
  options: {
    groups?: { family: string; n: number }[]
    years?: string[]
    venues?: string[]
    scope?: string | null
  }
}

const dimensions: Record<string, string> = {
  people: '人群与角色',
  mind: '人因与认知',
  places: '使用场景',
  devices: '设备与硬件',
  actions: '交互方式',
  tech: '技术与 AI',
  policy: '组织与政策',
}

const families: Record<string, string> = {
  fields: '研究领域',
  directions: '子领域',
  ...dimensions,
  needs: '需求',
  pains: '痛点',
  questions: '研究问题',
}

const kinds: Record<string, string> = {
  solution: '解法型',
  research: '实证型',
  argument: '论证型',
  survey: '综述型',
  archive: '仅目录',
}

const topicLink = (t: Item) => hciTopic(t.family || 'fields', String(t.id))

export default function Hci({ url }: { url: URL }) {
  const path = (url?.pathname || '/hci').replace(/\/+$/, '') || '/hci'
  if (path === '/hci') return <HciBrowse />
  if (path === '/hci/needs') return <NeedsView />
  return (
    <Section kind="hci" compact>
      <div className="ks hci-root hci">
        <HciNavigation active="unknown" />
        <Empty reset={hciUrl()}>当前 HCI 子页面不存在，请返回 HCI 知识全景。</Empty>
      </div>
    </Section>
  )
}

function HciBrowse() {
  const { get, start, link, go, replace } = usePage()
  const [org, q] = ['org', 'q'].map(get)
  const rawTab = get('tab')
  const tab = rawTab === 'papers' || rawTab === 'people' ? rawTab : ''
  const family = Object.hasOwn(families, get('family')) ? get('family') : ''
  const exploring = !tab
  const currentRow = useCurrentRow(
    get('id'),
    [family, tab, org, q, start, get('id'), get('sub')].join('|'),
  )
  const req = {
    focus: get('focus'),
    doi: get('doi'),
    category: get('category'),
    tab,
    family,
    org,
    q,
    start,
    keepList: get('p') !== '',
    id: get('id'),
    sub: get('sub'),
    venue: get('venue'),
    year: get('year'),
    topic: get('topic'),
    aid: get('aid'),
    school: get('school'),
  }
  const reset = { id: null, sub: null, focus: null, doi: null }
  const home = !family && !q && !req.id && exploring

  return (
    <Section kind="hci" compact>
      <div className="ks hci-root hci">
        <HciNavigation active={tab} />
        <div className="hc-tools">
          {exploring ? (
            <>
              <a href={hciUrl()} aria-current={home ? 'true' : undefined}>
                全景总览
              </a>
              <a
                href={hciUrl({ family: 'fields' })}
                aria-current={family === 'fields' ? 'true' : undefined}
              >
                研究领域
              </a>
              <a
                href={hciUrl({ family: 'people' })}
                aria-current={Object.hasOwn(dimensions, family) ? 'true' : undefined}
              >
                本体透视
              </a>
            </>
          ) : tab === 'people' ? (
            ['', 'school', 'other'].map((o, i) => (
              <a key={o} href={hciUrl({ tab, org: o })} aria-current={org === o ? 'true' : undefined}>
                {['学者', '学校', '其他机构'][i]}
              </a>
            ))
          ) : null}
          <SearchBox
            key={tab + org}
            value={family ? '' : q}
            placeholder={
              exploring
                ? '搜索领域、本体、痛点与需求'
                : tab === 'papers'
                  ? '搜索标题、作者或 DOI'
                  : org
                    ? '搜索机构中英文名或简称'
                    : '搜索学者姓名或机构'
            }
            onSearch={(v) => go({ ...reset, q: v, family: null })}
          />
        </div>
        <ResultList<Result>
          method="columnHci.browse"
          request={(offset) => [offset ? { ...req, id: '', sub: '', start: offset, listOnly: true } : req]}
          field="rows"
          size={exploring ? 250 : 12}
          identity={{ ...req, id: '', sub: '', keepList: false, start: 0 }}
        >
          {({ rows, total, options, warnings, d, start: offset }) => {
            const count = (f: string) => options.groups?.find((g) => g.family === f)?.n || 0
            if (home) {
              const maxField = Math.max(rows[0]?.n || 0, 1)
              return (
                <div className="hc-home">
                  <h1>HCI 知识全景</h1>
                  <p>
                    {fmt(total)} 篇精读论文 · {count('fields')} 个领域 · {count('directions')} 个子领域 ·{' '}
                    {Object.keys(dimensions).reduce((a, k) => a + count(k), 0)} 个本体实体
                  </p>
                  <div className="ks-line">
                    <a className="ks-link" data-mm-label="查看统一本体" href={ontologyUrl({ hci: 1 })}>
                      统一本体 →
                    </a>
                    <a className="ks-link" data-mm-label="查看需求全景" href={needsUrl()}>
                      痛点库 · 需求全景 →
                    </a>
                  </div>
                  <h2>从本体探索</h2>
                  <div className="hc-axes">
                    {Object.entries(dimensions).map(([id, label]) => (
                      <a key={id} href={hciUrl({ family: id })}>
                        {label}
                        <small>{count(id)} 个实体</small>
                      </a>
                    ))}
                  </div>
                  <h2>
                    全部研究领域 <small>按论文数排序</small>
                  </h2>
                  {rows.length ? (
                    <div className="hc-fields">
                      {rows.map((t) => (
                        <a key={t.id} href={topicLink(t)}>
                          <span>{t.name}</span>
                          <b>{fmt(t.n || 0)}</b>
                          <i style={{ width: (100 * (t.n || 0)) / maxField + '%' }} />
                        </a>
                      ))}
                    </div>
                  ) : (
                    <Empty>当前图谱暂无研究领域数据。</Empty>
                  )}
                </div>
              )
            }

            return (
              <>
                <Warnings items={warnings} />
                {tab === 'papers' && (
                  <div className="hc-tools">
                    {options.scope && <a href={hciUrl({ tab })}>{options.scope} ×</a>}
                    {req.category && (
                      <a href={link({ ...reset, category: null })}>
                        {Object.hasOwn(kinds, req.category) ? kinds[req.category] : req.category} ×
                      </a>
                    )}
                    {(['venue', 'year'] as const).map((k) => (
                      <Filter
                        key={k}
                        label={k === 'venue' ? '会议' : '年份'}
                        value={get(k)}
                        options={[
                          ['', '全部'],
                          ...((k === 'venue' ? options.venues : options.years) || []).map(
                            (v): [string, string] => [v, v],
                          ),
                        ]}
                        onChange={(v) => go({ ...reset, [k]: v })}
                      />
                    ))}
                  </div>
                )}
                {Object.hasOwn(dimensions, family) && (
                  <div className="hc-links">
                    {Object.entries(dimensions).map(([id, label]) => (
                      <a
                        key={id}
                        aria-current={family === id ? 'true' : undefined}
                        href={hciUrl({ family: id })}
                      >
                        {label} {count(id)}
                      </a>
                    ))}
                  </div>
                )}
                {!d && !(exploring && family) && !(req.doi && total > 1) ? (
                  <Empty reset={hciUrl({ tab, org, family })}>
                    {req.doi || req.focus ? '未找到对应论文，请核对 DOI 或论文编号。' : '没有匹配的资料，试试其他关键词。'}
                  </Empty>
                ) : (
                  <div className="hc-split">
                    <aside>
                      {exploring && family && (
                        <SearchBox
                          live
                          label="筛选当前列表"
                          placeholder={'筛选' + families[family]}
                          value={q}
                          onSearch={(v) => replace(link({ ...reset, q: v }))}
                        />
                      )}
                      <div className="hc-total">
                        {families[family] ||
                          (exploring ? '搜索结果' : tab === 'papers' ? '论文' : org ? '机构' : '学者')}{' '}
                        · {fmt(total)}
                      </div>
                      <div ref={currentRow} className="hc-list" key={family + q + offset + org + tab}>
                        {rows.map((t) => (
                          <a
                            key={t.id}
                            aria-current={String(d?.id) === String(t.id) ? 'true' : undefined}
                            href={link({ id: t.id, p: offset, sub: null })}
                          >
                            <span>
                              {t.name}
                              {t.meta && (!exploring || q) && (
                                <small>{families[t.meta] || t.meta}</small>
                              )}
                            </span>
                            {t.n != null && <b>{t.n}</b>}
                          </a>
                        ))}
                        <MoreResults />
                      </div>
                    </aside>
                    {d ? (
                      <DetailView key={d.id} d={d} />
                    ) : (
                      <Empty reset={hciUrl({ tab, org, family })}>
                        {req.doi && total > 1 ? '请在列表中选择要核对的论文。' : '没有匹配的资料，试试其他关键词。'}
                      </Empty>
                    )}
                  </div>
                )}
              </>
            )
          }}
        </ResultList>
      </div>
    </Section>
  )
}

function DetailView({ d }: { d: Detail }) {
  const { link, get } = usePage()
  const rawTab = get('tab')
  const tab = rawTab === 'papers' || rawTab === 'people' ? rawTab : ''
  const org = get('org')
  const scope = d.sub || d.id
  const scopeParams = !tab ? { topic: scope } : org ? { school: scope } : { aid: scope }
  const allPapersHref = hciUrl({ tab: 'papers', ...scopeParams })
  const peak = Math.max(...(d.years || []).map((y) => y.n), 1)
  const evidence = d.evidence
  const hasStudy = Boolean(
    d.claims?.length || d.designs?.length || d.built?.length || d.missing?.length,
  )
  const citeAuthors = d.authors?.length ? d.authors : (d.people || []).map((p) => p.name)

  const chips = (items: Item[] | undefined, title: string, to: (t: Item) => string) =>
    items?.length ? (
      <>
        <h2>{title}</h2>
        <div className="hc-links">
          {items.map((t) => (
            <a key={t.id} href={to(t)}>
              {t.name}
            </a>
          ))}
        </div>
      </>
    ) : null

  return (
    <article className="hc-detail">
      <h1>{d.name}</h1>
      {d.en && d.en !== d.name && <small>{d.en}</small>}
      {d.description && <p>{d.description}</p>}
      {d.concept && (
        <a className="ks-link" data-mm-label="查看本体定义和关系" href={conceptUrl(d.concept)}>
          查看本体定义和关系 →
        </a>
      )}
      {d.concept === null && <small>统一本体尚无唯一对应编号，保留 HCI 分类。</small>}
      {tab === 'papers' ? (
        <>
          <p>
            {[d.venue, d.year].filter(Boolean).join(' · ')}
            {d.award && <span className="hc-award">{d.award}</span>}
            {d.doi && (
              <>
                {'　'}
                <External url={doiUrl(d.doi)}>{d.doi}</External>
              </>
            )}
          </p>
          {d.doi && !d.ambiguousDoi && (
            <Cite
              item={{
                doi: d.doi,
                title: d.en || d.name,
                authors: citeAuthors,
                venue: d.venue || '',
                year: d.year || 0,
              }}
            />
          )}
          {!!d.painCount && (
            <a className="ks-link" href={needsUrl({ pid: d.id })} data-mm-label="查看本文痛点">
              在痛点库查看本文 {d.painCount} 条记录 →
            </a>
          )}
          {!d.people?.length && d.authors?.length ? <p>{d.authors.join('、')}</p> : null}
          <small>{evidence?.prompt_version || (hasStudy ? '图谱收录的研究摘要 · 未载入精读记录' : '图谱资料 · 未载入精读记录')}</small>
          {(
            [
              ['研究问题', evidence?.real_world_problem || d.problem],
              ['方法', d.method || evidence?.core_mechanism],
              ['研究发现', evidence?.core_takeaway || d.overview || d.brief],
              ['实践启示', evidence?.practical_implication],
            ] as const
          ).map(([label, v]) =>
            v ? (
              <div key={label}>
                <h2>{label}</h2>
                <p>{v}</p>
              </div>
            ) : null,
          )}
          {d.doi && evidence && <PaperContext doi={d.doi} />}
          {!!d.painCount && <ReaderMatches pid={String(d.id)} />}
          <StudyBreakdown study={d} />
          {d.siteMissingIdentity && (
            <p className="ks-caption">目录缺少核对网站问题所需的来源、旧编号、年份或英文题名。</p>
          )}
          {d.site && (
            <section>
              <h2>网站问题库</h2>
              {d.site.length
                ? d.site.map((t) => <p key={t.question}>{t.question}</p>)
                : <p className="ks-caption">没有同时匹配来源库、旧编号、年份和英文题名的问题。</p>}
            </section>
          )}
        </>
      ) : (
        <>
          <div className="hc-links hc-stats">
            <a href={allPapersHref}>
              查看 {fmt(d.types?.reduce((a, t) => a + t.n, 0) ?? d.n ?? 0)} 篇论文 →
            </a>
            {d.types?.map((t) => (
              <a key={t.category} href={hciUrl({ tab: 'papers', ...scopeParams, category: t.category })}>
                {kinds[t.category] || t.category} {t.n}
              </a>
            ))}
            {d.country && <span>{d.country}</span>}
          </div>
          {d.children?.length ? (
            <>
              <h2>下属子领域</h2>
              <div className="hc-links hc-subs">
                <a aria-current={!d.sub ? 'true' : undefined} href={link({ id: d.id, sub: null })}>
                  全部 {d.n}
                </a>
                {d.children.map((t) => (
                  <a
                    key={t.id}
                    aria-current={t.id === d.sub ? 'true' : undefined}
                    href={link({ id: d.id, sub: t.id })}
                  >
                    {t.name} <b>{t.n}</b>
                  </a>
                ))}
              </div>
            </>
          ) : null}
          {d.bio && (
            <details>
              <summary>人物简介 · AI 整理，任职信息待核实</summary>
              <p>{d.bio}</p>
            </details>
          )}
          {!tab && (
            <a
              className="ks-link hc-open-needs"
              data-mm-label="查看全部痛点与需求"
              href={needsUrl(
                d.family === 'pains'
                  ? { axis: 'pain', pain: d.id }
                  : d.family === 'needs'
                    ? { need: d.id }
                    : { topic: scope },
              )}
            >
              在痛点库查看全部痛点与需求 →
            </a>
          )}
          {d.pains?.length ? (
            <>
              <h2>
                核心痛点与需求 <small>按证据类型、年份展示</small>
              </h2>
              {d.pains.map((t, i) => (
                <a className="hc-record" key={t.pid + ':' + i} href={hciPaper(t.pid)}>
                  <small>{sourceName(t)}</small>
                  {t.body}
                  {t.goal && <em>需求 · {t.goal}</em>}
                </a>
              ))}
            </>
          ) : null}
          {d.solutions?.length ? (
            <>
              <h2>代表解法</h2>
              {d.solutions.map((t) => (
                <a className="hc-record" key={t.id} href={hciPaper(t.id)}>
                  {t.method}
                  <em>{t.name}</em>
                </a>
              ))}
            </>
          ) : null}
        </>
      )}
      {d.questions?.length ? (
        <>
          <h2>研究问题与发现</h2>
          {d.questions.map((t, i) => (
            <div className="hc-record" key={i}>
              {t.pid ? <a href={hciPaper(t.pid)}>{t.body}</a> : t.body}
              {t.note && <em>{t.note}</em>}
            </div>
          ))}
        </>
      ) : null}
      {chips(d.topics, '相关方向', topicLink)}
      {chips(d.people, tab === 'papers' ? '论文作者' : '相关学者', (t) =>
        hciUrl({ tab: 'people', id: t.id, q: t.name }),
      )}
      {chips(d.orgs, '关联机构', (t) =>
        hciUrl({
          tab: 'people',
          org: t.kind === '高校与学校' ? 'school' : 'other',
          id: t.id,
          q: t.name,
        }),
      )}
      {d.years?.length ? (
        <>
          <h2>
            历年论文 <small>最近有收录的年份</small>
          </h2>
          <div className="hc-years">
            {d.years.map((y) => (
              <a key={y.year} href={hciUrl({ tab: 'papers', ...scopeParams, year: y.year })}>
                {y.n}
                <i style={{ height: Math.max(2, (y.n / peak) * 48) }} />
                {y.year}
              </a>
            ))}
          </div>
        </>
      ) : null}
      {d.papers?.length ? (
        <>
          <h2>近期论文</h2>
          {d.papers.map((t) => (
            <a key={t.id} className="hc-record" href={hciPaper(t.id)}>
              <small>
                {t.venue} · {t.year}
              </small>
              {t.name}
            </a>
          ))}
          <a className="ks-link" href={allPapersHref}>
            查看全部论文 →
          </a>
        </>
      ) : null}
    </article>
  )
}
