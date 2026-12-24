import { offset, platforms, type RecordsByPlatform } from '../model/followers'
import { localDate, type Publication } from './types'

export const channels = [
  ...platforms.map(([id, name]) => ({ id: String(id), name: String(name) })),
  { id: 'website', name: '官网' },
]
export const channelName = (platform: string) => channels.find((c) => c.id === platform)?.name || '其他'
export const statusText = { published: '已发布', draft: '已导入草稿箱', pushed: '已推送官网仓库' }

export function metric(input: string) {
  const v = input.trim()
  if (!v) return undefined
  if (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v)))
    throw Error('阅读量和互动量请填写非负整数，或留空。')
  return Number(v)
}

export function validPublicationDay(day: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    offset(day, 0) === day &&
    day <= localDate()
  )
}

export function dayDelta(data: RecordsByPlatform, post: Publication) {
  if (post.state !== 'published' || !validPublicationDay(post.day)) return null
  const series = data[post.platform]
  const current = series?.[post.day]
  const previous = series?.[offset(post.day, -1)]
  return Number.isSafeInteger(current) && Number.isSafeInteger(previous) ? current - previous : null
}
