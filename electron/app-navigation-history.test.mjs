import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')

function loadNavigationHistoryModule() {
  const modulePath = resolve(dirname(fileURLToPath(import.meta.url)), '../src/components/app-navigation-history.ts')
  const source = readFileSync(modulePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: modulePath,
  })
  const module = { exports: {} }
  Function('exports', 'module', 'require', outputText)(module.exports, module, require)
  return module.exports
}

const alwaysValid = () => true

test('navigation history pushes distinct entries, deduplicates repeats, and steps back/forward', () => {
  const nav = loadNavigationHistoryModule()
  let state = nav.createAppNavigationHistory()

  const p1 = { kind: 'project', projectId: 'proj-1' }
  const t1 = { kind: 'thread', projectId: 'proj-1', threadId: 'thread-1' }
  const tab1 = { kind: 'workspace-tab', tabId: 'tab-1' }
  const settings = { kind: 'settings', category: 'general' }

  state = nav.pushAppNavigationEntry(state, p1)
  state = nav.pushAppNavigationEntry(state, p1) // consecutive duplicate ignored
  assert.equal(state.entries.length, 1)
  assert.equal(nav.canNavigateAppHistory(state, 'back', alwaysValid), false)
  assert.equal(nav.canNavigateAppHistory(state, 'forward', alwaysValid), false)

  state = nav.pushAppNavigationEntry(state, t1)
  state = nav.pushAppNavigationEntry(state, tab1)
  state = nav.pushAppNavigationEntry(state, settings)
  assert.equal(state.entries.length, 4)
  assert.equal(state.index, 3)
  assert.equal(nav.canNavigateAppHistory(state, 'back', alwaysValid), true)
  assert.equal(nav.canNavigateAppHistory(state, 'forward', alwaysValid), false)

  const back1 = nav.stepAppNavigationHistory(state, 'back', alwaysValid)
  assert.deepEqual(back1.entry, tab1)
  state = back1.history
  assert.equal(nav.canNavigateAppHistory(state, 'forward', alwaysValid), true)

  const back2 = nav.stepAppNavigationHistory(state, 'back', alwaysValid)
  assert.deepEqual(back2.entry, t1)
  state = back2.history

  const fwd1 = nav.stepAppNavigationHistory(state, 'forward', alwaysValid)
  assert.deepEqual(fwd1.entry, tab1)
  state = fwd1.history

  // Navigating to a new destination after stepping back truncates the forward branch
  const p2 = { kind: 'project', projectId: 'proj-2' }
  state = nav.pushAppNavigationEntry(state, p2)
  assert.equal(state.entries.length, 4)
  assert.deepEqual(nav.currentAppNavigationEntry(state), p2)
  assert.equal(nav.canNavigateAppHistory(state, 'forward', alwaysValid), false)
})

test('navigation history skips deleted or archived targets when stepping back/forward', () => {
  const nav = loadNavigationHistoryModule()
  let state = nav.createAppNavigationHistory()

  const p1 = { kind: 'project', projectId: 'proj-1' }
  const removedThread = { kind: 'thread', projectId: 'proj-1', threadId: 'thread-deleted' }
  const p2 = { kind: 'project', projectId: 'proj-2' }

  state = nav.pushAppNavigationEntry(state, p1)
  state = nav.pushAppNavigationEntry(state, removedThread)
  state = nav.pushAppNavigationEntry(state, p2)

  const isValid = (entry) => entry.kind !== 'thread' || entry.threadId !== 'thread-deleted'
  assert.equal(nav.canNavigateAppHistory(state, 'back', isValid), true)

  const stepped = nav.stepAppNavigationHistory(state, 'back', isValid)
  assert.deepEqual(stepped.entry, p1)
  assert.equal(stepped.history.index, 0)
  assert.equal(nav.canNavigateAppHistory(stepped.history, 'back', isValid), false)
  assert.equal(nav.canNavigateAppHistory(stepped.history, 'forward', isValid), true)
})

test('navigation history enforces max length cap', () => {
  const nav = loadNavigationHistoryModule()
  let state = nav.createAppNavigationHistory()
  for (let i = 0; i < 10; i += 1) {
    state = nav.pushAppNavigationEntry(state, { kind: 'project', projectId: `proj-${i}` }, 5)
  }
  assert.equal(state.entries.length, 5)
  assert.equal(state.index, 4)
  assert.equal(state.entries[0].projectId, 'proj-5')
  assert.equal(state.entries[4].projectId, 'proj-9')
})
