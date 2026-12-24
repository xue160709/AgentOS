import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './load.mjs'

const { normalizeMarkdown, annotateText, writingURL, fileFromURL } = await load(
  "export * from './ui/normalize-markdown';export * from './ui/highlight';export * from './routes'",
)

test('presentation-only blank lines never enter a highlighted document, even after quotes or inside a code fence', () => {
  const source =
    '> **一**：甲\r\n> **二**：乙\r\n> **三**：丙\r\n\n正文的一句话。\n\n~~~md\n> **甲**：1\n> **乙**：2\n~~~\n'
  const preview = normalizeMarkdown(source)
  assert.equal(preview.text.split('\n').length, source.split('\n').length + 2)
  assert.ok(preview.text.endsWith('~~~md\n> **甲**：1\n> **乙**：2\n~~~\n'))
  const offset = preview.text.indexOf('一句话')
  const start = preview.originalOffset(offset)
  const end = preview.originalOffset(offset + 3)
  assert.equal(source.slice(start, end), '一句话')
  assert.equal(
    source.slice(0, start) + '==' + source.slice(start, end) + '==' + source.slice(end),
    source.replace('一句话', '==一句话=='),
  )
})

test('export highlights labels without editing link destinations, code or equations', () => {
  const node = { type: 'text', value: '链接 ==重点== 尾巴' }
  const href = 'https://example.org/a==b=='
  const tree = {
    type: 'root',
    children: ['pre', 'code', 'math', 'svg', 'a', 'p'].map((tagName) => ({
      type: 'element',
      tagName,
      properties: tagName === 'a' ? { href } : {},
      children: [node],
    })),
  }
  annotateText()(tree)
  for (const e of tree.children.slice(0, 4)) assert.deepEqual(e.children, [node])
  assert.equal(tree.children[4].properties.href, href)
  for (const e of tree.children.slice(4)) {
    const [before, mark, after] = e.children
    assert.equal(before.value, '链接 ')
    assert.equal(mark.tagName, 'mark')
    assert.equal(mark.children[0].value, '重点')
    assert.equal(after.value, ' 尾巴')
  }
  assert.equal(writingURL(), '/writing')
  assert.equal(fileFromURL(writingURL('article') + '#section'), 'article')
})
