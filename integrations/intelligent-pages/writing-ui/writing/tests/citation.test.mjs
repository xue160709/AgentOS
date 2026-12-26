import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './load.mjs'

const { verifyCitation, containsExcerpt, encodeStructured } = await load(
  "export * from './ui/verifyCitation';export { encodeStructured } from '../agentos/runtime/structured-wire.js'",
  undefined, { bundle: true },
)
const item = { id: 'excerpt-hash', recordId: 'report-1', title: '本期', text: '正文中提到工具。', url: '/read/report-1?from=issue#lead' }
const doc = { id: item.recordId, title: item.title, md: '# 本期\n\n正文中**提到**[工具](https://example.invalid)。', linkHash: 'match' }
const pin = { id: doc.id, space: 'read', title: doc.title, hash: doc.linkHash, day: '2026-01-01', kind: 'report' }
function source(detail = doc, result = pin) {
  return async (method, { method: query, args }) => {
    assert.equal(method, 'readerQuery')
    if (query === 'data.detail') {
      assert.deepEqual(args, [doc.id])
      return { ok: true, wire: encodeStructured(detail) }
    }
    assert.equal(query, 'links.resolve')
    assert.deepEqual(args, [[{ space: 'read', id: doc.id, hash: doc.linkHash }]])
    return { ok: true, wire: encodeStructured([{ status: 'ok', pin: result }]) }
  }
}

test('a verified excerpt matches the actual article, including visible inline formatting and the stored version', async () => {
  assert.equal(containsExcerpt(doc.md, item.text), true)
  assert.equal(containsExcerpt(doc.md, '不存在的表述'), false)
  const hit = await verifyCitation(item, source())
  assert.equal(hit.id, doc.id)
  assert.equal(hit.url, item.url)
  assert.equal(hit.hash, doc.linkHash)
  await assert.rejects(verifyCitation(item, source({ ...doc, md: '同名但无此段落' })), /未找到匹配/)
  await assert.rejects(verifyCitation(item, source(doc, { ...pin, hash: 'changed' })), /未找到匹配/)
  await assert.rejects(verifyCitation({ ...item, url: '/read/other' }, source()), /未找到匹配/)
  await assert.rejects(verifyCitation({ ...item, title: '疑似同名' }, source()), /未找到匹配/)
})

test('an entry from the daily selection must belong to that issue and links back to its original entry', async () => {
  const row = { id: 'B-2026-01-01-1', title: '专题正文', report: doc.id, text: item.text }
  const selected = { ...item, recordId: row.id, title: row.title, url: '/research/' + row.id }
  const session = (method, args) => args.method === 'research.dailyEntries'
    ? { ok: true, wire: encodeStructured([row]) } : source()(method, args)
  const hit = await verifyCitation(selected, session)
  assert.equal(hit.id, doc.id)
  assert.equal(hit.url, selected.url)
  await assert.rejects(verifyCitation({ ...selected, text: '不存在的选段' }, session), /未找到匹配/)
})

test('an unindexed local manuscript requires the exact selected file, title and text and never invents a pin', async () => {
  const issue = '示例/本期.md'
  const local = { ...item, recordId: 'local:' + issue, url: '/library/report?view=local&issue=' + encodeURIComponent(issue) }
  const response = selected => async (_method, call) => {
    assert.deepEqual(call, { method: 'data.localReports', args: ['', issue] })
    return { ok: true, wire: encodeStructured({ selected, md: doc.md }) }
  }
  assert.equal(await verifyCitation(local, response(issue)), undefined)
  await assert.rejects(verifyCitation(local, response('另一篇.md')), /未找到匹配/)
  await assert.rejects(verifyCitation({ ...local, text: '其他内容' }, response(issue)), /未找到匹配/)
})

const paper = {
  doi: '10.1234/AB.cd', en: 'A Real Title', name: '中文题名', venue: 'CHI', year: 2026,
  authors: ['A. Wang', 'C. Lee', 'J. Doe', 'L. Tan'],
}
const paperItem = {
  id: 'queue-1', recordId: 'paper:10.1234/ab.cd', title: paper.en, source: paper.doi,
  url: '/hci?tab=papers&doi=10.1234%2FAB.cd', text: 'A. Wang et al. · A Real Title · CHI 2026',
}
const paperPin = { id: '10.1234/ab.cd', hash: 'paper-version', title: paper.en, kind: 'paper', space: 'paper', day: '2026' }
const paperSession = (d = paper, total = 1, resolution = { status: 'ok', pin: paperPin }) =>
  async (method, { method: query, args }) => {
    assert.equal(method, 'readerQuery')
    if (query === 'columnHci.browse') {
      assert.deepEqual(args, [{ tab: 'papers', doi: paperPin.id }])
      return { ok: true, wire: encodeStructured({ data: { d, total } }) }
    }
    assert.equal(query, 'links.resolve')
    assert.deepEqual(args, [[{
      space: 'paper', id: paperPin.id, title: d.en, day: '2026', venue: 'CHI', authors: d.authors,
    }]])
    return { ok: true, wire: encodeStructured([resolution]) }
  }

test('queued HCI citations verify both the visible bibliographic record and the exact DOI fingerprint', async () => {
  assert.deepEqual(await verifyCitation(paperItem, paperSession()), { ...paperPin, url: paperItem.url })
  for (const variation of [
    { recordId: 'paper:10.1234/other' }, { source: '10.1234/other' }, { url: '/read/other' },
    { url: paperItem.url + '&doi=10.1234/other' }, { title: 'different' }, { text: 'wrong author' },
  ]) await assert.rejects(verifyCitation({ ...paperItem, ...variation }, paperSession()), /论文/)
  for (const session of [
    paperSession({ ...paper, doi: '10.1234/other' }), paperSession({ ...paper, year: 2025 }),
    paperSession(paper, 2), paperSession(paper, 0), paperSession(paper, 1, { status: 'ambiguous' }),
    paperSession(paper, 1, { status: 'ok', pin: { ...paperPin, space: 'read' } }),
    paperSession(paper, 1, { status: 'ok', pin: { ...paperPin, title: 'different' } }),
  ]) await assert.rejects(verifyCitation(paperItem, session), /论文/)
})
