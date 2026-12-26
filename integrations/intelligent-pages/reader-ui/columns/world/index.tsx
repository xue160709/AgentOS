import { Section } from '../../ui/components/Section'
import type { Dashboard, Research } from './types'
import {
  Block,
  Empty,
  Filter,
  SearchBox,
  usePage,
  useSectionLinks,
  Warnings,
  worldUrl,
} from './ui/shared'
import { WorldMap, Updates } from './ui/Map'
import { TimeMachine } from './ui/TimeMachine'
import { Trends } from './ui/Trends'
import { Opportunities } from './ui/Opportunities'
import './ui/world.css'

const tabs = [
  ['', '世界地图'],
  ['time', '时间回溯'],
  ['trends', '技术演进'],
  ['research', '研究机会'],
]
export default function WorldState(_props: { url: URL }) {
  return (
    <Section kind="worldState" compact>
      <div className="ks ws">
        <Block<Dashboard> method="columnWorld.dashboard">{(data) => <Workspace data={data} />}</Block>
      </div>
    </Section>
  )
}

function Workspace({ data }: { data: Dashboard }) {
  const { get, go } = usePage()
  const tab = get('tab')
  const tabLink = useSectionLinks(
    'world',
    tab,
    !get('event') && !get('series') && !get('indicator') && !get('cap') && !get('criterion'),
  )
  const domain = data.domains.find((d) => d.id === get('domain'))
  const q = get('q')
  const selected = { domain: domain?.id, year: get('year'), month: get('month') }
  const context = { data, domain, q }
  return (
    <>
      <nav className="localNav" aria-label="世界状态栏目">
        {tabs.map(([id, label]) => (
          <a
            data-mm-label={label}
            key={id}
            href={tabLink(id, worldUrl({ ...selected, tab: id }))}
            aria-current={tab === id ? 'page' : undefined}
          >
            {label}
          </a>
        ))}
        <a
          data-mm-label="数据与更新"
          className="ks-spacer"
          href={worldUrl({ ...selected, tab: 'updates' })}
          aria-current={tab === 'updates' ? 'page' : undefined}
        >
          数据与更新
        </a>
      </nav>
      <Warnings items={data.warnings} />
      {tab !== 'updates' && (
        <div className="ks-tools">
          <Filter
            label="领域"
            value={domain?.id || ''}
            options={[['', '全部领域'], ...data.domains.map((d) => [d.id, d.label] as [string, string])]}
            onChange={(v) =>
              go({
                domain: v,
                group: null,
                event: null,
                series: null,
                indicator: null,
                compare: null,
                cap: null,
                criterion: null,
                mode: null,
                measure: null,
                test: null,
                op: null,
                goal: null,
                kind: null,
                state: null,
                coverage: null,
                condition: null,
                type: null,
              })
            }
          />
          <SearchBox
            placeholder={
              tab === 'trends'
                ? '名称、指标或测试条件'
                : tab === 'research'
                  ? {
                      papers: '论文题名、DOI、条目或能力',
                      changes: '变化日期、能力或协议',
                      conditions: '筛选论文判据',
                      radar: '语音论文题名、DOI 或内容',
                      gaps: '能力名称或未关联的阻碍项',
                    }[get('part')] || '查找复验案例'
                  : tab === 'time'
                    ? '事件或能力'
                    : '领域、事件、指标或年鉴'
            }
            value={q}
            onSearch={(v) =>
              go({ q: v, event: null, series: null, indicator: null, cap: null, criterion: null })
            }
          />
          <span className="ks-meta">资料更新于 {data.updated || '未知'}</span>
        </div>
      )}
      {get('domain') && !domain ? (
        <Empty reset={worldUrl({ tab })}>未找到这个领域。</Empty>
      ) : tab === 'updates' ? (
        <Updates data={data} />
      ) : tab === 'time' || tab === 'research' ? (
        <Block<Research>
          method="columnWorld.research"
          fallback={tab === 'time' ? <TimeMachine {...context} /> : null}
        >
          {(research) => (
            <>
              <Warnings items={research.warnings} />
              {tab === 'time' ? (
                <TimeMachine {...context} research={research} />
              ) : (
                <Opportunities {...context} research={research} />
              )}
            </>
          )}
        </Block>
      ) : tab === 'trends' ? (
        <Trends {...context} />
      ) : (
        <WorldMap {...context} />
      )}
    </>
  )
}
