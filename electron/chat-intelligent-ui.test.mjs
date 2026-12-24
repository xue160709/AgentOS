import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

async function load(entry) {
  const { outputFiles } = await build({ entryPoints: [entry], write: false, bundle: true, platform: 'node', format: 'esm' })
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
}
const { parseGenerativeUiSegments: parse, evaluate } = await load('src/components/chat/generative-ui.ts')
const { GENERATIVE_UI_SYSTEM_PROMPT: prompt, CHAT_HTML_FALLBACK_PROMPT: extra } = await load('electron/generative-ui-prompt.ts')
const fence = '```'
const block = (value, lang = 'agent-ui') => [fence + lang, JSON.stringify(value), fence].join('\n')
const example = prompt.slice(prompt.indexOf(fence), prompt.lastIndexOf(fence) + 3)
test('model example remains usable across every streamed suffix', () => {
  const [widget] = parse(example, false)
  assert.equal(widget.nodes.length, 4)
  const expression = widget.nodes[2].value
  assert.equal(evaluate(expression, new Map([['people', 8]])), 30)
  assert.ok(Number.isNaN(evaluate(expression, new Map([['people', 0]]))))
  for (let i = example.indexOf('{"type":"metric"'); i <= example.length; i++) {
    const [part] = parse(example.slice(0, i), true)
    assert.deepEqual(part.nodes[1], widget.nodes[1])
  }
  assert.equal(parse(example.slice(0, -5), false)[0].error, 'invalid')
})
test('Markdown and example fences remain separate from active UI', () => {
  assert.deepEqual(parse(fence + '`md\n' + example + '\n' + fence + '`', false), [])
  const parts = parse('before\n' + example + '\nmiddle\n' + example + '\nafter', false)
  assert.deepEqual(parts.map(s => s.type), ['text', 'widget', 'text', 'widget', 'text'])
  assert.equal(parts[4].content.trim(), 'after')
  assert.deepEqual(parts, parse('before\n' + example + '\nmiddle\n' + example + '\nafter', true))
})
test('unknown instructions, invalid values and resource limits fail closed', () => {
  let deep = 1
  for (let i = 0; i < 12; i++) deep = ['+', deep, 1]
  for (const bad of [{ type: 'script' }, { type: 'text', text: 'ok', html: '<b>' },
    { type: 'metric', label: 'X', value: deep }, { type: 'metric', label: 'X', value: 'unknown' },
    { type: 'slider', id: 'a', min: 1, max: 3, value: 2, step: 0, label: 'X' },
    { type: 'table', columns: ['a'], rows: [[1,2]] }, { type: 'text', text: 'x'.repeat(33000) }]) {
    assert.equal(parse(block(bad), false)[0].error, 'invalid')
  }
  const row = '{"type":"toggle","id":"a","label":"test"}\n'
  assert.equal(parse(fence + 'agent-ui\n' + row.repeat(2) + fence, false)[0].error, 'invalid')
})
test('legacy HTML remains inert and fallback requires an explicit gap and complete block', () => {
  assert.ok(!prompt.includes('chat-html') && extra.includes('chat-html'))
  assert.equal(parse(block({ widget_code: '<script>' }, 'show-widget'), false)[0].error, 'legacy')
  const gap = { missing: 'geometry', title: 'Circle', html: '<svg></svg>' }
  for (const html of ['<table></table>', '<svg></svg><script>bad()</script>', '<p>text</p>']) {
    assert.equal(parse(block({ ...gap, html }, 'chat-html'), false)[0].error, 'invalid')
  }
  assert.equal(parse(block(gap, 'chat-html'), false)[0].fallback.title, 'Circle')
  assert.equal(parse(block(gap, 'chat-html').slice(0, -3), true)[0].fallback, undefined)
  assert.equal(parse(block({ ...gap, missing: 'table' }, 'chat-html'), false)[0].error, 'invalid')
})
