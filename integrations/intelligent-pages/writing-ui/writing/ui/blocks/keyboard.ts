import { baseKeymap, chainCommands, exitCode, liftEmptyBlock, setBlockType, toggleMark } from 'prosemirror-commands'
import { undo, redo, history } from 'prosemirror-history'
import {
  InputRule,
  inputRules,
  textblockTypeInputRule,
  undoInputRule,
  wrappingInputRule,
} from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import type { MarkType } from 'prosemirror-model'
import { splitListItem, sinkListItem, liftListItem } from 'prosemirror-schema-list'
import { TextSelection, type Command, type EditorState } from 'prosemirror-state'
import { addRowAfter, goToNextCell, isInTable, tableEditing } from 'prosemirror-tables'
import { gapCursor } from 'prosemirror-gapcursor'
import { dropCursor } from 'prosemirror-dropcursor'
import {
  applyKind,
  blockAt,
  canTurn,
  commit,
  duplicate,
  insertAfter,
  moveBy,
  turnSelection,
  type Kind,
} from './commands'
import { m, n, schema, validLink } from './schema'

function delimit(pattern: RegExp, mark: MarkType) {
  return new InputRule(
    pattern,
    (state, match, from, to) => {
      const value = match[1]
      if (!value.trim() || !state.doc.resolve(from).parent.type.allowsMarkType(mark)) return null
      const marks = mark.create().addToSet(state.doc.resolve(from).marks())
      return state.tr.replaceWith(from, to, schema.text(value, marks)).removeStoredMark(mark)
    },
    { inCodeMark: false },
  )
}

