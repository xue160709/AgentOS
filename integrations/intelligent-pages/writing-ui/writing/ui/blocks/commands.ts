import { Fragment, type Node } from 'prosemirror-model'
import { Selection, TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import { closeHistory } from 'prosemirror-history'
import { isList, n, schema } from './schema'

export type Kind =
  | 'text'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bullet'
  | 'number'
  | 'task'
  | 'quote'
  | 'code'
  | 'divider'
  | 'table'
  | 'image'
  | 'math'
  | 'mermaid'
export type Block = { from: number; to: number; node: Node; parent: Node; start: number; index: number }

export function blockAt(doc: Node, pos: number): Block {
  const $pos = doc.resolve(pos)
  // A list entry moves with its nested list. Quote contents and the cells
  // of a table share one outer handle.
  let depth = 0
  for (let i = $pos.depth; i >= 1; i--) {
    if ($pos.node(i).type === n.list_item) {
      depth = i - 1
      break
    }
  }
  const parent = $pos.node(depth)
  const index = Math.min(parent.childCount - 1, $pos.index(depth))
  const from = $pos.posAtIndex(index, depth)
  const node = parent.child(index)
  return { from, to: from + node.nodeSize, node, parent, start: $pos.start(depth), index }
}

export function kindOf(block: Block): Kind | undefined {
  const { node, parent } = block
  if (node.type === n.list_item)
    return node.attrs.checked != null ? 'task' : parent.type === n.ordered_list ? 'number' : 'bullet'
  if (node.type === n.heading) return ('h' + Math.min(3, node.attrs.level)) as Kind
  if (node.type === n.paragraph)
    return node.firstChild?.type === n.image && node.childCount === 1 ? 'image' : 'text'
  if (node.type === n.blockquote) return 'quote'
  if (node.type === n.code_block) return 'code'
  if (node.type === n.horizontal_rule) return 'divider'
  if (node.type === n.table) return 'table'
  if (node.type === n.source && ['math', 'mermaid'].includes(node.attrs.kind)) return node.attrs.kind
}

export function canTurn(node: Node): boolean {
  if (node.type === n.list_item || node.type === n.blockquote)
    return node.childCount === 1 && canTurn(node.firstChild!)
  return (
    node.isTextblock &&
    !node.content.content.some((item) => item.isAtom && !item.isText && item.type !== n.hard_break)
  )
}
export function newTable() {
  return n.table.create(
    null,
    [n.table_header, n.table_cell, n.table_cell].map((cell) =>
      n.table_row.create(
        null,
        Array.from({ length: 3 }, () => cell.create(null, n.paragraph.create())),
      ),
    ),
  )
}
function convert(kind: Kind, node: Node) {
  const source = node.type === n.list_item || node.type === n.blockquote ? node.firstChild! : node
  const content = source.content
  const origin = node.attrs.origin
  const p = n.paragraph.create({ origin }, content)
  if (kind === 'divider') return n.horizontal_rule.create()
  if (kind === 'table') return newTable()
  if (kind === 'quote') return n.blockquote.create({ origin }, p)
  if (kind === 'code') {
    const text = source.textBetween(0, source.content.size, '\n', '\n')
    return n.code_block.create({ origin }, text ? schema.text(text) : null)
  }
  if (kind.startsWith('h')) return n.heading.create({ origin, level: Number(kind[1]) }, content)
  if (kind === 'bullet' || kind === 'number' || kind === 'task') {
    return (kind === 'number' ? n.ordered_list : n.bullet_list).create(
      { origin },
      n.list_item.create({ checked: kind === 'task' ? (node.attrs.checked ?? false) : null }, p),
    )
  }
  return p
}

export function focusInside(tr: Transaction, from: number, end = false) {
  const node = tr.doc.nodeAt(from)
  if (!node) return tr
  const pos = end ? from + node.nodeSize : from
  tr.setSelection(Selection.near(tr.doc.resolve(pos), end ? -1 : 1))
  return tr
}

function listPart(list: Node, from: number, to: number) {
  const content = Fragment.fromArray(list.content.content.slice(from, to))
  if (!content.size) return null
  return list.type.create({ ...list.attrs, order: (list.attrs.order ?? 1) + from }, content)
}

// Insert or turn a block in one transaction. Splitting a list around the
// edited item leaves every preceding/following item (and its children) intact.
export function replaceBlock(tr: Transaction, block: Block, parts: Node[], insert = false, focus = 0, end = false) {
  let from = insert ? block.to : block.from
  let to = block.to
  let target = from
  const nodes = [...parts]
  if (block.node.type === n.list_item) {
    const { parent, start, index } = block
    if (
      parts.length === 1 &&
      parts[0].type === parent.type &&
      (parts[0].firstChild!.attrs.checked == null) === (block.node.attrs.checked == null)
    ) {
      nodes[0] = parts[0].firstChild!
    } else if (!parts.length && parent.childCount > 1) {
      // Deleting an entry retains its list.
    } else {
      from = start - 1
      to = from + parent.nodeSize
      const before = listPart(parent, 0, index + (insert ? 1 : 0))
      const after = listPart(parent, index + 1, parent.childCount)
      if (before) nodes.unshift(before)
      if (after) nodes.push(after)
      target = from + (before?.nodeSize || 0)
    }
  }
  tr.replaceWith(from, to, nodes)
  if (parts.length) {
    for (let i = 0; i < focus; i++) target += parts[i].nodeSize
    focusInside(tr, target, end)
  }
  return tr
}

export function applyKind(tr: Transaction, block: Block, kind: Kind, insert = false, extra?: Node) {
  const next = extra ?? convert(kind, insert ? n.paragraph.create() : block.node)
  const tail = next.type === n.horizontal_rule || next.type === n.source || kind === 'image'
  return replaceBlock(
    tr,
    block,
    tail ? [next, n.paragraph.create()] : [next],
    insert,
    tail ? 1 : 0,
    !insert && !tail && kind !== 'table',
  )
}

export function turnSelection(state: EditorState, kind: Kind) {
  const {
    selection: { from, to },
    doc,
  } = state
  const first = blockAt(doc, from),
    last = blockAt(doc, to)
  if (first.start !== last.start) return null
  const blocks = first.parent.content.content.slice(first.index, last.index + 1)
  if (!blocks.every(canTurn)) return null
  const converted = blocks.map((node) => convert(kind, node))
  if (first.index === last.index) return applyKind(state.tr, first, kind)
  let left = first.from,
    right = last.to
  const parts = isList(converted[0].type.name)
    ? [
        converted[0].type.create(
          null,
          converted.map((list) => list.firstChild!),
        ),
      ]
    : converted
  if (first.node.type === n.list_item) {
    left = first.start - 1
    right = left + first.parent.nodeSize
    const before = listPart(first.parent, 0, first.index)
    const after = listPart(first.parent, last.index + 1, first.parent.childCount)
    if (before) parts.unshift(before)
    if (after) parts.push(after)
  }
  const tr = state.tr.replaceWith(left, right, parts)
  return focusInside(tr, left)
}

export function duplicate(state: EditorState, block: Block) {
  const tr = state.tr.insert(block.to, block.node)
  return focusInside(tr, block.to, true)
}

export function remove(state: EditorState, block: Block) {
  return replaceBlock(state.tr, block, [])
}

export function move(state: EditorState, block: Block, dest: number) {
  if (dest >= block.from && dest <= block.to) return null
  const $dest = state.doc.resolve(dest)
  const cross = $dest.start() !== block.start
  if (cross && (block.node.type !== n.list_item || ($dest.depth !== 0 && !isList($dest.parent.type.name))))
    return null
  const tr = cross ? remove(state, block) : state.tr.delete(block.from, block.to)
  const pos = tr.mapping.map(dest)
  // Dropping a list entry outside its list keeps its marker and subtree.
  // Dropping it inside another list adopts the destination list style.
  const wrap = cross && $dest.depth === 0
  const moved = wrap
    ? block.parent.type.create({ order: (block.parent.attrs.order ?? 1) + block.index }, block.node)
    : block.node
  tr.insert(pos, moved)
  const { from, to } = state.selection
  if (from > block.from && to < block.to) {
    const offset = pos - block.from + (wrap ? 1 : 0)
    tr.setSelection(TextSelection.between(tr.doc.resolve(from + offset), tr.doc.resolve(to + offset)))
  } else focusInside(tr, pos)
  return tr
}

export function moveBy(state: EditorState, block: Block, delta: 1 | -1) {
  const sibling = block.parent.maybeChild(block.index + delta)
  return sibling
    ? move(state, block, delta === 1 ? block.to + sibling.nodeSize : block.from - sibling.nodeSize)
    : null
}

export function insertAfter(state: EditorState) {
  const block = blockAt(state.doc, state.selection.from)
  return applyKind(state.tr, block, 'text', true)
}

// A click below the article only positions the caret. Its temporary empty
// line should not modify a file or take up a step in the undo history.
export function focusEnd(state: EditorState) {
  const { doc, tr } = state
  if (doc.lastChild?.type !== n.paragraph || doc.lastChild.content.size)
    tr.insert(doc.content.size, n.paragraph.create({ trailing: true }))
  return tr.setSelection(Selection.atEnd(tr.doc)).setMeta('addToHistory', false)
}

export function commit(tr: Transaction) {
  return closeHistory(tr).scrollIntoView()
}

export function selectedLink(state: EditorState) {
  const { $from, from, to } = state.selection
  const link = state.schema.marks.link
  const mark =
    link.isInSet($from.nodeAfter?.marks ?? []) || (from === to && link.isInSet($from.nodeBefore?.marks ?? []))
  if (!mark) return { from, to, href: '' }
  const parent = $from.parent
  let start = from,
    end = from
  while (start > $from.start()) {
    const item = parent.childBefore(start - $from.start())
    if (!item.node || !mark.isInSet(item.node.marks)) break
    start = $from.start() + item.offset
  }
  while (end < $from.end()) {
    const item = parent.childAfter(end - $from.start())
    if (!item.node || !mark.isInSet(item.node.marks)) break
    end = $from.start() + item.offset + item.node.nodeSize
  }
  // A selection extending past the link is a new range. Never silently
  // include preceding linked words when the user selects adjacent text.
  if (to > end) return { from, to, href: '' }
  return { from: start, to: end, href: String(mark.attrs.href) }
}

export function imageParagraph(src: string, alt = '') {
  return n.paragraph.create(null, n.image.create({ src, alt }))
}
export function imageSlice(images: string[]) {
  return Fragment.fromArray(images.map((src) => n.image.create({ src })))
}
