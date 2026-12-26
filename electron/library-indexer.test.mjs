import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('./library/indexer.ts', import.meta.url))], platform: 'node', bundle: true, write: false, format: 'esm',
})
const { LibraryIndex, libraryTerms } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const doc = (id, revision = 'one', groupIds = ['g']) => ({
  id, revision, sourceIds: ['s'], name: id + '.txt', path: '/local/' + id, size: 1, modifiedAt: 0, groupIds,
})
async function fixture(t, load) {
  const dir = await mkdtemp(join(tmpdir(), 'library-index-test-'))
  let changes = 0
  const index = new LibraryIndex(dir, load, () => changes++)
  t.after(async () => {
    index.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  return { dir, index, changes: () => changes }
}
async function until(predicate) {
  for (let i = 0; i < 500; i++) {
    if (await predicate()) return
    await delay(10)
  }
  assert.fail('index did not settle')
}

test('Chinese questions, short topics, Latin phrases, precise titles and restricted scope', async t => {
  const docs = [doc('alpha'), doc('beta'), doc('gamma'), doc('眼动交互')]
  const book = { alpha: '近期关于交互设计有何变化', beta: 'Eye Tracking 与眼动交互技术', gamma: '太空探索', 眼动交互: '眼动交互' }
  const { index, changes } = await fixture(t, async d => ({ pages: [book[d.id]] }))
  index.sync(docs)
  assert.ok(libraryTerms('请帮我查一下眼动交互的资料').includes('眼动'))
  assert.ok(libraryTerms('What about Eye Tracking?').includes('tracking'))
  assert.ok(libraryTerms('Eye Tracking').includes('eye tracking'))
  const results = await index.rank(docs, '请帮我找一下眼动交互有哪些进展？', 2)
  assert.deepEqual(results, ['眼动交互', 'beta'])
  assert.deepEqual(await index.rank(docs.slice(0, 3), '眼动', 4), ['beta'])
  assert.deepEqual(await index.rank(docs, 'EYE TRACKING', 4), ['beta'])
  assert.deepEqual(await index.rank([docs[2]], '眼动', 4), [])
  assert.deepEqual(await index.rank([doc('beta', 'one', ['private'])], '眼动', 4), [])
  assert.deepEqual(await index.rank(docs, ' ', 4), [])
  assert.deepEqual(await index.rank(docs, '眼动', 0), [])
  assert.deepEqual(index.progress(), { total: 4, done: 4, failed: 0 })
  await until(() => changes() > 0)
})

test('warm restart reuses only hash data, corruption is rebuilt, revision changes and deletions purge the old cache', async t => {
  let reads = 0
  const load = async d => { reads++; return { pages: [d.revision === 'one' ? 'sensitive partial manuscript 眼动' : '不同正文'] } }
  const { index, dir } = await fixture(t, load)
  const first = doc('old')
  index.sync([first])
  await until(() => index.progress().done === 1)
  const cache = join(dir, 'index-v1')
  const items = await readdir(cache)
  assert.equal(items.length, 1)
  const file = join(cache, items[0])
  assert.ok(!(await readFile(file)).includes('sensitive partial manuscript'))
  index.close()
  const fresh = new LibraryIndex(dir, load, () => {})
  t.after(() => fresh.close())
  fresh.sync([first])
  assert.deepEqual(await fresh.rank([first], 'manuscript', 3), ['old'])
  assert.equal(reads, 1)
  fresh.close()
  await writeFile(file, Buffer.alloc(100))
  const next = new LibraryIndex(dir, load, () => {})
  t.after(() => next.close())
  next.sync([first])
  await until(() => next.progress().done === 1)
  assert.equal(reads, 2)
  const updated = doc('old', 'two')
  next.sync([updated])
  assert.deepEqual(await next.rank([first], '眼动', 3), [])
  assert.deepEqual(await next.rank([updated], '正文', 3), ['old'])
  assert.equal(reads, 3)
  await until(async () => !(await readdir(cache)).includes(items[0]))
  next.sync([])
  assert.deepEqual(await next.rank([updated], '正文', 3), [])
  await until(async () => (await readdir(cache)).length === 0)
})

test('inflight result cannot resurrect retired entries; failed files do not block healthy files', async t => {
  let finish, loads = 0
  const { index } = await fixture(t, async d => {
    loads++
    if (d.id === 'broken') throw Error('denied')
    if (d.revision === 'stale') return new Promise(resolve => { finish = resolve })
    return { pages: ['newcontent'] }
  })
  const stale = doc('a', 'stale')
  index.sync([stale])
  await until(() => finish)
  const current = [doc('a'), doc('broken')]
  index.sync(current)
  index.sync(current)
  finish({ pages: ['privateword'] })
  await until(() => index.progress().done === 2)
  assert.deepEqual(index.progress(), { done: 2, failed: 1, total: 2 })
  assert.equal(loads, 3)
  assert.deepEqual(await index.rank([stale], 'privateword', 10), [])
  assert.deepEqual(await index.rank(current, 'newcontent', 10), ['a'])
  index.close()
  assert.deepEqual(await index.rank(current, 'newcontent', 10), [])
})

test('cold rank returns promptly with provisional filename matches when a parser stalls', async t => {
  let resume
  const { index } = await fixture(t, () => new Promise(resolve => { resume = resolve }))
  const docs = [doc('coral')]
  index.sync(docs)
  const start = performance.now()
  assert.deepEqual(await index.rank(docs, 'coral', 2), ['coral'])
  assert.ok(performance.now() - start < 1500)
  index.sync([])
  resume({ pages: ['coral'] })
})

test('large documents yield to the event loop, updates are deduplicated and the end of the file is searchable', async t => {
  const docs = Array.from({ length: 100 }, (_, i) => doc(String(i)))
  let calls = 0, ticks = 0
  const { index } = await fixture(t, async d => {
    calls++
    if (d.id === '80') return { pages: ['文献综述内容'.repeat(300000) + '末页索引'] }
    return { pages: ['内容 ' + d.id] }
  })
  const interval = setInterval(() => ticks++, 5)
  t.after(() => clearInterval(interval))
  for (let i = 0; i < 6; i++) index.sync(docs)
  await until(() => index.progress().done === docs.length)
  assert.ok(ticks > 3)
  assert.equal(calls, docs.length)
  assert.deepEqual(await index.rank(docs, '末页索引', 5), ['80'])
})

test('mid-query permission changes invalidate selections and re-use cached text signatures', async t => {
  let finish, reads = 0
  const { index } = await fixture(t, async d => {
    if (d.id === 'slow') return new Promise(resolve => { finish = resolve })
    reads++
    return { pages: ['secretwindow'] }
  })
  const docs = [doc('x'), doc('slow')]
  index.sync(docs)
  await until(() => finish && index.progress().done === 1)
  const query = index.rank(docs, 'secretwindow', 2)
  const moved = doc('x', 'one', ['other'])
  index.sync([moved])
  finish({ pages: ['slow'] })
  assert.deepEqual(await query, [])
  assert.deepEqual(await index.rank([moved], 'secretwindow', 2), ['x'])
  assert.equal(reads, 1)
})

test('repetitive sources stay compact; ranking distinguishes a rare topic from common titles', async t => {
  const docs = Array.from({ length: 40 }, (_, i) => doc('论文' + i))
  const { index, dir } = await fixture(t, async d => ({ pages: ['大模型研究方向与设计实践。'.repeat(3000) +
    (d.id === '论文39' ? '视线' : '')] }))
  index.sync(docs)
  await until(() => index.progress().done === docs.length)
  assert.ok(libraryTerms('AI眼动交互').includes('眼动'))
  assert.deepEqual(await index.rank(docs, '视线相关的论文', 1), ['论文39'])
  const cache = join(dir, 'index-v1')
  for (const file of await readdir(cache)) assert.ok((await readFile(join(cache, file))).length < 4096)
})

test('index storage never follows a symlink into another folder, even after a successful write', async t => {
  const { dir, index } = await fixture(t, async () => ({ pages: ['harbor'] }))
  index.sync([doc('first')])
  await until(() => index.progress().done === 1)
  const cache = join(dir, 'index-v1')
  const external = join(dir, 'external')
  await mkdir(external)
  await rename(cache, join(dir, 'prior'))
  await symlink(external, cache, 'junction')
  const next = doc('second')
  index.sync([next])
  assert.deepEqual(await index.rank([next], 'harbor', 2), ['second'])
  assert.deepEqual(await readdir(external), [])
})

test('an explicit refresh can retry temporary failures without rebuilding healthy entries',async t=>{
  const reads = []
  const { index } = await fixture(t, async d => {
    reads.push(d.id)
    if (d.id === 'down' && reads.filter(id=>id==='down').length===1) throw Error('offline')
    return {pages:['ready']}
  })
  const docs = [doc('down'),doc('ok')]
  index.sync(docs)
  await until(()=>index.progress().done===2)
  assert.equal(index.progress().failed,1)
  index.sync(docs,true)
  await until(()=>index.progress().done===2)
  assert.equal(index.progress().failed,0)
  assert.deepEqual(reads.sort(),['down','down','ok'])
})
