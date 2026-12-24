import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const testDir = dirname(fileURLToPath(import.meta.url))

function loadSource(relative, localRequire = require) {
  const modulePath = resolve(testDir, relative)
  const source = readFileSync(modulePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: modulePath,
  })
  const module = { exports: {} }
  Function('exports', 'module', 'require', outputText)(module.exports, module, localRequire)
  return module.exports
}

const { createAutoSaveController } = loadSource('../src/hooks/auto-save-controller.ts')

const delay = (ms) => new Promise((r) => setTimeout(r, ms))

test('AC-SAVE-001/014: saveNow persists immediately and transitions saving -> saved -> idle', async () => {
  const saved = []
  const statuses = []
  const ctrl = createAutoSaveController({
    debounceMs: 60,
    savedResetMs: 40,
    save: async (value) => {
      saved.push(value)
    },
    onStateChange: (s) => statuses.push(s.status),
  })

  await ctrl.saveNow({ enabled: true })
  assert.deepEqual(saved, [{ enabled: true }])
  assert.deepEqual(statuses, ['saving', 'saved'])

  await delay(60)
  assert.equal(ctrl.getState().status, 'idle')
  ctrl.dispose({ flushOnDispose: false })
})

test('AC-SAVE-005: scheduleSave debounces rapid typing into a single save of the latest value', async () => {
  const saved = []
  const ctrl = createAutoSaveController({
    debounceMs: 40,
    savedResetMs: 500,
    save: async (value) => {
      saved.push(value)
    },
  })

  ctrl.scheduleSave('a')
  ctrl.scheduleSave('ab')
  ctrl.scheduleSave('abc')
  assert.equal(saved.length, 0)
  assert.equal(ctrl.getState().status, 'pending')

  await delay(70)
  assert.deepEqual(saved, ['abc'])
  assert.equal(ctrl.getState().status, 'saved')
  ctrl.dispose({ flushOnDispose: false })
})

test('AC-SAVE-005/006: flush and dispose flush pending debounced edits immediately without waiting', async () => {
  const saved = []
  const ctrl = createAutoSaveController({
    debounceMs: 600,
    savedResetMs: 500,
    save: async (value) => {
      saved.push(value)
    },
  })

  ctrl.scheduleSave('draft-1')
  assert.equal(saved.length, 0)
  await ctrl.flush()
  assert.deepEqual(saved, ['draft-1'])

  ctrl.scheduleSave('draft-on-unmount')
  ctrl.dispose({ flushOnDispose: true })
  await delay(20)
  assert.deepEqual(saved, ['draft-1', 'draft-on-unmount'])
})

test('AC-SAVE-007 & DI-SAVE-02: serialized coalescing queue merges in-flight edits and marks stale responses isLatest=false', async () => {
  const saved = []
  const successEvents = []
  let releaseFirst
  const firstGate = new Promise((r) => { releaseFirst = r })

  const ctrl = createAutoSaveController({
    debounceMs: 600,
    savedResetMs: 500,
    save: async (value) => {
      saved.push(value)
      if (value === 'v1') {
        await firstGate
      }
    },
    onSuccess: (val, seq, isLatest) => {
      successEvents.push({ val, seq, isLatest })
    },
  })

  const p1 = ctrl.saveNow('v1')
  // While v1 is in-flight, fire v2, v3, v4 — only v4 should be written next
  void ctrl.saveNow('v2')
  void ctrl.saveNow('v3')
  void ctrl.saveNow('v4')

  releaseFirst()
  await p1
  await delay(20)

  assert.deepEqual(saved, ['v1', 'v4'])
  assert.equal(successEvents.length, 2)
  assert.equal(successEvents[0].val, 'v1')
  assert.equal(successEvents[0].isLatest, false)
  assert.equal(successEvents[1].val, 'v4')
  assert.equal(successEvents[1].isLatest, true)
  ctrl.dispose({ flushOnDispose: false })
})

