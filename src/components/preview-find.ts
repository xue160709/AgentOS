// 只处理预览已读入的文本。仅记录当前命中的位置，避免高频字产生大量 DOM 节点。
export function findPreviewMatch(text: string, query: string, index: number) {
  let total = 0
  let start = -1
  let end = -1
  if (query) {
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
    let match
    while ((match = pattern.exec(text)) !== null) {
      if (total === index) {
        start = match.index
        end = start + match[0].length
      }
      total++
    }
  }
  return { total, start, end }
}
