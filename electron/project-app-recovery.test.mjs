import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
const { outputFiles } = await build({
  entryPoints: ['src/project-app/draft-queue.ts'], platform:'node', format:'esm', bundle:true, write:false,
})
const { draftQueue, pendingRecovery, privateSaveKey } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
function delay() {
  let resolve
  const waiting = new Promise(done => { resolve = done })
  return { waiting, resolve }
}

test('AC-PAPP-010 switching projects preserves newest private draft, then releases old session', async () => {
  const a = draftQueue('p1'), b = draftQueue('p2'), held = delay(), writes = []
  const first = a.save('paper', async () => { await held.waiting; writes.push('A') })
  const intermediate = a.save('paper', async () => writes.push('AB'))
  const latest = a.save('paper', async () => writes.push('ABC'))
  const other = b.save('paper', async () => writes.push('different project'))
  assert.equal(intermediate,latest)
  a.close(async () => writes.push('close old'))
  await assert.rejects(a.save('paper',async () => writes.push('too late')),/关闭/)
  await other
  assert.deepEqual(writes,['different project'])
  assert.equal(pendingRecovery('p2'),undefined)
  const ready = pendingRecovery('p1')
  assert.ok(ready)
  held.resolve()
  await Promise.all([first,latest,ready])
  assert.deepEqual(writes,['different project','A','ABC','close old'])
  assert.equal(pendingRecovery('p1'),undefined)
})

test('AC-PAPP-010 failed draft cannot prevent a later save or clearing a draft after saving the article', async () => {
  const current = draftQueue('abc'), first = delay(), second = delay(), writes = []
  const result = current.save('draft', async () => { await first.waiting; throw Error('disk full') })
  const next = current.save('draft', async () => { await second.waiting; writes.push('next') })
  const independent = current.save('another',async () => writes.push('other document'))
  await independent
  first.resolve()
  await assert.rejects(result,/disk full/)
  const last = current.save('draft', async () => writes.push('clear recovery'))
  current.close(async () => writes.push('closed'))
  second.resolve()
  await Promise.all([next,last,pendingRecovery('abc')])
  assert.deepEqual(writes,['other document','next','clear recovery','closed'])
})

test('AC-PAPP-009 only private snapshots are drained, never file writes, publication or guest storage', () => {
  const slot = (method, action, id = 'reader.calendar.root.last') =>
    privateSaveKey(method, [action, [id, 'new']])
  const position = slot('reading.call', 'set')
  assert.ok(position)
  assert.equal(position, slot('writing.call', 'set'))
  assert.notEqual(position, slot('writing.call', 'saveDraft'))
  assert.notEqual(position, slot('reading.call', 'set', 'reader.calendar.other.last'))
  for (const [method, action] of [
    ['reading.call', 'get'], ['reading.call', 'saveDraft'], ['writing.call', 'saveFile'],
    ['writing.call', 'publish'], ['storage.set', 'set'], ['files.writeText', 'set'],
  ]) assert.equal(slot(method, action), undefined)
})

test('AC-PAPP-009 keep the latest selected day and independent metric before reopening a project', async () => {
  const held = delay(), writes = [], page = draftQueue('calendar')
  const save = (field, value, wait) => {
    const key = privateSaveKey('reading.call', ['set', ['reader.calendar.root.' + field, value]])
    return page.save(key, async () => { await wait; writes.push(value) })
  }
  const first = save('last', '23', held.waiting)
  const older = save('last', '22')
  const latest = save('last', '21')
  const metric = save('settings', 'tokens')
  page.close(async () => writes.push('closed'))
  await metric
  assert.deepEqual(writes, ['tokens'])
  assert.equal(older, latest)
  const reopen = pendingRecovery('calendar')
  assert.ok(reopen)
  held.resolve()
  await Promise.all([first, latest, reopen])
  assert.deepEqual(writes, ['tokens', '23', '21', 'closed'])
  assert.equal(pendingRecovery('calendar'), undefined)
})
