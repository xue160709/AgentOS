// Synthetic provider only. No Dream installation, account or user vault is used.
import { fixture } from '../native/memory/tests/fixture.mjs'
import { createServer } from 'node:net'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

if (process.platform === 'win32') {
  console.log('Dream Unix socket not available on Windows')
  process.exit(0)
}
const f = fixture(undefined, process.argv[2], '/tmp')
const socket = path.join(f.home, 'Library/Application Support/Dream/userbank-v1.sock')
fs.mkdirSync(path.dirname(socket), { recursive: true })
const vault = path.join(f.home, 'v2')
f.put('v2/plans/hidden.md', 'must never be read by the consumer')
const task = {
  id: 't1',
  kind: 'task',
  status: 'done',
  title: 'Fixture',
  body: 'Public result',
  allowed: true,
  origin: 'dream',
  version_hash: 'b'.repeat(64),
  updated_at: '2026-01-02T00:00:00Z',
}
let mode = 'granted'
let vaultId = 'sim'
const hash = (text) => createHash('sha256').update(text).digest('hex')
const v1 = hash(path.join(f.home, 'v1'))
const server = createServer((conn) => {
  let msg = ''
  conn.on('data', (buf) => {
    msg += buf
    if (!msg.includes('\n')) return
    const { op, scope, root_hash, schema_version } = JSON.parse(msg)
    assert.equal(op, 'read')
    assert.equal(scope, 'userbank.local.v1')
    const records =
      mode === 'granted' || mode === 'deleted'
        ? [
            task,
            { ...task, id: 'secret', allowed: false },
            { ...task, id: 'apple', origin: 'apple' },
            { ...task, id: 'removed', deleted: true },
          ]
        : mode === 'migrated'
          ? [{ ...task, origin: 'migrated_local', v1_root_hash: v1 }]
          : []
    conn.end(
      JSON.stringify({
        scope,
        root_hash,
        schema_version,
        vault_id: vaultId,
        mode: 'full',
        generation: 3,
        committed_generation: mode === 'partial' ? 2 : 3,
        committed: true,
        deleted_ids: mode === 'deleted' ? ['t1'] : [],
        records,
      }) + '\n',
    )
  })
})
try {
  await f.act('memory_sources', { sources: { dream: vault } })
  const req = { key: 'dream', revision: (await f.snap()).source_revision }
  const read = () => f.act('memory_source', req)
  await assert.rejects(read())
  server.listen(socket)
  await once(server, 'listening')
  fs.chmodSync(socket, 0o600)
  const first = await read()
  assert.deepEqual(
    first.cards.map((c) => c.id),
    ['dream:t1'],
  )
  assert.equal(first.cards[0].body, task.body)
  assert.equal(first.cards[0].path, '')
  assert.equal(first.cards[0].referenceKey, 'dream:t1@v2-' + hash(vaultId))
  assert.deepEqual(first.cards[0].referenceAliases, [])
  mode = 'deleted'
  assert.deepEqual((await read()).cards, [])
  mode = 'migrated'
  const aliases = (await read()).cards[0].referenceAliases
  assert.ok(aliases.includes('dream:t1@v1-' + v1))
  assert.ok(aliases.includes('source:' + hash('dream:t1@v1-' + v1)))
  assert.equal(aliases.includes('dream:t1'), false)
  mode = 'granted'
  vaultId = 'another'
  assert.notEqual((await read()).cards[0].evidence, first.cards[0].evidence)
  mode = 'partial'
  await assert.rejects(read())
  mode = 'revoked'
  assert.deepEqual((await read()).cards, [])
  fs.chmodSync(socket, 0o666)
  await assert.rejects(read())
  console.log(
    'PASS: Dream v2 fixture only, committed projection, deletion, vault identity, proven v1 migration, access removal, unsafe socket, no private files',
  )
} finally {
  if (server.listening) await new Promise((resolve) => server.close(resolve))
  f.dispose()
}
