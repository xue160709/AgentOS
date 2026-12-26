import type { Attributes } from '../client/types'
import { ArrowUpRight, FileText, ChevronDown } from 'lucide-react'
import { href, route } from '../../shared/catalog.js'
import { localDay } from '../model/research/records-shared'
import { bulletin } from '../client/research'

export const hub = (view: string, extras: Attributes = {}) =>
  href('/research', { view: view === 'questions' ? '' : view, ...extras })
export const time = (stamp: string) =>
  localDay(stamp) ? new Date(Date.parse(stamp) + 28800000).toISOString().slice(11, 16) : ''
export const briefDate = (s: string) => s?.slice(5).replace('-', '.')
export const num = (n: number) => Number(n || 0).toLocaleString('en-US')
export function Title({
  title,
  link,
  action,
  small = false,
}: {
  title: React.ReactNode
  link?: string
  action?: string
  small?: boolean
}) {
  const H = small ? 'h3' : 'h2'
  return (
    <div className="r-heading">
      <H>{title}</H>
      {link && (
        <a data-mm-label={action || '查看全部'} href={link}>
          {action || '查看全部'} <ArrowUpRight size={15} />
        </a>
      )}
    </div>
  )
}
export function Fold({
  title,
  children,
  count,
  open = false,
}: {
  title: React.ReactNode
  children: React.ReactNode
  count?: number | string
  open?: boolean
}) {
  return (
    <details className="r-fold" open={open || undefined}>
      <summary data-mm-label={typeof title === 'string' ? title : '展开说明'}>
        {title}
        {count !== undefined && <small>{count}</small>}
        <ChevronDown size={16} />
      </summary>
      <div>{children}</div>
    </details>
  )
}
const deliveryLabels: Record<string, string> = {
  has_results: '已核对',
  partial: '部分覆盖',
  confirmed_empty: '确认空',
  awaiting_index: '待入阅读站',
  archive: '档案 · 待核版',
  ambiguous: '收录版本有冲突',
  unavailable: '尚无已核版',
}
export function Issues({ day, full = false, checking = false }: { day: string; full?: boolean; checking?: boolean }) {
  const rows = bulletin(day)
  return (
    <section className="r-issues" id="edition-reports">
      <Title title="当日底稿" link={href('/library/report', { day })} action="按日期查阅" />
      <div className="r-issues-grid">
        {rows.map((r) => {
          const target = r.id ? route(r.id) : r.state === 'ambiguous' ? href('/library/report', { group:r.grp, day })
            : r.local ? href('/library/report', { view:'local', issue:r.local }) : ''
          const Tag = target ? 'a' : 'div'
          return (
            <Tag
              key={r.key}
              data-mm-label={target ? r.grp : undefined}
              href={target || undefined}
              className={'r-issue ' + r.state}
            >
              <div>
                <FileText size={16} />
                <strong>{r.grp}</strong>
                {target && <ArrowUpRight size={15} />}
              </div>
              <span>
                {deliveryLabels[r.state]} {r.time && '· ' + time(r.time)}
              </span>
              {full && (r.summary || r.reason) && <p>{r.summary || r.reason}</p>}
              {!r.id && target && <p>{r.state === 'ambiguous' ? '查看同日版本 →' : '阅读本地原稿 →'}</p>}
            </Tag>
          )
        })}
      </div>
      {!rows.length && <p className="r-quiet">本项目未提供该日的交付回执。</p>}
      {rows.some((r) => ['archive', 'unavailable', 'awaiting_index', 'ambiguous'].includes(r.state)) && (
        <p className="r-quiet">
          未核齐的版本只作档案入口。
          {!checking && <a data-mm-label="核对交付时间与缺口" href={hub('methods', { day })}>
            核对交付时间与缺口 →
          </a>}
        </p>
      )}
    </section>
  )
}

export const statusNames: Record<string, string> = {
  open: '待核',
  partial: '部分回答',
  answered: '已回答',
  negative: '负结果',
  paused: '已暂停',
  stopped: '已停止',
  closed: '已结案',
  expired: '已过期',
  withdrawn: '已撤回',
  waiting: '等待中',
  completed: '已完成',
  active: '进行中',
  proposed: '草案',
  published: '已发布',
  retired: '已退出',
  maintained: '维持',
  registered: '登记',
  strengthened: '支持增强',
  narrowed: '收窄',
  weakened: '支持减弱',
  reversed: '反转',
  unknown: '仍待核定',
  positive: '正向证实',
  mixed: '混合结果',
  superseded: '已被替代',
  invalidated: '已失效',
  merged: '已合并',
  duplicate: '重复项',
  obsolete: '已过时',
}
export const stateName = (s: string) => (Object.hasOwn(statusNames, s) ? statusNames[s] : '待确认')
export const eventKindNames: Record<string, string> = {
  backfill: '历史补漏',
  answer: '进展回执',
  negative: '负结果回执',
  split: '拆分子项',
  pause: '暂停追查',
  stop: '停止追查',
  reopen: '重新开启',
  extend: '观察延期',
  close: '结案归档',
  expire: '观察到期',
}
