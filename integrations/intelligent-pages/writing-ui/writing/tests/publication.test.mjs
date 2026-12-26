import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './load.mjs'

const { publicationRecord, publicationProblem, verifiedSourcePath, savePublication } = await load(
  "export * from './ui/publication';export * from './ui/sourcePath';export { savePublication } from '../agentos/ui/links/store'",
)
const doc = { id: 'doc-1', name: '当前稿件' }
const source = { id: 'note-1', space: 'read', hash: 'one', kind: 'note', title: '引用笔记', day: '2025-06-02', url: '/read/note-1?q=1' }
const published = {
  id: 'publication-1', doc, revision: 'version-1', day: '2025-06-03',
  state: 'published', platform: 'wechat', sources: [source], account: 'A',
}
const fields = { platform: 'wechat', day: published.day, account: ' A ', views: '', interactions: '' }
const receipt = { ...published, id: 'receipt', state: 'draft' }
const shelf = {
  posts: [receipt], materials: [], relations: [],
  uses: [{ doc, pin: { ...source, id: 'new-source', hash: 'new' } }],
}
test('registered feedback omits missing metrics, preserves zero, and retains the receipt version and sources', () => {
  const p = publicationRecord(fields, doc, 'version-2', undefined, receipt)
  assert.equal('views' in p, false)
  assert.equal('interactions' in p, false)
  assert.equal(p.account, 'A')
  assert.equal(p.revision, receipt.revision)
  assert.equal(p.state, 'published')
  const after = savePublication(p, receipt)(shelf)
  assert.deepEqual(after.posts[0].sources, [source])
  assert.deepEqual(after.posts[1], receipt)
  const edit = publicationRecord({ ...fields, views: '0', interactions: '0' }, doc, 'version-3', after.posts[0])
  assert.equal(edit.id, p.id)
  assert.equal(edit.views, 0)
  assert.equal(edit.interactions, 0)
  assert.equal(edit.revision, p.revision)
  assert.deepEqual(savePublication(edit)(after).posts[0].sources, [source])
  assert.throws(() => publicationRecord({ ...fields, views: '1.5' }, doc, 'v'), /非负整数/)
  assert.throws(() => publicationRecord({ ...fields, day: '2025-02-30' }, doc, 'v'), /实际发布日期/)
})
test('a duplicate or replaced record found at write time cannot overwrite shared feedback', () => {
  const p = publicationRecord(fields, doc, 'v')
  assert.match(publicationProblem([published], p), /已有同平台/)
  assert.equal(publicationProblem([receipt], p), '')
  assert.equal(publicationProblem([{ ...published, doc: { ...doc, id: 'other' } }], p), '')
  assert.equal(publicationProblem([published], published, published), '')
  assert.match(publicationProblem([], published, published), /已变化/)
  assert.match(publicationProblem([{ ...published, interactions: 1 }], published, published), /已变化/)
  assert.match(publicationProblem([], p, undefined, receipt), /已变化/)
})
test('feedback links only open the registered version, or its unique matching relocated record', () => {
  assert.equal(verifiedSourcePath(source, { status: 'ok', pin: source }), source.url)
  assert.equal(verifiedSourcePath(source, { status: 'moved', pin: { ...source, url: undefined, id: 'moved' } }), '/read/moved')
  for (const r of [{ status: 'missing' }, { status: 'ambiguous', pin: source },
    { status: 'changed', pin: source }, { status: 'ok', pin: { ...source, id: 'other' } },
    { status: 'moved', pin: { ...source, hash: 'unrelated' } },
    { status: 'ok', pin: { ...source, space: 'paper' } }]) assert.equal(verifiedSourcePath(source, r), '')
})
