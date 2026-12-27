import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSync } from 'esbuild'

const { outputFiles } = buildSync({
  stdin: { contents: "export * from './electron/shutdown'; export * from './electron/chat-write-buffer'", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false,
})
const mod = { exports: {} }
Function('module', 'exports', outputFiles[0].text)(mod, mod.exports)
const { drainOnQuit, ChatWriteBuffer } = mod.exports

test('quit starts all cleanup even when one store and a preview never return', { timeout: 2000 }, async () => {
  const never = new Promise(() => {})
  const events = []
  const drained = await drainOnQuit({
    stores: [{ flushPending: () => never }, { flushPending: async () => events.push('save') }],
    brokers: [{ idle: async () => events.push('idle') }],
    stopChat: [() => { throw new Error('tool failed') }, () => events.push('cancel')],
    stopOther: [() => never, () => events.push('close')],
  }, 30)
  assert.equal(drained, false)
  assert.deepEqual(events, ['save', 'cancel', 'close', 'idle', 'save'])
})

test('quit persists the last cancellation update after a failed initial flush and a rejected disposer', async () => {
  const writes = []
  const store = new ChatWriteBuffer(async state => {
    writes.push(state)
    if (writes.length === 1) throw new Error('disk busy')
  })
  store.stage({ text: 'partial' })
  let lastEvent
  const drained = await drainOnQuit({
    stores: [undefined, { flushPending: () => store.flush() }],
    stopChat: [async () => {
      lastEvent = () => store.stage({ text: 'partial', status: 'cancelled' })
    }],
    brokers: [null, { idle: async () => lastEvent() }],
    stopOther: [async () => { throw new Error('preview failed') }],
  })
  assert.equal(drained, true)
  assert.equal(store.hasPending, false)
  assert.deepEqual(writes, [{ text: 'partial' }, { text: 'partial', status: 'cancelled' }])
})

test('quit also bounds a stuck broker without skipping the first save', { timeout: 2000 }, async () => {
  let saved = 0
  assert.equal(await drainOnQuit({
    stores: [{ flushPending: async () => { saved++ } }],
    brokers: [{ idle: () => new Promise(() => {}) }],
    stopChat: [],
    stopOther: [],
  }, 30), false)
  assert.equal(saved, 1)
})
