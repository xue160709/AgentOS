import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './load.mjs'

const source = `
export * from '../bridge'
export * from '../agentos/ui/links/store'
export * from './ui/client'
export * from './routes'
`
const empty = () => ({ materials: [], posts: [], uses: [], relations: [] })
const doc = { id: 'same-file', name: '测试文稿' }
const pin = { space: 'read', id: 'same-id', hash: 'one', kind: 'report', title: '测试来源', day: '2026-12-24' }
const delayed = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { resolve, promise }
}

test('a replacement revokes old document, draft, copy, publish and late-response capabilities', async () => {
  const { createPageSession, bindHost, desktop, pageSession, isPageCurrent } = await load(source)
  const gate = delayed(), requests = []
  const old = createPageSession(async () => gate.promise)
  const oldApi = desktop()
  const result = oldApi.open()
  const next = createPageSession(async method => { requests.push(method); return 'new project' })
  bindHost(old)
  old.dispose()
  assert.equal(pageSession(), next)
  assert.equal(isPageCurrent(old), false)
  gate.resolve({ document: doc })
  await assert.rejects(result, /页面已关闭/)
  await assert.rejects(oldApi.saveDraft(doc.id, {}), /页面已关闭/)
  await assert.rejects(oldApi.copy({ text: 'old', html: '' }), /页面已关闭/)
  await assert.rejects(oldApi.publish(doc, 'test'), /页面已关闭/)
  assert.deepEqual(requests, [])
  assert.equal(await desktop().read(doc.id), 'new project')
  next.dispose()
  next.dispose()
  assert.throws(() => pageSession(), /页面已关闭/)
})

test('pending shelf mutations and insertions cannot follow a project switch or stall its queue', async () => {
  const { createPageSession, updateShelf, setMaterial, trackInsertion, snapshotInsertions } = await load(source)
  const gate = delayed(), started = delayed()
  const oldRequests = [], nextRequests = []
  const old = createPageSession(async method => {
    oldRequests.push(method)
    started.resolve()
    return gate.promise
  })
  trackInsertion(doc, pin, '/read/one')
  assert.equal(snapshotInsertions(doc.id)?.length, 1)
  const first = updateShelf(setMaterial(pin, true))
  const second = updateShelf(setMaterial(pin, false))
  await started.promise
  const next = createPageSession(async method => { nextRequests.push(method); return empty() })
  assert.equal(snapshotInsertions(doc.id), undefined)
  assert.equal(await updateShelf(setMaterial(pin, true), old), false)
  assert.equal(await updateShelf(setMaterial(pin, true), next), true)
  gate.resolve(empty())
  assert.deepEqual(await Promise.all([first, second]), [false, false])
  assert.deepEqual(oldRequests, ['get'])
  assert.deepEqual(nextRequests, ['get', 'set'])
  next.dispose()
})

test('a saved copy retains only verified citations in its own restored Markdown', async () => {
  const { createPageSession, copyUses, updateShelf, restoreInsertions, snapshotInsertions } = await load(source)
  let data = empty()
  const session = createPageSession(async (method, _key, value) => {
    if (method === 'set') data = structuredClone(value)
    return structuredClone(data)
  })
  restoreInsertions(doc.id, [
    { doc, pin, marker: '/read/kept' },
    { doc, pin: { ...pin, id: 'missing' }, marker: '/read/discarded' },
    { doc: { id: 'wrong', name: 'other' }, pin, marker: '/read/kept' },
  ])
  assert.equal(snapshotInsertions(doc.id).length, 2)
  copyUses(doc.id, { id: 'copy', name: '副本' }, '[引文](/read/kept)')
  await updateShelf()
  assert.deepEqual(data.uses.map(row => [row.doc.id, row.marker]), [['copy', '/read/kept']])
  session.dispose()
})

test('another quote at the same address cannot keep a removed verified passage alive', async () => {
  const { reconcile } = await load(source)
  const item = { doc, pin, marker: '/read/shared', quote: '已核对原文' }
  const input = { ...empty(), uses: [item] }
  assert.equal(reconcile(input, doc.id, '[已核对原文](/read/shared)', []).uses.length, 1)
  assert.equal(reconcile(input, doc.id, '[待核对的其他内容](/read/shared)', []).uses.length, 0)
})

test('only safe in-app paths are accepted for citation navigation', async () => {
  const { internalRoute } = await load(source)
  assert.equal(internalRoute('/read/source?q=2#part'), true)
  for (const route of ['//outside.test', '/%2foutside.test', '//', '/read/../escape', '/read/%2E%2E/x',
    '/read/%5cevil', 'https://outside.test', 'javascript:void(0)', '/read/\nsource', '/read/%zz']) {
    assert.equal(internalRoute(route), false, route)
  }
})