test('AC-SAVE-009 & DI-SAVE-03: snapshot binds target projectPath so project switch flush writes to original project', async () => {
  const writes = []
  const ctrl = createAutoSaveController({
    debounceMs: 600,
    savedResetMs: 500,
    save: async (snapshot) => {
      writes.push(snapshot)
    },
  })

  ctrl.scheduleSave({ projectPath: '/proj/A', content: 'A-notes' })
  // Simulate switching to project B: flush before resetting
  await ctrl.flush()
  ctrl.reset()
  ctrl.scheduleSave({ projectPath: '/proj/B', content: 'B-notes' })
  await ctrl.flush()

  assert.deepEqual(writes, [
    { projectPath: '/proj/A', content: 'A-notes' },
    { projectPath: '/proj/B', content: 'B-notes' },
  ])
  ctrl.dispose({ flushOnDispose: false })
})

test('AC-SAVE-010/011 & DI-SAVE-04: validate blocks invalid intermediate states and resumes when valid', async () => {
  const saved = []
  const ctrl = createAutoSaveController({
    debounceMs: 25,
    savedResetMs: 500,
    validate: (v) => (!v.name.trim() ? 'Name required' : null),
    save: async (v) => {
      saved.push(v)
    },
  })

  ctrl.scheduleSave({ name: '   ' })
  assert.equal(ctrl.getState().status, 'invalid')
  assert.equal(ctrl.getState().message, 'Name required')
  await delay(40)
  assert.equal(saved.length, 0)

  ctrl.scheduleSave({ name: 'github' })
  await delay(45)
  assert.deepEqual(saved, [{ name: 'github' }])
  assert.equal(ctrl.getState().status, 'saved')
  ctrl.dispose({ flushOnDispose: false })
})

test('AC-SAVE-016 & DI-SAVE-06: text/form failure preserves retry capability and retry succeeds', async () => {
  let attempt = 0
  const saved = []
  const ctrl = createAutoSaveController({
    debounceMs: 20,
    savedResetMs: 500,
    save: async (v) => {
      attempt += 1
      if (attempt === 1) throw new Error('EACCES: permission denied')
      saved.push(v)
    },
  })

  await ctrl.saveNow('secret-draft')
  assert.equal(ctrl.getState().status, 'error')
  assert.equal(ctrl.getState().message, 'EACCES: permission denied')
  assert.equal(ctrl.getState().canRetry, true)

  await ctrl.retry()
  assert.deepEqual(saved, ['secret-draft'])
  assert.equal(ctrl.getState().status, 'saved')
  ctrl.dispose({ flushOnDispose: false })
})

test('AC-SAVE-017 & Q-002: discrete switch failure runs rollback and hides retry button', async () => {
  let uiToggle = false
  const ctrl = createAutoSaveController({
    debounceMs: 20,
    savedResetMs: 500,
    save: async () => ({ ok: false, error: 'Disk full' }),
  })

  uiToggle = true
  await ctrl.saveNow(
    { enabled: true },
    {
      onRollback: () => {
        uiToggle = false
      },
    },
  )

  assert.equal(uiToggle, false)
  assert.equal(ctrl.getState().status, 'error')
  assert.equal(ctrl.getState().message, 'Disk full')
  assert.equal(ctrl.getState().canRetry, false)
  ctrl.dispose({ flushOnDispose: false })
})

test('Q-003: in-flight failure with newer queued snapshot automatically continues saving latest snapshot', async () => {
  const attempts = []
  let failFirst
  const firstGate = new Promise((_, reject) => { failFirst = reject })

  const ctrl = createAutoSaveController({
    debounceMs: 20,
    savedResetMs: 500,
    save: async (v) => {
      attempts.push(v)
      if (v === 'v1') {
        await firstGate
      }
    },
  })

  let rolledBack = false
  const p1 = ctrl.saveNow('v1', {
    onRollback: () => {
      rolledBack = true
    },
  })
  void ctrl.saveNow('v2')

  failFirst(new Error('transient error'))
  await p1
  await delay(20)

  assert.deepEqual(attempts, ['v1', 'v2'])
  assert.equal(rolledBack, false)
  assert.equal(ctrl.getState().status, 'saved')
  ctrl.dispose({ flushOnDispose: false })
})

