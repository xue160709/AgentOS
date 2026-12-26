// Adapted from IntelligentOS-APP agentos/ui/components/DeskTools.tsx (MIT).
import { useLayoutEffect, useRef, useState } from 'react'
import type { Attributes } from '../client/types'
import { href, route, shortItem } from '../../shared/catalog.js'
import { internalRoute } from '../../../writing-ui/writing/routes'
import { deskName, message, useReaderHost, type Mark } from '../../host'
import { resolvePins, useResolved } from '../../../writing-ui/agentos/ui/links/client'
import { readTarget, samePin, type Pin, type Resolution } from '../../../writing-ui/agentos/ui/links/types'

export type DeskAngle = { name: string; plan: string }
export type DeskMark = Mark & { pin?: Pin; slot?: string; kind?: string; angle?: DeskAngle }
export const markKey = (entry: DeskMark) => entry.slot || entry.id

// 保留业务页的日期、版本和定位锚点，只允许阅读器已挂载的站内路由。
// 普通 /read 资料仍走索引核对，不能通过自带的 URL 绕过版本检查。
const pagePath = /^\/(?:today|decisions|runs|pitches|novelty|followers|worldState|Ontology|original\/[A-Za-z0-9._-]+|hci(?:\/needs)?|library(?:\/[a-z]+)?|attention(?:\/entity\/[^/]+)?|discovery(?:\/[^/]+)?|research(?:\/(?:B-\d{4}-\d\d-\d\d-\d{1,5}|q-\d{8}-\d{1,6}|(?:judgment|mission|board)-[a-zA-Z0-9._-]+))?)$/
export function directURL(item: Attributes) {
  const { id, url } = item
  if (typeof id !== 'string') return ''
  if (/^deep-[a-f0-9]{64}$/.test(id)) return route(id)
  if (id.startsWith('local:') && id.length > 6 && !/[\\\x00-\x1f]/.test(id) &&
      id.slice(6).split('/').every(part => !!part && !part.startsWith('.')))
    return href('/library/report', { view: 'local', issue: id.slice(6) })
  if (typeof url === 'string' && internalRoute(url) && !/[\x00-\x1f\x7f]/.test(url) &&
      pagePath.test(url.split(/[?#]/, 1)[0])) return url
  if (/^B-\d{4}-\d\d-\d\d-\d{1,5}$/.test(id)) return '/research/' + encodeURIComponent(id)
  if (/^record-(?:0|[1-9]\d{0,15})$/.test(id)) return route(id)
  return ''
}

export function itemURL(item: Attributes, currentId = item.id) {
  const address = directURL(item)
  if (address) return address
  const path = route(item.id)
  const suffix = typeof item.url === 'string' && internalRoute(item.url) &&
    item.url.split(/[?#]/, 1)[0] === path ? item.url.slice(path.length) : ''
  return route(currentId) + suffix
}

export function bookmark(item: Attributes): DeskMark {
  const { id, title, kind, day, grp } = shortItem(item)
  const mark: DeskMark = { id, title, url: itemURL(item), group: grp || '', date: day || '' }
  if (kind) mark.kind = kind
  if (kind && !directURL(item) && typeof item.linkHash === 'string' && /^[a-f0-9]{64}$/.test(item.linkHash)) {
    mark.pin = {
      space: 'read', id, title: item.linkTitle || item.title, kind, day: day || '',
      group: grp || '', hash: item.linkHash,
    }
  }
  return mark
}

export function verifiedPin(mark: DeskMark, result?: Resolution): Pin | undefined {
  const p = result?.pin
  if (!p || p.space !== 'read' || (result.status !== 'ok' && result.status !== 'moved')) return
  if ((mark.kind && p.kind !== mark.kind) || (mark.date && mark.date !== p.day)) return
  if (mark.pin) {
    if (mark.pin.hash !== p.hash || (result.status === 'ok' && !samePin(mark.pin, p))) return
    return p
  }
  if (p.id !== mark.id) return
  if (p.kind === 'note') {
    const quote = result.passages?.[0]?.text
    if (quote && mark.title === '《' + p.title + '》 ' + quote.slice(0, 100)) return p
  } else if (mark.title === p.title) return p
}

export function updateMarks(saved: DeskMark[], previous: DeskMark | undefined, next: DeskMark | null): DeskMark[] {
  if (previous) {
    const key = markKey(previous)
    return next ? saved.map(r => markKey(r) === key ? next : r) : saved.filter(r => markKey(r) !== key)
  }
  if (!next) return saved
  // 同编号被来源复用后，旧版本及其笔记仍保留，用独立键编辑或移除。
  const fresh = saved.some(r => markKey(r) === next.id)
    ? { ...next, slot: next.id + '@' + crypto.randomUUID() } : next
  return [fresh, ...saved]
}

// 一次操作覆盖原件核对和宿主落盘。同步锁挡住同一轮事件中的二次提交或取消，
// 身份变更和卸载后不再用旧回执收起当前编辑器。跨组件的写入互斥由宿主处理。
export function useDeskWrite(identity: string) {
  const host = useReaderHost()
  const { settings: { saved }, call, sourceId, patch, notify } = host
  const latest = useRef(saved)
  const request = useRef<symbol | null>(null)
  const [saving, setSaving] = useState(false)
  useLayoutEffect(() => { latest.current = saved }, [saved])
  useLayoutEffect(() => {
    setSaving(false)
    return () => { request.current = null }
  }, [identity, call, sourceId])
  const writing = () => request.current !== null

  async function write(previous: DeskMark | undefined, value: DeskMark | null, verify = false) {
    if (writing()) return false
    const operation = Symbol()
    request.current = operation
    const current = () => request.current === operation
    setSaving(true)
    try {
      let next = value
      if (next && verify) {
        let resolution: Resolution | undefined
        try { [resolution] = await resolvePins([readTarget(next.id)]) }
        catch {
          if (current()) notify('暂时无法核对收藏，请重试。')
          return false
        }
        if (!current()) return false
        const target = next
        if (latest.current.some(r => r.id === target.id && !saved.includes(r))) {
          notify('收藏已变化，请核对后重试。')
          return false
        }
        const pin = verifiedPin(target, resolution)
        if (!pin) {
          notify('来源已变化或无法定位，请重新读取后再收藏。')
          return false
        }
        next = { ...target, pin }
      }
      // 同步旧宿主返回 void。只有明确拒绝或抛错才按保存失败处理。
      const accepted = await patch({ saved: updateMarks(latest.current, previous, next) })
      if (accepted === false || !current()) return false
      const scope = deskName(host)
      if (!next) notify('已从' + scope + '移除')
      else if (next.note !== previous?.note) notify('笔记已保存到' + scope)
      else notify('已保存到' + scope)
      return true
    } catch (error) {
      if (current()) notify('更改未保存，请重试。' + message(error))
      return false
    } finally {
      if (current()) {
        request.current = null
        setSaving(false)
      }
    }
  }
  return { write, saving, writing }
}

export function useBookmark(item: Attributes) {
  const { settings: { saved } } = useReaderHost()
  const target = bookmark(item)
  const candidates = (saved as DeskMark[]).filter(row =>
    (row.id === target.id || (target.pin && row.pin?.hash === target.pin.hash)) &&
    (!row.kind || !target.kind || row.kind === target.kind) && directURL(row) === directURL(target))
  const checks = candidates.filter(row => row.pin && (!target.pin || (row.pin.id !== target.id && row.pin.hash === target.pin.hash)))
  const { result, failed, retry } = useResolved(checks.map(row => row.pin!))
  const mark = candidates.find(row => {
    if (!row.pin) return row.title === target.title && (!row.date || row.date === target.date)
    if (target.pin && samePin(row.pin, target.pin)) return true
    const current = verifiedPin(row, result?.[checks.indexOf(row)])
    return !!current && (target.pin ? samePin(current, target.pin) : current.id === target.id && row.title === target.title)
  })

  const { write, saving, writing } = useDeskWrite(JSON.stringify(target))
  async function put(update: { note?: string; angle?: DeskAngle | null } = {}) {
    if (writing() || failed || (checks.length && !result)) return false
    const next: DeskMark = { ...(mark || target) }
    if (update.angle === null) delete next.angle
    else if (update.angle) next.angle = update.angle
    if (update.note !== undefined) next.note = update.note
    return write(mark, next, !mark && !target.pin && !directURL(target))
  }
  return { mark, put, failed, retry, write, saving, writing, checking: saving || (!!checks.length && !result && !failed) }
}

export function savedMarkdown(saved: DeskMark[], results: (Resolution | undefined)[] = []) {
  return saved.map((item, i) => {
    const pin = verifiedPin(item, results[i])
    const url = pin ? itemURL(item, pin.id) : directURL(item)
    return [
      '## ' + item.title, [item.group, item.date].filter(Boolean).join(' · '),
      item.angle && '### ' + item.angle.name, item.angle?.plan, item.note?.trim(),
      url && '[回到资料](' + url.replaceAll(' ', '%20').replaceAll('(', '%28').replaceAll(')', '%29') + ')',
    ].filter(Boolean).join('\n\n')
  }).join('\n\n')
}
