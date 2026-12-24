import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './load.mjs'

const {
  htmlContent,
  openMarkdown,
  countWords,
  blockMarkdown,
  pastedBlocks,
  EditorState,
  TextSelection,
  schema,
  n,
  m,
  blockAt,
  focusEnd,
  applyKind,
  moveBy,
  move,
  duplicate,
  remove,
  commit,
  turnSelection,
  selectedLink,
  canTurn,
  slashAt,
  editingPlugins,
  toggleMark,
  undo,
  redo,
  validLink,
} = await load(
  [
    "export * from './ui/blocks/html'",
    "export * from './ui/blocks/markdown'",
    "export * from './ui/blocks/schema'",
    "export * from './ui/blocks/commands'",
    "export * from './ui/blocks/keyboard'",
    "export {EditorState, TextSelection} from 'prosemirror-state'",
    "export {toggleMark} from 'prosemirror-commands'",
    "export {undo,redo} from 'prosemirror-history'",
  ].join('\n'),
  undefined,
  { bundle: true },
)

function editor(text) {
  const { doc, serialize } = openMarkdown(text)
  doc.check()
  let state = EditorState.create({
    doc,
    plugins: editingPlugins(
      () => {},
      () => {},
    ),
  })
  const dispatch = (tr) => {
    state = state.apply(tr)
    state.doc.check()
  }
  return {
    get state() {
      return state
    },
    get doc() {
      return state.doc
    },
    get text() {
      return serialize(state.doc)
    },
    block(i) {
      return blockAt(state.doc, state.doc.resolve(0).posAtIndex(i))
    },
    select(a, b = a) {
      dispatch(state.tr.setSelection(TextSelection.create(state.doc, a, b)))
    },
    dispatch,
    run(cmd) {
      assert.ok(cmd(state, dispatch))
    },
  }
}

test('editing a paragraph preserves BOM, YAML, CRLF, comments, adjacent labeled quotes and unconventional spellings', () => {
  const source =
    '\uFEFF---\r\ndate: 2026-12-24\r\n---\r\n\r\n导语\r\n\r\n<!-- article: 56 -->\r\n\r\n> **事实**：甲\r\n> **判断**：乙\r\n\r\n\r\n##  结尾 ##\r\n\r\n~~~js meta\r\n> **测试**：代码\r\n~~~\r\n\r\n<!-- end -->\r\n'
  const e = editor(source)
  assert.equal(e.doc.childCount, 5)
  assert.deepEqual(
    e.doc.content.content.map((b) => b.type.name),
    ['paragraph', 'blockquote', 'blockquote', 'heading', 'code_block'],
  )
  assert.equal(e.text, source)
  assert.ok(!e.doc.textContent.includes('article:'))
  e.dispatch(e.state.tr.insertText('新', 1))
  assert.equal(e.text, source.replace('导语', '新导语'))
  e.run(undo)
  assert.equal(e.text, source)
  e.dispatch(remove(e.state, e.block(1)))
  assert.equal(e.text.match(/<!-- article: 56 -->/g)?.length, 1)
  e.run(undo)
  assert.equal(e.text, source)
})

test('formatted text, links, headings, tasks, quotes, code, GFM tables, references and math survive a round trip', () => {
  const parts = [
    '# 一级标题',
    '正文 **粗体与*斜体*** 和 ~~删除~~、`code` 与 ==高亮==。',
    '==首行高亮==',
    '[另一个文件](../%E4%BD%A0%E5%A5%BD.md) 和 ![配图](a%201.png)',
    '- [x] 第一项\n- [ ] 第二项\n  - 子项',
    '4. 第四项\n5. 第五项',
    '> 长引用\n>\n> 第二段',
    '```js example\nconst value = 1\n```',
    '| 列一 | 列二 |\n|---|:---:|\n|a\\|b|**粗体**|',
    '$$\nx^2 + y^2\n$$',
    '```mermaid\ngraph LR\nA-->B\n```',
    '甲\\\n乙',
    '- [ ]',
    '- [x]',
    '---',
    '[文献][ref]\n\n[ref]: https://example.com',
  ]
  for (const source of parts) {
    const original = openMarkdown(source)
    const written = original.doc.content.content.map(blockMarkdown).join('\n\n')
    const parsed = openMarkdown(written)
    parsed.doc.check()
    assert.equal(parsed.doc.toString(), original.doc.toString(), source)
    assert.equal(original.serialize(original.doc), source)
  }
  const emptyTasks = editor('- [ ]\n- [x]')
  assert.equal(emptyTasks.doc.firstChild.firstChild.attrs.checked, false)
  assert.equal(emptyTasks.doc.firstChild.lastChild.attrs.checked, true)
  assert.equal(emptyTasks.doc.textContent, '')
  assert.equal(blockMarkdown(editor('==首行高亮==').doc.firstChild), '==首行高亮==')
})