function shortcuts() {
  return inputRules({
    rules: [
      textblockTypeInputRule(/^(#{1,6})\s$/, n.heading, (match) => ({ level: match[1].length })),
      textblockTypeInputRule(/^```([\w+#.-]*)\s$/, n.code_block, (match) => ({ lang: match[1] })),
      wrappingInputRule(/^\s*>\s$/, n.blockquote, null, () => false),
      wrappingInputRule(
        /^\s*([-*+])\s$/,
        n.bullet_list,
        null,
        (_match, prev) => prev.lastChild?.attrs.checked == null,
      ),
      wrappingInputRule(
        /^(\d{1,9})[.)]\s$/,
        n.ordered_list,
        (match) => ({ order: Number(match[1]) }),
        (match, prev) => prev.childCount + prev.attrs.order === Number(match[1]),
      ),
      new InputRule(/^\[([ xX]?)\]\s$/, (state, match, from, to) => {
        const tr = state.tr.delete(from, to)
        const block = blockAt(tr.doc, from)
        const checked = match[1].toLowerCase() === 'x'
        if (block.node.type === n.list_item) return tr.setNodeMarkup(block.from, undefined, { checked })
        if (block.node.type !== n.paragraph) return null
        const item = n.list_item.create({ checked }, block.node)
        const prev = tr.doc.resolve(block.from).nodeBefore
        tr.replaceWith(block.from, block.to, n.bullet_list.create(null, item))
        if (prev?.type === n.bullet_list && prev.lastChild?.attrs.checked != null) tr.join(block.from)
        return tr.setSelection(
          TextSelection.create(tr.doc, block.from + (tr.doc.nodeAt(block.from)?.type === n.bullet_list ? 3 : 1)),
        )
      }),
      new InputRule(/^---$/, (state, _match, from, to) => {
        const block = blockAt(state.doc, from)
        if (block.node.type !== n.paragraph || to !== block.to - 1) return null
        return applyKind(state.tr, block, 'divider')
      }),
      delimit(/\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*$/, m.strong),
      delimit(/__([^\s_](?:[^_\n]*?[^\s_])?)__$/, m.strong),
      delimit(/(?<!\*)\*([^\s*](?:[^*\n]*?[^\s*])?)\*$/, m.em),
      delimit(/(?<!_)_([^\s_](?:[^_\n]*?[^\s_])?)_$/, m.em),
      delimit(/~~([^~\n]+)~~$/, m.strike),
      delimit(/==([^=\n]+)==$/, m.highlight),
      delimit(/`([^`\n]+)`$/, m.code),
      new InputRule(
        /(!?)\[([^\]\n]*)\]\(([^()\s]+)\)$/,
        (state, match, from, to) => {
          if (!validLink(match[3])) return null
          if (match[1]) return state.tr.replaceWith(from, to, n.image.create({ src: match[3], alt: match[2] }))
          if (!match[2]) return null
          return state.tr
            .replaceWith(from, to, schema.text(match[2], [m.link.create({ href: match[3] })]))
            .removeStoredMark(m.link)
        },
        { inCodeMark: false },
      ),
    ],
  })
}

const splitItem: Command = (state, dispatch) => {
  const { $from } = state.selection
  if ($from.depth < 2 || $from.node(-1).type !== n.list_item) return false
  const checked = $from.node(-1).attrs.checked != null ? false : null
  return splitListItem(n.list_item, { checked })(state, dispatch)
}
const emptyToText: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  if (!empty || $from.parent.content.size) return false
  if ($from.parent.type === n.code_block || $from.parent.type === n.heading)
    return setBlockType(n.paragraph)(state, dispatch)
  return false
}

function moveCurrent(delta: 1 | -1): Command {
  return (state, dispatch) => {
    const tr = moveBy(state, blockAt(state.doc, state.selection.from), delta)
    if (tr) dispatch?.(commit(tr))
    return !!tr
  }
}
const nextCell: Command = (state, dispatch) => {
  if (!isInTable(state)) return false
  if (goToNextCell(1)(state, dispatch)) return true
  return addRowAfter(state, (tr) => {
    const next = state.apply(tr)
    goToNextCell(1)(next, (t) => dispatch?.(tr.setSelection(t.selection).scrollIntoView()))
  })
}
const enter: Command = (state, dispatch) => {
  const { $from } = state.selection
  if (isInTable(state)) return nextCell(state, dispatch)
  if (
    $from.parent.type === n.paragraph &&
    /^```[\w.+#-]*$/.test($from.parent.textContent) &&
    $from.parentOffset === $from.parent.content.size
  ) {
    const from = $from.start()
    if (!$from.node(-1).canReplaceWith($from.index(-1), $from.indexAfter(-1), n.code_block)) return false
    dispatch?.(
      state.tr
        .delete(from, $from.pos)
        .setBlockType(from, from, n.code_block, { lang: $from.parent.textContent.slice(3) }),
    )
    return true
  }
  return false
}
const below: Command = (state, dispatch) => {
  dispatch?.(commit(insertAfter(state)))
  return true
}
const hardBreak: Command = (state, dispatch) => {
  if (isInTable(state)) return nextCell(state, dispatch)
  if (state.selection.$from.parent.type === n.code_block) return false
  dispatch?.(state.tr.replaceSelectionWith(n.hard_break.create()).scrollIntoView())
  return true
}
function turnInto(kind: Kind): Command {
  return (state, dispatch) => {
    if (!canTurn(blockAt(state.doc, state.selection.from).node)) return false
    const tr = turnSelection(state, kind)
    if (tr) dispatch?.(commit(tr))
    return !!tr
  }
}

export function slashAt(state: EditorState) {
  const { $from, empty } = state.selection
  if (!empty || $from.parent.type !== n.paragraph || isInTable(state)) return
  const value = $from.parent.textBetween(0, $from.parentOffset, '', '\ufffc')
  const match = /(?:^|\s)[/／]([^\s/／]{0,24})$/.exec(value)
  if (!match) return
  return { from: $from.pos - match[1].length - 1, to: $from.pos, query: match[1].toLowerCase() }
}

export function editingPlugins(onLink: () => void, onMenu: () => void) {
  return [
    history(),
    gapCursor(),
    dropCursor({ color: 'var(--color-token-focus-border)', width: 2 }),
    shortcuts(),
    keymap({
      'Mod-z': undo,
      'Shift-Mod-z': redo,
      'Mod-y': redo,
      'Mod-b': toggleMark(m.strong),
      'Mod-i': toggleMark(m.em),
      'Mod-e': toggleMark(m.code),
      'Mod-Shift-s': toggleMark(m.strike),
      'Mod-Shift-h': toggleMark(m.highlight),
      'Mod-k': () => {
        onLink()
        return true
      },
      'Mod-/': () => {
        onMenu()
        return true
      },
      'Mod-d': (state, dispatch) => {
        dispatch?.(commit(duplicate(state, blockAt(state.doc, state.selection.from))))
        return true
      },
      'Mod-Alt-0': turnInto('text'),
      'Mod-Alt-1': turnInto('h1'),
      'Mod-Alt-2': turnInto('h2'),
      'Mod-Alt-3': turnInto('h3'),
      'Alt-ArrowUp': moveCurrent(-1),
      'Alt-ArrowDown': moveCurrent(1),
      'Shift-Enter': hardBreak,
      'Mod-Enter': chainCommands(exitCode, below),
      Enter: chainCommands(enter, splitItem, liftEmptyBlock, baseKeymap.Enter),
      Backspace: chainCommands(undoInputRule, emptyToText, baseKeymap.Backspace),
      Tab: chainCommands(nextCell, sinkListItem(n.list_item)),
      'Shift-Tab': chainCommands(goToNextCell(-1), liftListItem(n.list_item)),
    }),
    keymap(baseKeymap),
    tableEditing(),
  ]
}
