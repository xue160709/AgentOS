import type { Attributes } from '../client/types'
/**
 * Browser-safe remark/rehype plugins extracted from `report-cards.js`
 * (zero Node.js dependencies).
 */

const code = /〔(P:[A-Za-z0-9._-]+|T:[a-f0-9]{16}#[a-zA-Z0-9_-]+|[a-f0-9]{16}#n\d+)〕/g

// Some archived issues have an extra readership cell before the final citation.
// GFM would discard cells outside the header width, including the cited source.
export function keepOverflowCells() {
  return function visit(node: Attributes) {
    if (node.type !== 'table') {
      node.children?.forEach(visit)
      return
    }
    const headers = node.children[0]?.children
    const width = headers?.length
    if (!width) return
    const sourceLast = width > 1 && headers.at(-1).children[0]?.value?.trim() === '依据'
    for (const row of node.children.slice(1)) {
      const extra = row.children.length - width
      if (extra <= 0) continue
      const at = sourceLast ? width - 1 : width
      const into = row.children[at - 1]
      for (const cell of row.children.splice(at, extra)) {
        if (!cell.children.length) continue
        if (into.children.length) into.children.push({ type: 'break' })
        into.children.push(...cell.children)
      }
    }
  }
}

const skipNode = (node: Attributes) => ['a', 'pre', 'code'].includes(node.tagName)

// A product often appears in a list of names before its full entry. Land on
// the row with its description, even if the list is the first citation.
function productRows(tree: Attributes, cards: Map<string, Attributes>) {
  const targets = new Map()
  if (![...cards.values()].some((c) => c.kind === 'product')) return targets
  function visit(node: Attributes) {
    if (skipNode(node)) return
    if (node.tagName === 'li') {
      const first = node.children.find((c: Attributes) => c.type === 'text' && c.value.trim())
      const leading = first?.value.match(/^\s*(〔P:[A-Za-z0-9._-]+〕)/)
      const card = leading && cards.get(leading[1])
      if (card?.prior && !targets.has(card.id)) targets.set(card.id, first)
    }
    if (node.tagName === 'tr') {
      const cell = node.children.find((n: Attributes) => n.tagName === 'td')
      for (const text of cell?.children || []) {
        if (text.type !== 'text' || !text.value.includes('〔P:')) continue
        for (const [token] of text.value.matchAll(code)) {
          const card = cards.get(token)
          if (card?.kind === 'product' && !targets.has(card.id)) targets.set(card.id, text)
        }
      }
      return
    }
    node.children?.forEach(visit)
  }
  visit(tree)
  return targets
}

// Replace plain text only. Markdown links, code examples and source files are untouched.
export function linkCards({ cards }: { cards: Map<string, Attributes> }) {
  return (tree: Attributes) => {
    const seen = new Set()
    const targets = productRows(tree, cards)
    function insert(node: Attributes) {
      if (node.type === 'text' && node.value.includes('〔')) {
        const parts = []
        let from = 0
        for (const found of node.value.matchAll(code)) {
          const card = cards.get(found[0])
          if (!card) continue
          if (found.index > from) parts.push({ type: 'text', value: node.value.slice(from, found.index) })
          const properties: { href: string; title: string; className: string[]; id?: string } = {
            href: '/read/' + card.id,
            title: card.original + ' ' + card.title,
            className: ['cardCitation'],
          }
          const target = targets.get(card.id)
          if (!seen.has(card.id) && (!target || target === node)) {
            properties.id = card.anchor
            seen.add(card.id)
          }
          let label = card.kind === 'product' ? (target === node ? '产品卡' : card.title) : card.label
          if (card.prior) {
            const date = card.prior.slice(5).replace('-', '/')
            label = target === node ? '往期 ' + date : card.original.slice(3, -1) + ' · ' + date
            properties.className.push('priorCard')
            properties.title = '往期产品卡 · ' + card.prior + ' · ' + properties.title
          }
          parts.push({ type: 'element', tagName: 'a', properties, children: [{ type: 'text', value: label }] })
          from = found.index + found[0].length
        }
        if (from) {
          if (from < node.value.length) parts.push({ type: 'text', value: node.value.slice(from) })
          return parts
        }
      }
      if (node.children && !skipNode(node)) node.children = node.children.flatMap(insert)
      return [node]
    }
    insert(tree)
  }
}
