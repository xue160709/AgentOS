export const platforms = [
  ['bilibili', 'B站', '#3985d5'],
  ['xhs', '小红书', '#eb687c'],
  ['douyin', '抖音', '#65758e'],
  ['channels', '视频号', '#eb9b36'],
  ['wechat', '公众号', '#1aaa88'],
  ['youtube', 'YouTube', '#aa80db'],
] as const
export type RecordsByPlatform = Record<string, Record<string, number>>
export const storageKey = 'agentos:followers:v1'
export function offset(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
}