test('AC-SAVE-001..015 & DI-SAVE-01/03/04/05: all 10 settings surfaces wire shared useAutoSave and SaveStatusIndicator', () => {
  const root = resolve(testDir, '..')
  const read = (rel) => readFileSync(resolve(root, rel), 'utf8')

  const claudePage = read('src/components/setting/ClaudeAgentSettingsPage.tsx')
  const mcpPage = read('src/components/setting/McpSettingsPage.tsx')
  const mcpForm = read('src/components/setting/McpConnectionForm.tsx')
  const backendsPage = read('src/components/setting/AgentBackendsSettingsPage.tsx')
  const cliPanel = read('src/components/setting/CliBackendSettingsPanel.tsx')
  const agentModePage = read('src/components/setting/AgentModeSettingsPage.tsx')
  const projectHome = read('src/components/chat/ProjectHomeSurface.tsx')

  // DI-SAVE-01: all settings surfaces reuse shared useAutoSave and SaveStatusIndicator
  assert.match(claudePage, /from '\.\.\/\.\.\/hooks\/useAutoSave'/)
  assert.match(claudePage, /testId="claude-models-save-status"/)
  assert.match(mcpPage, /useAutoSave<Server\[\]>/)
  assert.match(mcpPage, /testId="global-mcp-save-status"/)
  assert.match(claudePage, /testId="global-web-search-save-status"/)
  assert.match(backendsPage, /from '\.\.\/\.\.\/hooks\/useAutoSave'/)
  assert.match(cliPanel, /testId=\{`cli-backend-save-status-\$\{backendId\}`\}/)
  assert.match(agentModePage, /from '\.\.\/\.\.\/hooks\/useAutoSave'/)
  assert.match(agentModePage, /testId="agent-mode-save-status"/)
  assert.match(projectHome, /from '\.\.\/\.\.\/hooks\/useAutoSave'/)
  assert.match(projectHome, /testId="project-settings-save-status"/)
  assert.match(projectHome, /testId="project-context-save-status"/)
  assert.match(projectHome, /testId="project-skills-save-status"/)
  assert.match(projectHome, /testId="project-mcp-save-status"/)
  assert.match(projectHome, /testId="project-card-order-save-status"/)

  // Redundant manual save buttons removed
  assert.doesNotMatch(claudePage, /data-testid="web-search-settings-save"/)
  assert.doesNotMatch(claudePage, /t\('settings\.models\.saveChanges'\)/)
  assert.doesNotMatch(cliPanel, /保存配置/)
  assert.doesNotMatch(agentModePage, /t\('settings\.agentMode\.confirm'\)/)

  // DI-SAVE-04: Global MCP validates non-empty and unique names before save
  assert.match(mcpForm, /t\('settings\.mcp\.nameRequired'\)/)
  assert.match(mcpForm, /t\('settings\.mcp\.nameDuplicate'/)

  // DI-SAVE-05: New MCP Server and destructive actions retain explicit confirmation
  assert.match(mcpForm, /data-testid="mcp-connect"/)
  assert.match(mcpPage, /window\.confirm\(t\('settings\.mcp\.deleteConfirm'/)
  assert.match(mcpForm, /local && !trusted/)
  assert.match(mcpForm, /data-testid="mcp-trust"/)
  assert.match(mcpPage, /await save.saveNow\(next\)/)

  // DI-SAVE-03: Modal close, panel switch, Escape, and project switch flush pending edits
  assert.match(projectHome, /handleCloseAgentSettingsWithFlush/)
  assert.match(projectHome, /handleAgentSettingsPanelChangeWithFlush/)
  assert.match(projectHome, /event\.key !== 'Escape'/)
  assert.match(projectHome, /readOnly=\{readOnly\}/)
})

test('Model-switching & cross-window sync regressions are fixed across renderer and Electron IPC', () => {
  const root = resolve(testDir, '..')
  const read = (rel) => readFileSync(resolve(root, rel), 'utf8')

  const appShell = read('src/components/AppShell.tsx')
  const workspace = read('src/components/AppShellWorkspace.tsx')
  const projectHome = read('src/components/chat/ProjectHomeSurface.tsx')
  const mainTs = read('electron/main.ts')
  const projectChatIpc = read('electron/project-chat-ipc.ts')
  const runtimeChatIpc = read('electron/runtime-chat-ipc.ts')

  // Keep an unavailable project or Skill binding instead of silently selecting a different account.
  assert.match(appShell, /const pick = result.settings.projectModelPick/)
  assert.match(appShell, /if \(!snapshot \|\| !cliSettings\) throw/)
  assert.match(appShell, /const modelPick = resolveEffectiveModelPick\(snapshot.settings, selected\?\.pick, cliSettings\)\s+if \(!modelPick\) throw new Error\(t\('chat.modelUnavailable'\)\)/)
  assert.match(appShell, /CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT/)
  assert.match(workspace, /CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT/)
  assert.match(projectHome, /buildAllModelPickRows\(snapshot.settings.providers, slots, .*cliSettings/)
  assert.match(projectHome, /rawPick && !row && <option disabled/)

  // Main process invalidates CLI availability cache and broadcasts catalog changes
  assert.match(mainTs, /invalidateBackendAvailabilityCache\(\)/)
  assert.match(mainTs, /clearClaudeAgentSettingsData\(userDataPath\)[\s\S]{0,220}claude-agent-settings:catalog-changed/)

  // Scoped windows do not receive host CLI executablePath/extraArgs
  for (const ipc of [projectChatIpc, runtimeChatIpc]) {
    assert.match(ipc, /import \{ projectCliBackends \} from '\.\/chat-model-projection'/)
    assert.match(ipc, /projectCliBackends\(raw\.cliBackends\)/)
  }
  const projection = read('electron/chat-model-projection.ts')
  assert.match(projection, /function projectCliBackends/)
  assert.match(projection, /executablePath: ''/)
  assert.match(projection, /extraArgs: \[\]/)
  assert.match(projection, /cleanEffortCatalog\(entry\.reasoningEfforts\)/)
})

test('AC-SAVE-008/009: unmount with an active write drains the final project snapshot', async () => {
  const writes = []
  let finish
  const gate = new Promise(resolve => { finish = resolve })
  const ctrl = createAutoSaveController({ save: async value => { writes.push(value); await gate } })
  const writing = ctrl.saveNow('A1')
  ctrl.scheduleSave('A2')
  ctrl.dispose()
  finish()
  await writing
  assert.deepEqual(writes, ['A1', 'A2'])
})

test('AC-SAVE-007/008/015: newer input supersedes queued work and stale success or failure', async () => {
  for (const input of ['C', '']) {
    for (const ok of [true, false]) {
      const writes = []
      let finish
      const gate = new Promise(resolve => { finish = resolve })
      const ctrl = createAutoSaveController({
        validate: v => v ? null : 'required',
        save: async v => { writes.push(v); return v === 'A' ? gate : { ok: true } },
      })
      let rolledBack = false
      const writing = ctrl.saveNow('A', { onRollback: () => { rolledBack = true } })
      void ctrl.saveNow('B')
      ctrl.scheduleSave(input)
      finish({ ok })
      await writing
      assert.equal(rolledBack, false)
      assert.equal(ctrl.getState().status, input ? 'pending' : 'invalid')
      await ctrl.flush()
      assert.deepEqual(writes, input ? ['A', 'C'] : ['A'])
      ctrl.dispose()
    }
  }
})

test('AC-SAVE-017: repeated failure rolls back to the last confirmed value', async () => {
  for (const firstOK of [false, true]) {
    const ctrl = createAutoSaveController({ save: async value => ({ ok: value && firstOK }) })
    let visible
    const writing = ctrl.saveNow(true, { previous: false, onRollback: value => { visible = value } })
    void ctrl.saveNow(false, { previous: true, onRollback: value => { visible = value } })
    await writing
    assert.equal(visible, firstOK)
    ctrl.dispose()
  }
})

test('AC-SAVE-010: empty and duplicate manual MCP names never remove an existing deny policy', () => {
  const { buildMcpPolicyDraft } = loadSource('../src/components/chat/mcp-policy-draft.ts')
  const saved = { mcp__one__read: 'deny', mcp__one__write: 'allow' }
  const rows = Object.entries(saved).map(([toolName, policy], id) => ({ id, toolName, policy }))
  const build = name => buildMcpPolicyDraft([rows[0], { ...rows[1], toolName: name }], saved, new Set(), key => key)
  for (const name of ['', ' ', 'mcp__', ' mcp__one__read ']) {
    assert.ok(build(name).error)
    assert.deepEqual(build(name).policies, saved)
  }
  assert.deepEqual(build('mcp__one__append').policies, { mcp__one__read: 'deny', mcp__one__append: 'allow' })
  assert.ok(buildMcpPolicyDraft([rows[1], rows[1]], saved, new Set(['mcp__one__read']), key => key).error)
})

test('AC-SAVE-009: project document patches leave untouched files intact and validate before writing', async t => {
  const { writeAgentDocumentChanges } = loadSource('./agent-project-documents.ts')
  const fs = await import('node:fs/promises')
  const folder = await fs.mkdtemp(resolve(require('node:os').tmpdir(), 'settings-docs-'))
  t.after(() => fs.rm(folder, { recursive: true, force: true }))
  const read = name => fs.readFile(resolve(folder, name), 'utf8')
  await fs.writeFile(resolve(folder, 'AGENTS.md'), 'preserve')
  await writeAgentDocumentChanges(folder, { 'GOAL.md': 'one' })
  assert.equal(await read('AGENTS.md'), 'preserve')
  assert.equal(await read('GOAL.md'), 'one')
  assert.deepEqual((await fs.readdir(folder)).sort(), ['AGENTS.md', 'GOAL.md'])
  await assert.rejects(writeAgentDocumentChanges(folder, { 'AGENTS.md': 'bad', 'GOAL.md': 42 }))
  assert.equal(await read('AGENTS.md'), 'preserve')
  await writeAgentDocumentChanges(folder, { 'GOAL.md': '' })
  assert.equal(await read('GOAL.md'), '')
})

test('AC-SAVE-016: StrictMode effect replay still publishes failure and supports retry', async t => {
  const React = require('react')
  const { createRoot } = require('react-dom/client')
  const { useAutoSave } = loadSource('../src/hooks/useAutoSave.ts', id => id === './auto-save-controller' ? { createAutoSaveController } : require(id))
  const target = new EventTarget()
  const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {} }
  doc.defaultView = win
  Object.assign(target, { nodeType: 1, ownerDocument: doc, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', style: {} })
  Object.assign(globalThis, { document: doc, window: win, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(target)
  t.after(async () => {
    await React.act(async () => root.unmount())
    delete globalThis.document
    delete globalThis.window
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  })
  let controller
  let attempts = 0
  function Probe() {
    controller = useAutoSave({ flushOnWindowLeave: false, save: async () => ({ ok: ++attempts > 1 }) })
    return null
  }
  await React.act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Probe))))
  await React.act(async () => controller.saveNow('draft'))
  assert.equal(controller.status, 'error')
  assert.equal(controller.canRetry, true)
  await React.act(async () => controller.retry())
  assert.equal(controller.status, 'saved')
})
