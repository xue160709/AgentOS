// Adapted from IntelligentOS-APP (MIT), see LICENSE.IntelligentOS.
import { LibraryLinks } from '../../ui/links/LibraryLinks'
import type { Attributes } from '../../ui/client/types'
import { AlertTriangle, Calendar, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { Section } from '../../ui/components/Section'
import { readQuery } from '../../ui/runtime/client-query'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { DecisionControls } from '../research/decision-controls'
import { CATEGORY_LABELS, buildNoveltyHref, formatDateZh } from './novelty-shared'
import s from './novelty-classes'
import './findings.css'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
export const metadata = { title: '新发现' }
const CAT_KEYS = ['', 'thing', 'view', 'signal']
const findingId = (item: Attributes) => 'finding-' + item.date + '-' + item.topic_id

function FindingIndex({ items, month }: { items: Attributes[]; month: boolean }) {
  const nav = useReaderNavigation()
  if (items.length < 2) return null
  const title = (month ? '本月' : '本期') + '目录 · ' + items.length + ' 条'
  const links = (
    <nav className="finding-links" aria-label={title}>
      {items.map((item, i) => {
        const hash = '#' + findingId(item)
        return (
          <a
            key={hash}
            data-mm-label={item.title}
            href={hash}
            aria-current={nav.hash === hash ? 'location' : undefined}
          >
            <span>{month ? item.date.slice(5).replace('-', '.') : String(i + 1).padStart(2, '0')}</span>
            <span>{item.title}</span>
          </a>
        )
      })}
    </nav>
  )
  return (
    <div className="finding-index" id="finding-index">
      <div className={s.calDesktop}>
        <strong>{title}</strong>
        {links}
      </div>
      <details className={s.calMobile}>
        <summary className={s.calToggle} data-mm-label={title}>
          {title}
        </summary>
        {links}
      </details>
    </div>
  )
}

function CalendarBody({
  cal,
  latestDate,
  category,
  domain,
}: {
  cal: Attributes
  latestDate: string
  category: string
  domain: string
}) {
  return (
    <div className={s.calInner}>
      <div className={s.calHead}>
        <a
          data-mm-label={`上个月：${cal.prevMonthLabel}`}
          className={s.iconBtn}
          href={cal.prevHref}
          aria-label={`上个月：${cal.prevMonthLabel}`}
        >
          <ChevronLeft size={15} aria-hidden="true" />
        </a>
        <strong className={s.calMonth}>{cal.monthLabel}</strong>
        {cal.nextHref ? (
          <a
            data-mm-label={`下个月：${cal.nextMonthLabel}`}
            className={s.iconBtn}
            href={cal.nextHref}
            aria-label={`下个月：${cal.nextMonthLabel}`}
          >
            <ChevronRight size={15} aria-hidden="true" />
          </a>
        ) : (
          <span className={`${s.iconBtn} ${s.disabled}`} aria-disabled="true">
            <ChevronRight size={15} aria-hidden="true" />
          </span>
        )}
      </div>
      <div className={s.weekRow} aria-hidden="true">
        {WEEKDAYS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className={s.dayGrid}>
        {cal.cells.map((c: Attributes) => {
          if (c.blank) return <span key={c.key} className={s.blankCell} aria-hidden="true" />
          const cls = [
            s.dayCell,
            s[`st_${c.state}`] || '',
            c.isSelected ? s.selected : '',
            c.isToday ? s.today : '',
          ]
            .filter(Boolean)
            .join(' ')
          const marks = (
            <span className={s.dots} aria-hidden="true">
              {c.state === 'ok' &&
                c.dots.map((k: string) => <i key={k} className={`${s.dot} ${s[`dot_${k}`]}`} />)}
              {c.state === 'empty' && <i className={s.dotEmpty} />}
              {c.state === 'corrupt' && <i className={s.dotWarn} />}
            </span>
          )
          if (!c.href) {
            return (
              <span key={c.key} className={cls} aria-label={c.ariaLabel} aria-disabled="true">
                <span className={s.dayNum}>{c.dayNum}</span>
                {marks}
              </span>
            )
          }
          return (
            <a
              data-mm-label={c.ariaLabel}
              key={c.key}
              href={c.href}
              className={cls}
              aria-label={c.ariaLabel}
              aria-current={c.isSelected ? 'date' : undefined}
            >
              <span className={s.dayNum}>{c.dayNum}</span>
              {marks}
            </a>
          )
        })}
      </div>
      <div className={s.calFoot}>
        <span className={s.calStat}>
          本月 {cal.monthIssueCount} 期 · {category || domain ? '匹配 ' : ''}
          {cal.monthFilteredItems} 条
        </span>
        {latestDate && (
          <a data-mm-label="最新一期" className={s.miniLink} href={buildNoveltyHref({ day: latestDate })}>
            最新一期
          </a>
        )}
      </div>
      <div className={s.legend} aria-label="日历图例">
        <span>
          <i className={`${s.dot} ${s.dot_thing}`} />
          新事物
        </span>
        <span>
          <i className={`${s.dot} ${s.dot_view}`} />
          新观点
        </span>
        <span>
          <i className={`${s.dot} ${s.dot_signal}`} />
          新信号
        </span>
        <span>
          <i className={s.dotEmpty} />
          空日
        </span>
        <span>
          <i className={s.dotWarn} />
          异常
        </span>
      </div>
    </div>
  )
}

function ItemCard({
  item,
  inTopic = false,
  inMonth = false,
  showIndex = false,
  anchorDay = '',
}: {
  item: Attributes
  inTopic?: boolean
  inMonth?: boolean
  showIndex?: boolean
  anchorDay?: string
}) {
  const showRel = item.rel !== 'new'
  const showNovelty = !showRel || item.novelty !== 'material_change'
  const evSum = item.evidenceSummary
  const isAnchor = inTopic && item.date === anchorDay
  const fromPDF = item.evidence.some((ev: Attributes) => ev.verified && /[A-Za-z]{30,}/.test(ev.quote))

  return (
    <article id={findingId(item)} className={`${s.item} ${isAnchor ? s.anchorItem : ''}`}>
      <div className={s.metaRow}>
        {inMonth && <time dateTime={item.date}>收录于 {item.date}</time>}
        <span className={`${s.catBadge} ${s[`cat_${item.category}`]}`}>{item.categoryLabel}</span>
        <span className={s.domainTag}>{item.domain}</span>
        {showRel && <span className={s.tag}>{item.relLabel}</span>}
        {showNovelty && <span className={s.tag}>{item.noveltyLabel}</span>}
        {item.origin === 'inference' && <span className={s.tagWarm}>系统推论</span>}
        {item.origin === 'external' && item.speaker && <span className={s.speaker}>{item.speaker}</span>}
        <span className={s.tag}>{item.evidence_state}</span>
        {item.event_date && <span className={s.muted}>发生于 {item.event_date}</span>}
        {showIndex && (
          <a className={s.calMobile} data-mm-label="回到发现目录" href="#finding-index">
            返回目录 ↑
          </a>
        )}
      </div>

      <h2 className={s.itemTitle}>{item.title}</h2>

      <div className={s.subMeta}>
        <span>
          新颖度 <b>{item.novelty_level}</b>
        </span>
        <span>
          潜在影响 <b>{item.impact}</b>
        </span>
        <span>{evSum.verified} 段引文已核对</span>
        {evSum.hasWarning && (
          <span className={s.warnInline}>
            <AlertTriangle size={13} aria-hidden="true" />
            引文或链接待核
          </span>
        )}
        {!inTopic && (
          <a
            data-mm-label="跨日追踪"
            className={s.trackLink}
            href={buildNoveltyHref({ topic: item.topic_id, day: item.date })}
          >
            跨日追踪
          </a>
        )}
      </div>

      <div className={s.lead}>
        <div className={s.leadCol}>
          <span className={s.leadLabel}>发生了什么</span>
          <p>{item.analysis.what}</p>
        </div>
        <div className={s.leadCol}>
          <span className={s.leadLabel}>新在哪</span>
          <p>{item.analysis.whats_new}</p>
        </div>
      </div>

      <div className={s.folds}>
        <details className={s.fold}>
          <summary data-mm-label="解读与追问">解读与追问</summary>
          <dl className={s.dl}>
            <div>
              <dt>过去怎样</dt>
              <dd>{item.analysis.past}</dd>
            </div>
            <div>
              <dt>为什么是现在</dt>
              <dd>{item.analysis.why_now}</dd>
            </div>
            <div>
              <dt>挑战了什么旧看法</dt>
              <dd>{item.analysis.challenges}</dd>
            </div>
            <div>
              <dt>潜在影响</dt>
              <dd>{item.analysis.impact}</dd>
            </div>
            <div>
              <dt>接下来看什么</dt>
              <dd>{item.analysis.next}</dd>
            </div>
            {item.falsifier && (
              <div>
                <dt>什么会改变这个判断</dt>
                <dd>{item.falsifier}</dd>
              </div>
            )}
            {item.novelty === 'world_first' && item.first_basis && (
              <div>
                <dt>首发核证范围</dt>
                <dd>{item.first_basis}</dd>
              </div>
            )}
          </dl>
        </details>

        <details className={s.fold}>
          <summary data-mm-label="查看原文与出处">查看原文与出处</summary>
          {fromPDF && <p className={s.extraction}>论文摘录保留了原件的断行和空格，可打开原文对照排版。</p>}
          <ul className={s.evList}>
            {item.evidence.map((ev: Attributes, idx: number) => (
              <li key={idx} className={s.evItem}>
                {ev.verified ? (
                  <>
                    <blockquote className={s.quote}>{ev.quote}</blockquote>
                    <div className={s.evMeta}>
                      <span>{ev.title}</span>
                      {ev.published && <span>发表于 {ev.published}</span>}
                      <span>
                        第 {ev.lineStart === ev.lineEnd ? ev.lineStart : `${ev.lineStart}-${ev.lineEnd}`} 行
                      </span>
                      {ev.url && (
                        <a
                          data-mm-label="查看原文"
                          className={s.extLink}
                          href={ev.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          查看原文 <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      )}
                      {!ev.url && ev.headerUrl && (
                        <a
                          data-mm-label="原件页头链接"
                          className={s.extLink}
                          href={ev.headerUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          原件页头链接 <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                    {ev.linkWarning && <p className={s.evWarn}>{ev.linkWarning}</p>}
                  </>
                ) : (
                  <p className={s.evWarn}>
                    <AlertTriangle size={13} aria-hidden="true" />
                    {ev.title}：{ev.warning}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </details>
        {item.evidenceSummary.verified > 0 && (
          <a
            data-mm-label="从这条发现查看同源记录与判断"
            className="r-inline"
            href={'/research?view=map&day=' + item.date + '&signal=' + encodeURIComponent(item.topic_id)}
          >
            从这条发现查看同源记录与判断 →
          </a>
        )}
        <DecisionControls kind="interest" id={item.date + ':' + item.topic_id}
          title={item.title} href={buildNoveltyHref({day:item.date, hash:findingId(item)})}
          actions={[{key:'yes',label:'感兴趣'},{key:'no',label:'不感兴趣'}]} />
        <LibraryLinks compact target={{ space: 'finding', id: item.topic_id, day: item.date, title: item.title }}/>
      </div>
    </article>
  )
}

function Notice({
  tone = 'info',
  title,
  detail,
  actionHref,
  actionLabel,
}: {
  tone?: string
  title: string
  detail?: React.ReactNode
  actionHref?: string
  actionLabel?: string
}) {
  return (
    <div
      className={`${s.notice} ${tone === 'warn' ? s.noticeWarn : ''}`}
      role={tone === 'warn' ? 'alert' : 'status'}
    >
      <p className={s.noticeTitle}>
        {tone === 'warn' && <AlertTriangle size={16} aria-hidden="true" />}
        {title}
      </p>
      {detail && <p className={s.noticeDetail}>{detail}</p>}
      {actionHref && (
        <a data-mm-label={actionLabel} className={s.actionBtn} href={actionHref}>
          {actionLabel}
        </a>
      )}
    </div>
  )
}

export default function Findings({url}: {url: URL}) {
  const data = readQuery<Attributes>('columnSocial.novelty', [Object.fromEntries(url.searchParams)])
  const { viewMode, selectedDay, category, domain, latestDate, latestValidDate } = data
  const daily =
    viewMode === 'topic' && data.topicData
      ? [...data.topicData.upTo, ...data.topicData.after]
      : viewMode === 'month'
        ? data.monthView?.groups.flatMap((g: Attributes) => g.items) || []
        : data.dayView?.items || []
  const latestHref = buildNoveltyHref({ day: latestDate || undefined })
  const clearHref = buildNoveltyHref({ day: selectedDay, mode: viewMode === 'month' ? 'month' : undefined })
  const dayModeHref = buildNoveltyHref({ day: selectedDay, category, domain })
  const monthModeHref = buildNoveltyHref({ day: selectedDay, category, domain, mode: 'month' })

  return (
    <Section kind="novelty" compact>
      <div className={s.page}>
        <div className={s.masthead}>
          <div className={s.titleGroup}>
            <h1 className="reader-sr-only">新发现</h1>
            <span className={s.issueStamp}>
              {viewMode === 'month'
                ? data.activeMonthLabel
                : viewMode === 'topic'
                  ? '跨日追踪'
                  : formatDateZh(selectedDay)}
            </span>
            {viewMode === 'day' && data.dayView?.isBackfill && <span className={s.backfill}>历史回填</span>}
          </div>

          <nav className={s.topNav} aria-label="期次与视图切换">
            <a
              data-mm-label="按日"
              className={`${s.navBtn} ${viewMode === 'day' ? s.navActive : ''}`}
              href={dayModeHref}
              aria-current={viewMode === 'day' ? 'page' : undefined}
            >
              按日
            </a>
            <a
              data-mm-label="整月"
              className={`${s.navBtn} ${viewMode === 'month' ? s.navActive : ''}`}
              href={monthModeHref}
              aria-current={viewMode === 'month' ? 'page' : undefined}
            >
              整月
            </a>
            {viewMode === 'month' ? (
              <>
                <a data-mm-label="上个月" className={s.navBtn} href={data.calendar.prevHref}>
                  上个月
                </a>
                {data.calendar.nextHref ? (
                  <a data-mm-label="下个月" className={s.navBtn} href={data.calendar.nextHref}>
                    下个月
                  </a>
                ) : (
                  <span className={`${s.navBtn} ${s.disabled}`} aria-disabled="true">
                    下个月
                  </span>
                )}
              </>
            ) : (
              <>
                {data.prevIssueDay ? (
                  <a
                    data-mm-label="上一期"
                    className={s.navBtn}
                    href={buildNoveltyHref({ day: data.prevIssueDay, category, domain })}
                  >
                    上一期
                  </a>
                ) : (
                  <span className={`${s.navBtn} ${s.disabled}`} aria-disabled="true">
                    上一期
                  </span>
                )}
                {data.nextIssueDay ? (
                  <a
                    data-mm-label="下一期"
                    className={s.navBtn}
                    href={buildNoveltyHref({ day: data.nextIssueDay, category, domain })}
                  >
                    下一期
                  </a>
                ) : (
                  <span className={`${s.navBtn} ${s.disabled}`} aria-disabled="true">
                    下一期
                  </span>
                )}
              </>
            )}
            {latestDate && (selectedDay !== latestDate || viewMode !== 'day') && (
              <a data-mm-label="回到最新" className={s.navBtn} href={latestHref}>
                回到最新
              </a>
            )}
          </nav>
        </div>

        {viewMode !== 'topic' && (
          <div className={s.filterBar}>
            <nav className={s.catRow} aria-label={`${data.scopeLabel}类别筛选`}>
              <span className={s.scopeTag}>{data.scopeLabel}</span>
              {CAT_KEYS.map((k) => {
                const active = category === k
                const count = k ? data.categoryCounts[k] : data.categoryCounts.all
                const href = buildNoveltyHref({
                  day: selectedDay,
                  category: k || undefined,
                  domain,
                  mode: viewMode === 'month' ? 'month' : undefined,
                })
                return (
                  <a
                    data-mm-label={k ? CATEGORY_LABELS[k] : '全部'}
                    key={k || 'all'}
                    href={href}
                    className={`${s.catBtn} ${active ? s.catActive : ''}`}
                    aria-current={active ? 'page' : undefined}
                  >
                    {k ? CATEGORY_LABELS[k] : '全部'} <em>{count}</em>
                  </a>
                )
              })}
              {(category || domain) && (
                <a data-mm-label="清除筛选" className={s.clearBtn} href={clearHref}>
                  清除筛选
                </a>
              )}
            </nav>

            <details className={s.domainBox}>
              <summary data-mm-label="按领域筛选" className={s.domainSummary}>
                领域 · {domain || '全部'}（{data.scopeLabel} {data.filteredTotal} 条）
              </summary>
              <div className={s.domainList}>
                <a
                  data-mm-label={'全部' + data.domainTotal}
                  href={buildNoveltyHref({
                    day: selectedDay,
                    category,
                    mode: viewMode === 'month' ? 'month' : undefined,
                  })}
                  className={`${s.domainLink} ${!domain ? s.domainActive : ''}`}
                  aria-current={!domain ? 'page' : undefined}
                >
                  全部 <em>{data.domainTotal}</em>
                </a>
                {data.domains.map((d: Attributes) => (
                  <a
                    data-mm-label={d.name}
                    key={d.name}
                    href={buildNoveltyHref({
                      day: selectedDay,
                      category,
                      domain: d.name,
                      mode: viewMode === 'month' ? 'month' : undefined,
                    })}
                    className={`${s.domainLink} ${domain === d.name ? s.domainActive : ''}`}
                    aria-current={domain === d.name ? 'page' : undefined}
                  >
                    {d.name} <em>{d.count}</em>
                  </a>
                ))}
              </div>
            </details>
          </div>
        )}

        <div className={s.layout}>
          <aside id="calendar" className={s.side} aria-label="月历导航">
            <div className={s.calDesktop}>
              <CalendarBody cal={data.calendar} latestDate={latestDate} category={category} domain={domain} />
            </div>
            <details className={s.calMobile} open={data.calOpen || undefined}>
              <summary data-mm-label="翻日历" className={s.calToggle}>
                <Calendar size={15} aria-hidden="true" />
                <span>
                  翻日历 · {data.calendar.monthLabel}（{data.calendar.monthIssueCount} 期）
                </span>
              </summary>
              <CalendarBody cal={data.calendar} latestDate={latestDate} category={category} domain={domain} />
            </details>
            {viewMode !== 'topic' && <FindingIndex items={daily} month={viewMode === 'month'} />}
          </aside>

          <section className={s.main} aria-label="新发现正文">
            {viewMode === 'day' && data.dayView && (
              <>
                {data.dayView.status === 'future' && (
                  <Notice
                    tone="warn"
                    title={`${formatDateZh(selectedDay)} 为未来日期`}
                    detail={data.dayView.error}
                    actionHref={latestHref}
                    actionLabel="回到最新"
                  />
                )}
                {data.dayView.status === 'invalid_day' && (
                  <Notice
                    tone="warn"
                    title="日期参数无效"
                    detail={data.dayView.error}
                    actionHref={latestHref}
                    actionLabel="回到最新"
                  />
                )}
                {data.dayView.status === 'corrupt' && (
                  <Notice
                    tone="warn"
                    title={`${formatDateZh(selectedDay)} 数据异常，已暂停展示`}
                    detail={data.dayView.error}
                    actionHref={
                      latestValidDate && latestValidDate !== selectedDay
                        ? buildNoveltyHref({ day: latestValidDate, category, domain })
                        : undefined
                    }
                    actionLabel={latestValidDate ? `查看最近正常一期（${latestValidDate}）` : undefined}
                  />
                )}
                {data.dayView.status === 'no_data' && (
                  <Notice title="还没有新发现" detail="有了第一期，可以在日历上按日期回看。" />
                )}
                {data.dayView.status === 'missing' && (
                  <Notice
                    title={`${formatDateZh(selectedDay)} 尚未生成`}
                    detail="该日暂无新发现记录。"
                    actionHref={latestDate ? latestHref : undefined}
                    actionLabel="回到最新"
                  />
                )}
                {data.dayView.status === 'empty' && (
                  <Notice
                    title={`${formatDateZh(selectedDay)} 无新增收录`}
                    detail={data.dayView.emptyReason}
                  />
                )}
                {data.dayView.status === 'no_match' && (
                  <Notice
                    title="当前筛选无匹配条目"
                    detail={`当日共有 ${data.dayView.totalRaw} 条新发现。`}
                    actionHref={clearHref}
                    actionLabel="清除筛选"
                  />
                )}
                {data.dayView.status === 'ok' &&
                  data.dayView.items.map((it: Attributes) => (
                    <ItemCard
                      key={`${it.date}-${it.topic_id}`}
                      item={it}
                      showIndex={daily.length > 1}
                    />
                  ))}
              </>
            )}

            {viewMode === 'month' && data.monthView && (
              <>
                {data.monthView.corruptDates.length > 0 && (
                  <Notice
                    tone="warn"
                    title={`本月有 ${data.monthView.corruptDates.length} 天数据异常`}
                    detail={data.monthView.corruptDates
                      .map((c: Attributes) => `${c.date}（${c.error}）`)
                      .join('；')}
                  />
                )}
                {data.monthView.status === 'corrupt' && data.monthView.error && (
                  <Notice tone="warn" title="月度数据读取异常" detail={data.monthView.error} />
                )}
                {data.monthView.status === 'missing' && (
                  <Notice
                    title={`${data.activeMonthLabel} 尚未生成新发现`}
                    actionHref={latestDate ? latestHref : undefined}
                    actionLabel="回到最新"
                  />
                )}
                {data.monthView.status === 'empty' && (
                  <Notice
                    title={`${data.activeMonthLabel} 暂无新增条目`}
                    detail={`本月共记录 ${data.monthView.emptyDates.length} 个空日。`}
                  />
                )}
                {data.monthView.status === 'no_match' && (
                  <Notice
                    title="本月当前筛选无匹配条目"
                    detail={`本月共有 ${data.monthView.totalRaw} 条新发现。`}
                    actionHref={clearHref}
                    actionLabel="清除筛选"
                  />
                )}
                {data.monthView.groups.map((g: Attributes) => (
                  <div key={g.date} className={s.dayGroup}>
                    <div className={s.groupHead}>
                      <a
                        data-mm-label={formatDateZh(g.date)}
                        className={s.groupDate}
                        href={buildNoveltyHref({ day: g.date, category, domain })}
                      >
                        {formatDateZh(g.date)}
                      </a>
                      {g.isBackfill && <span className={s.backfill}>历史回填</span>}
                      <span className={s.muted}>{g.items.length} 条</span>
                    </div>
                    {g.items.map((it: Attributes) => (
                      <ItemCard
                        key={`${g.date}-${it.topic_id}`}
                        item={it}
                        inMonth
                        showIndex={daily.length > 1}
                      />
                    ))}
                  </div>
                ))}
              </>
            )}

            {viewMode === 'topic' && data.topicData && (
              <>
                {data.invalidDayParam || data.isFutureDay ? (
                  <Notice tone="warn" title={data.isFutureDay ? '所选日期尚未到来':'所选日期无效'} detail="请核对原来的收录日，或从主题最新一期开始查看。"
                    actionHref={buildNoveltyHref({topic:data.topicData.slug})} actionLabel="查看主题最新记录"/>
                ) : !data.topicData.valid ? (
                  <Notice
                    tone="warn"
                    title="主题标识无效"
                    detail="无法识别该跨日追踪链接。"
                    actionHref={latestHref}
                    actionLabel="返回新发现"
                  />
                ) : data.topicData.total === 0 ? (
                  <Notice
                    title="未找到该主题记录"
                    detail="现有期次中尚未收录该主题。"
                    actionHref={latestHref}
                    actionLabel="返回新发现"
                  />
                ) : (
                  <div className={s.topicWrap}>
                    <div className={s.topicHead}>
                      <div>
                        <h2 className={s.topicTitle}>共收录 {data.topicData.total} 期</h2>
                        <p className={s.muted}>
                          截至 {formatDateZh(data.topicData.anchorDay)} 收录 {data.topicData.upTo.length}{' '}
                          条，此后新增 {data.topicData.after.length} 条
                        </p>
                      </div>
                      <a
                        data-mm-label="返回当日"
                        className={s.navBtn}
                        href={buildNoveltyHref({ day: data.topicData.anchorDay })}
                      >
                        返回当日
                      </a>
                    </div>

                    {!data.topicData.upTo.some((it: Attributes) => it.date === data.selectedDay) && (
                      <Notice title="所选日期没有此主题的记录" detail="下方仅列出其他日期的同主题记录，每条均按实际收录日显示。" />
                    )}
                    <div className={s.phaseHead}>当时的记录</div>
                    {data.topicData.upTo.length === 0 ? (
                      <Notice title="截至该日尚未收录此主题" detail="以下为该日之后的新增进展。" />
                    ) : (
                      data.topicData.upTo.map((it: Attributes) => (
                        <div key={`up-${it.date}`} className={s.timelineEntry}>
                          <div className={s.timelineBar}>
                            <a
                              data-mm-label={formatDateZh(it.date)}
                              className={s.groupDate}
                              href={buildNoveltyHref({ day: it.date })}
                            >
                              {formatDateZh(it.date)}
                            </a>
                            {it.date === data.topicData.anchorDay && (
                              <span className={s.anchorBadge}>所选日期</span>
                            )}
                            {it.is_backfill && <span className={s.backfill}>历史回填</span>}
                            {it.date !== data.topicData.anchorDay && (
                              <a
                                data-mm-label="以此日为界"
                                className={s.miniLink}
                                href={buildNoveltyHref({ topic: data.topicData.slug, day: it.date })}
                              >
                                以此日为界
                              </a>
                            )}
                          </div>
                          <ItemCard
                            item={it}
                            inTopic
                            anchorDay={data.topicData.anchorDay}
                          />
                        </div>
                      ))
                    )}

                    <div className={s.phaseHead}>此后进展</div>
                    {data.topicData.after.length === 0 ? (
                      <p className={s.afterEmpty}>
                        {data.topicData.total === 1
                          ? '目前仅收录 1 期，暂无后续进展。'
                          : '所选日之后暂无新记录。'}
                      </p>
                    ) : (
                      data.topicData.after.map((it: Attributes) => (
                        <div key={`af-${it.date}`} className={s.timelineEntry}>
                          <div className={s.timelineBar}>
                            <a
                              data-mm-label={formatDateZh(it.date)}
                              className={s.groupDate}
                              href={buildNoveltyHref({ day: it.date })}
                            >
                              {formatDateZh(it.date)}
                            </a>
                            {it.is_backfill && <span className={s.backfill}>历史回填</span>}
                            <a
                              data-mm-label="以此日为界"
                              className={s.miniLink}
                              href={buildNoveltyHref({ topic: data.topicData.slug, day: it.date })}
                            >
                              以此日为界
                            </a>
                          </div>
                          <ItemCard
                            item={it}
                            inTopic
                            anchorDay={data.topicData.anchorDay}
                          />
                        </div>
                      ))
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </div>
    </Section>
  )
}