test('word count follows visible words while links, formatting, images and metadata stay neutral', () => {
  const e = editor(
    '---\ndate: 2026-12-24\n---\n\n# 标题\n\n[文章](https://example.org/long-url) **世界** ABC123 ![图](img.png)\n\n<!-- 不显示 -->\n\n- [ ] 完成',
  )
  assert.equal(countWords(e.doc), 9)
  e.select(1, 3)
  e.run(toggleMark(m.strong))
  assert.equal(countWords(e.doc), 9)
  e.dispatch(e.state.tr.insertText('新', 1))
  assert.equal(countWords(e.doc), 10)
})

test('a cross-paragraph selection can format text, turn into a list and return to the exact original on undo', () => {
  const e = editor('第一段\n\n第二段\n\n第三段')
  e.select(1, 9)
  e.run(toggleMark(m.strong))
  assert.equal(e.text, '**第一段**\n\n**第二段**\n\n第三段')
  e.dispatch(commit(turnSelection(e.state, 'task')))
  assert.equal(e.text, '- [ ] **第一段**\n- [ ] **第二段**\n\n第三段')
  e.run(undo)
  assert.equal(e.doc.childCount, 3)
  e.run(undo)
  assert.equal(e.text, '第一段\n\n第二段\n\n第三段')
  e.run(redo)
  assert.match(e.text, /^\*\*第一段\*\*/)
})

test('insert, convert, duplicate, delete, reorder and undo preserve unaffected blocks', () => {
  const e = editor('# 标题\n\n第一段\n\n第二段')
  e.dispatch(commit(applyKind(e.state.tr, e.block(1), 'quote')))
  assert.equal(e.text, '# 标题\n\n> 第一段\n\n第二段')
  e.dispatch(commit(duplicate(e.state, e.block(2))))
  assert.equal(e.doc.childCount, 4)
  e.dispatch(commit(remove(e.state, e.block(2))))
  assert.equal(e.doc.childCount, 3)
  e.dispatch(commit(moveBy(e.state, e.block(1), 1)))
  assert.equal(e.text, '# 标题\n\n第二段\n\n> 第一段')
  assert.equal(moveBy(e.state, e.block(0), -1), null)
  assert.equal(move(e.state, e.block(1), e.block(1).to), null)
  e.run(undo)
  assert.equal(e.text, '# 标题\n\n> 第一段\n\n第二段')
  e.dispatch(commit(applyKind(e.state.tr, e.block(1), 'divider', true)))
  assert.deepEqual(
    e.doc.content.content.map((b) => b.type.name),
    ['heading', 'blockquote', 'horizontal_rule', 'paragraph', 'paragraph'],
  )
  assert.equal(e.state.selection.$from.parent.content.size, 0)
})

test('clicking below a document or undoing the first keystroke on that line does not change the file', () => {
  for (const text of ['# 标题\n', '前文\n\n写好的段落', '结尾\r\n\r\n<!-- end -->\r\n', '- [ ] 还没完成']) {
    const e = editor(text)
    e.dispatch(focusEnd(e.state))
    const count = e.doc.childCount
    e.dispatch(focusEnd(e.state))
    assert.equal(e.doc.childCount, count)
    assert.equal(e.text, text)
    assert.ok(!undo(e.state))
    e.dispatch(e.state.tr.insertText('继续'))
    assert.ok(e.text.includes('继续'))
    e.run(undo)
    assert.equal(e.text, text)
  }
})

test('list items carry their children when moved, and conversion splits a list around only the selected item', () => {
  const e = editor('- A\n  - 子项\n- B\n- C')
  const first = blockAt(e.doc, 3)
  assert.equal(first.node.type, n.list_item)
  assert.equal(canTurn(first.node), false)
  e.dispatch(commit(moveBy(e.state, first, 1)))
  assert.equal(e.text, '- B\n- A\n  - 子项\n- C')
  e.run(undo)
  const second = blockAt(e.doc, 3 + e.doc.firstChild.firstChild.nodeSize)
  e.dispatch(commit(applyKind(e.state.tr, second, 'h2')))
  assert.equal(e.text, '- A\n  - 子项\n\n## B\n\n- C')
})

