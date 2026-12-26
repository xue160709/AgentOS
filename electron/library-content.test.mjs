import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'

const folder = mkdtempSync(join(tmpdir(), 'lib-content-'))
after(() => rmSync(folder, { recursive: true, force: true }))
const out = join(folder, 'content.mjs')
await build({entryPoints:['electron/library/content.ts'], platform:'node', bundle:true, format:'esm', outfile:out})
const { findPassage, previewContent, readPassage } = await import(pathToFileURL(out))
const doc = {id:'paper', name:'试验[乙].md', revision:'v1'}
const body = { pages:['# 记录\n\n眼动设备出现误触，阈值调为 1 秒。\n再次试验。\n\n'] }
test('Chinese question returns a line citation and avoids unrelated documents', () => {
  const hit = findPassage(doc, body, '眼动设备为什么会误触？')
  assert.match(hit.text, /1 秒/)
  assert.equal(hit.line, 3)
  assert.match(hit.citation, /\(#agentos-library\/paper\/v1\/L3(-\d+)?\)$/)
  assert.equal(findPassage(doc, body, '白鲸回访次数'), undefined)
  assert.equal(findPassage(doc, body, '你好吗'), undefined)
})
test('explicit read requests keep exact ranges, reject non-existent lines and expose truncation', () => {
  assert.equal(readPassage(doc, body, 3, 3).text, '眼动设备出现误触，阈值调为 1 秒。')
  assert.throws(() => readPassage(doc, body, 10), /library-invalid/)
  assert.equal(readPassage(doc, {pages:['x'.repeat(10000)]},1).truncated,true)
  assert.equal(previewContent(doc,body,{line:4}).text,'再次试验。\n\n')
})
test('physical PDF pages survive empty front matter and case insensitive search', () => {
  const pdf = {...doc, name:'demo.PDF'}, pages = {pages:['', 'abc', 'Main Result 34 seconds']}
  const hit = findPassage(pdf,pages,'main result')
  assert.equal(hit.page, 3)
  assert.match(hit.citation, /\/p3\)$/)
  assert.equal(previewContent(pdf,pages,{page:3}).text, pages.pages[2])
  assert.equal(previewContent(pdf,pages,{page:15}).page,3)
  assert.equal(readPassage(pdf,pages,2).text, 'abc')
})
test('long lines and long PDF pages keep the matching text inside the excerpt', () => {
  for (const name of ['a.md','a.pdf']) {
    const hit = findPassage({...doc,name},{pages:['x'.repeat(10000)+'白鲸回访次数为九次。']},'白鲸回访次数？')
    assert.ok(hit.text.length <= 1200)
    assert.match(hit.text,/白鲸回访次数/)
  }
})

test('rank the passage actually returned, not a distant matching line in the same file', () => {
  const match = findPassage(doc,{pages:['眼动\n' + 'foo\n'.repeat(18) + '误触\n阈值调节']},'眼动误触阈值')
  assert.match(match.text,/误触/)
  assert.match(match.text,/阈值/)
  const page = readPassage(doc, {pages:['记录\n'.repeat(102)]},1)
  assert.equal(page.truncated,true)
  assert.equal(page.nextLine,101)
})
