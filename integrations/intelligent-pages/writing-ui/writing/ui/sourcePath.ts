import { pathOf, type Pin, type Resolution } from '../../agentos/ui/links/types'

// 编号调整后只允许跟随同内容、同版本且唯一的来源，不能使用指回旧编号的链接。
export function verifiedSourcePath(saved: Pin, result: Resolution) {
  const current = result.pin
  if (!current || !saved.hash || saved.hash !== current.hash || current.space !== saved.space ||
      current.version !== saved.version || saved.day !== current.day) return ''
  if (result.status === 'ok' && current.id === saved.id) return pathOf(saved)
  if (result.status === 'moved') return pathOf(current)
  return ''
}
