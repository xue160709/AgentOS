import type { Attributes } from '../client/types'
import { ArrowRight, ArrowUpRight, CalendarDays, Newspaper } from 'lucide-react'
import { latestReports, recent } from '../client/data'
import { groupsForReports, language } from '../../shared/format.js'
import { route, href, shortItem, number } from '../../shared/catalog.js'
import { Save } from './DeskTools'

const groupUrl = (grp: string) => href('/library/report', { group: grp })

function Paper({ x, archive = false }: { x: Attributes; archive?: boolean }) {
  return (
    <article className="paperTile">
      <div className="split">
        <a data-mm-label={x.grp} className="meta" href={groupUrl(x.grp)}>
          {x.grp} {language(x) || ''} <ArrowUpRight size={12} />
        </a>
        <Save item={shortItem(x)} />
      </div>
      <time>{x.day}</time>
      <h3>
        <a data-mm-label={archive ? x.title : x.lead || x.title} href={route(x.id)}>
          {archive ? x.title : x.lead || x.title}
        </a>
      </h3>
      {archive && x.lead && <p>{x.lead}</p>}
      <a data-mm-label="读这一期" className="paperLink" href={route(x.id)}>
        读这一期 <ArrowRight size={14} />
      </a>
    </article>
  )
}
export function Periods({ rows }: { rows: Attributes[] }) {
  return (
    <div className="paperGrid archiveGrid">
      {rows.map((x) => (
        <Paper x={x} key={x.id} archive />
      ))}
    </div>
  )
}

export function Newsstand({ groups, day }: { groups: Attributes[]; day: string }) {
  const latest = latestReports()
  const threads = recent('thread', 4)
  const main = threads[0]
  const counts = Object.fromEntries(groups.map((g) => [g.grp, g.n]))
  const all = groupsForReports(latest)
  return (
    <>
      {main && (
        <section className="frontPage">
          <div>
            <div className="eyebrow">
              <Newspaper size={17} />
              今日主线 <span>/</span> {main.day}
            </div>
            <h1>
              <a data-mm-label={main.title} href={route(main.id)}>
                {main.title}
              </a>
            </h1>
            <p>{main.lead}</p>
            <a data-mm-label="看几份日报怎么说" className="readMore" href={route(main.id)}>
              看几份日报怎么说 <ArrowRight size={15} />
            </a>
          </div>
          <div>
            {threads
              .slice(1)
              .filter((x) => x.day === main.day)
              .map((x) => (
                <a data-mm-label={x.title} key={x.id} href={route(x.id)}>
                  {x.title}
                  <ArrowUpRight size={16} />
                </a>
              ))}
            <a
              data-mm-label="查看当天全部报告"
              className="dayLink"
              href={href('/library/report', { day: main.day })}
            >
              <CalendarDays size={15} />
              查看 {main.day} 当天全部报告
            </a>
          </div>
        </section>
      )}
      <div className="shelfTitle issueTitle">
        <div>
          <h2>各栏最新一期</h2>
          <span>按各自出刊日期展示</span>
        </div>
        {day && (
          <a data-mm-label={'只看' + day} href={href('/library/report', { day })}>
            只看 {day} →
          </a>
        )}
      </div>
      {all.map(([name, items]) =>
        name === '四份日报' ? (
          <div className="paperGrid" key={name}>
            {items.map((x) => (
              <Paper key={x.id} x={x} />
            ))}
          </div>
        ) : (
          <section className="bulletin" key={name}>
            <h3>{name}</h3>
            <div>
              {items.map((x) => (
                <div className="paperRow" key={x.id}>
                  <a data-mm-label={x.grp} className="columnName" href={groupUrl(x.grp)}>
                    {x.grp} {language(x) || ''}
                    <small>{number(counts[x.grp])} 篇</small>
                  </a>
                  <a data-mm-label={x.lead || x.title} className="newsline" href={route(x.id)}>
                    {x.lead || x.title}
                  </a>
                  <a data-mm-label={x.day} className="dateText" href={route(x.id)}>
                    {x.day} <ArrowUpRight size={13} />
                  </a>
                </div>
              ))}
            </div>
          </section>
        ),
      )}
    </>
  )
}