test('slash matching is local to the current paragraph, including full-width input, never an address or code', () => {
  for (const [source, query] of [
    ['/h2', 'h2'],
    ['／标题', '标题'],
    ['前文 /Todo', 'todo'],
    ['https://example.com/a', undefined],
    ['正文中/不要', undefined],
    ['# /h2', undefined],
    ['```\n/h2\n```', undefined],
  ]) {
    const e = editor(source)
    e.select(e.doc.content.size - 1)
    assert.equal(slashAt(e.state)?.query, query, source)
  }
})

test('editing an existing link uses just that link and only opens known schemes or local targets', () => {
  const e = editor('前面 [标题文本](https://example.org) 后面')
  e.select(6)
  assert.deepEqual(selectedLink(e.state), { from: 4, to: 8, href: 'https://example.org' })
  e.select(8, 11)
  assert.deepEqual(selectedLink(e.state), { from: 8, to: 11, href: '' })
  e.select(6, 10)
  assert.deepEqual(selectedLink(e.state), { from: 6, to: 10, href: '' })
  e.select(5, 7)
  assert.deepEqual(selectedLink(e.state), { from: 4, to: 8, href: 'https://example.org' })
  for (const value of [
    '../a.md',
    'a.md#标题',
    '#小节',
    'https://example.org',
    'intelligentos-reader://read/entry-1',
  ])
    assert.ok(validLink(value), value)
  for (const value of [
    'javascript:alert(1)',
    ' javascript:alert(1)',
    ' //example.org',
    'file:///tmp/a',
    '//example.org',
    'data:text/html,evil',
    'https://',
    'java\nscript:foo',
  ])
    assert.ok(!validLink(value), value)
})

test('pasted blocks and subsequent edits never acquire the source identity of an unrelated paragraph', () => {
  const e = editor('##  旧标题  ##\n\n__原稿__')
  const added = pastedBlocks('# 新标题\n\n- [ ] 待办')
  e.dispatch(e.state.tr.insert(0, added))
  assert.equal(e.text, '# 新标题\n\n- [ ] 待办\n\n##  旧标题  ##\n\n__原稿__')
  e.dispatch(e.state.tr.insert(e.doc.content.size, schema.node('paragraph', null, schema.text('结尾'))))
  assert.ok(e.text.endsWith('__原稿__\n\n结尾'))
})

test('dragging an entry out of a list keeps its marker, check state and nested items', () => {
  const e = editor('- [x] A\n  - 子项\n- [ ] B\n\n正文')
  const first = blockAt(e.doc, 3)
  e.dispatch(commit(move(e.state, first, e.doc.content.size)))
  assert.equal(e.text, '- [ ] B\n\n正文\n\n- [x] A\n  - 子项')
  e.run(undo)
  assert.equal(e.text, '- [x] A\n  - 子项\n- [ ] B\n\n正文')
})

test('inline HTML and disclosure blocks survive editing, undo and word counting', () => {
  const source = '读<kbd>键</kbd><br>后\n\n<details open><summary>甲</summary><p>乙</p></details>'
  const e = editor(source)
  assert.equal(countWords(e.doc), 5)
  e.dispatch(e.state.tr.insertText('再', 1))
  assert.equal(e.text, '再' + source)
  e.run(undo)
  assert.equal(e.text, source)
})

test('article HTML keeps safe formatting and drops active content and unsafe URLs', () => {
  const [root] = htmlContent(
    '<details open onclick="bad()"><summary style="color:red;background:url(bad);position:fixed">标题</summary><script>bad()</script><iframe src="bad"></iframe><a href="javascript:bad()">文字</a><img src="./a.png" onerror="bad()"></details>',
  )
  assert.deepEqual(root.properties, { open: true })
  assert.deepEqual(
    root.children.map((n) => n.tagName),
    ['summary', 'a', 'img'],
  )
  assert.deepEqual(
    root.children.map((n) => n.properties),
    [{ style: 'color:red' }, {}, { src: './a.png', alt: '' }],
  )
})
