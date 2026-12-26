// AC-APP-033. Run after the desktop build with:
// node_modules/.bin/electron scripts/verify-project-app-command.cjs
// Optional TMPDIR, PROJECT_APP_EVIDENCE and PROJECT_APP_TEST_RESOURCES (offline .app/Contents/Resources).
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { register } = require('node:module')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')
const { app, shell } = require('electron')
const ts = require('typescript')

assert.ok(!process.env.PROJECT_APP_REOPEN && !process.argv.includes('--neon'), 'Fresh offline profile only')
register(pathToFileURL(join(__dirname, 'project-app/linked/loader.mjs')))
const { run } = require('./project-app/window.cjs')
const prompt = '请摘出合成卡片中的颜色。卡片标记：靛蓝。'
const answer = '这张合成卡片的颜色是靛蓝。'
const pick = { backendId: 'antigravity', providerId: 'antigravity', anthropicModel: 'synthetic-local-command' }
let folder, executablePath, ledger

// Standalone text-only ACP fixture. No account, network, tool calls or external services.
function syntheticAcp(expected) {
  const fs = require('node:fs')
  const { join } = require('node:path')
  if (process.argv.includes('--version')) return console.log('1.0.0-offline')
  if (process.argv[2] !== 'acp') process.exit(2)
  const sessionId = require('node:crypto').randomUUID()
  const send = data => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
  let session
  const input = require('node:readline').createInterface({ input: process.stdin })
  input.on('close', () => process.exit(0))
  input.on('line', line => {
    const { id, method, params } = JSON.parse(line)
    const reply = result => send({ id, result })
    if (method === 'initialize') return reply({ protocolVersion: 1 })
    if (method === 'session/new') { session = params; return reply({ sessionId }) }
    if (method === 'session/set_mode' && params.sessionId === sessionId) return reply({})
    if (method === 'session/cancel') return process.exit(0)
    if (method !== 'session/prompt') {
      if (id != null) send({ id, error: { code: -32601, message: 'Unsupported operation' } })
      return
    }
    const proof = {
      modelMatched: session?.model === expected.model,
      folderMatched: session?.cwd === expected.folder && process.cwd() === expected.folder,
      promptMatched: params.prompt.length === 1 && params.prompt[0].type === 'text' && params.prompt[0].text.includes(expected.prompt),
      noMcpServers: (session?.mcpServers?.length ?? 0) === 0,
      sameSession: params.sessionId === sessionId,
    }
    fs.appendFileSync(join(__dirname, 'calls.jsonl'), JSON.stringify(proof) + '\n')
    if (!Object.values(proof).every(Boolean)) process.exit(3)
    setTimeout(() => {
      send({ method: 'session/update', params: { sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: expected.answer },
      } } })
      reply({ stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 3, totalTokens: 13 } })
    }, 300)
  })
}

// This caller is a module, not a window global. Use its stock adapter and original preload.
// Forward only actual broker snapshots for its thread, with the same phase mapping as AppShell.
async function exercise({ agentCommandChannel: channel, createProjectChatAgentCommandRuntime, sendAgentCommand }, projectId, text) {
  const api = window.projectChat
  const proof = { events: [], phases: [], opened: false }
  const runtime = createProjectChatAgentCommandRuntime(api, () => { proof.opened = true })
  const release = channel.configure({ projectId, runtime, defaultNavigation: 'stay' })
  const stop = channel.subscribe(event => {
    if (proof.events.at(-1) !== event.status) proof.events.push(event.status)
  })
  const off = api.onEvent(event => {
    if (event.type !== 'snapshot' || event.projectId !== projectId) return
    for (const run of event.snapshot.runs) {
      if (!channel.getThreadStatus(run.threadId)) continue
      if (proof.phases.at(-1) !== run.phase) proof.phases.push(run.phase)
      const status = run.phase === 'waiting_permission' ? 'waiting' : run.phase === 'waiting_answer' ? 'asking' :
        run.phase === 'submitting' ? 'running' : run.phase
      channel.reportThreadStatus(run.threadId, status, run.error?.code)
    }
  })
  try {
    const sent = await sendAgentCommand(text, { threadTitle: '合成卡片记录' })
    const end = Date.now() + 15000
    const status = () => channel.getThreadStatus(sent.threadId)
    while (Date.now() < end && !['succeeded', 'failed', 'cancelled'].includes(status()?.status)) {
      await new Promise(resolve => setTimeout(resolve, 60))
    }
    proof.final = status()?.status
    proof.sameCommand = sent.projectId === projectId && sent.commandId === status()?.commandId &&
      sent.threadId === status()?.threadId && status()?.projectId === projectId
    return { proof, threadId: sent.threadId }
  } catch (error) {
    return { proof: { ...proof, error: error.code || error.name } }
  } finally { off(); stop(); release() }
}

run(async ({ base, home, profile, write, errors }) => {
  app.setPath('appData', home)
  app.setActivationPolicy?.('prohibited')
  app.dock?.hide()
  app.commandLine.appendSwitch('disable-background-networking')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  app.on('browser-window-created', (_, win) => {
    if (win.isVisible()) { win.hide(); errors.push('Unexpected visible window') }
  })
  globalThis.fetch = async () => { throw Error('External network disabled') }
  shell.openExternal = shell.openPath = async () => { errors.push('Unexpected OS navigation'); return '' }
  process.chdir(home)
  for (const key of Object.keys(process.env)) {
    if (!['HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'PROJECT_APP_TEST_RESOURCES', 'PROJECT_APP_EVIDENCE'].includes(key)) delete process.env[key]
  }
  const root = fs.realpathSync.native(base)
  const bin = join(root, 'synthetic-bin')
  folder = join(root, 'synthetic-project')
  fs.mkdirSync(folder)
  fs.mkdirSync(bin)
  process.env.PATH = bin + ':/usr/bin:/bin'
  ledger = join(bin, 'calls.jsonl')
  executablePath = join(bin, 'agy')
  const script = join(bin, 'local-acp.cjs')
  const expected = { folder, model: pick.anthropicModel, prompt, answer }
  fs.writeFileSync(script, '(' + syntheticAcp.toString() + ')(' + JSON.stringify(expected) + ')\n')
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'"
  fs.writeFileSync(executablePath, '#!/bin/sh\nexec /usr/bin/env -i ELECTRON_RUN_AS_NODE=1 HOME=' +
    quote(home) + ' TMPDIR=' + quote(root) + ' ' + quote(process.execPath) + ' ' + quote(script) + ' "$@"\n', { mode: 0o700 })
  const off = { enabled: false, executablePath: join(bin, 'absent'), models: [], defaultModel: '' }
  write(join(profile, 'desktop-preferences.json'), { locale: 'zh', hideDockIcon: true })
  write(join(profile, 'agent-backend-settings.json'), { version: 1, backends: {
    'claude-code': off, codex: off, 'deepseek-harness': off,
    antigravity: { enabled: true, executablePath, models: [pick.anthropicModel], defaultModel: pick.anthropicModel, extraArgs: [] },
  } })
  write(join(profile, 'agent-mode-settings.json'), { projects: { [folder]: { projectModelPick: pick } } })
}, async ({ js, workspace, create, click, wait, output, write, step, BrowserWindow, dialogs }) => {
  const receipt = { acceptance: 'AC-APP-033', packaged: app.isPackaged, hidden: true, provider: 'synthetic ACP',
    caller: 'repository command module with native preload and broker snapshots', threadModelOverride: false, ok: false }
  const save = () => write(join(output, 'command.json'), receipt)
  save()
  const settings = await js('window.claudeChat.getBackendSettings()')
  const enabled = Object.entries(settings.backends).filter(([, row]) => row.enabled)
  assert.deepEqual(enabled.map(([id]) => id), [pick.backendId])
  assert.equal(enabled[0][1].installed, true)
  assert.equal(enabled[0][1].executablePath, executablePath)
  assert.equal((await workspace())?.projects.length ?? 0, 0)
  await create('本地指令验证', [folder], 'default')
  const project = (await workspace()).projects[0]
  assert.equal(project.path, folder)
  const configured = await js('window.desktop.getAgentModeSettings(' + JSON.stringify(folder) + ')')
  assert.equal(configured.ok, true)
  assert.deepEqual(configured.settings.projectModelPick, pick)

  const source = fs.readFileSync(join(__dirname, '../src/agent-command-channel.ts'), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const { proof, threadId } = await js('(async () => {const exports = {}; ((exports) => {\n' + code + '\n})(exports); return (' +
    exercise.toString() + ')(exports,' + JSON.stringify(project.id) + ',' + JSON.stringify(prompt) + ')})()')
  receipt.channel = proof
  save()
  assert.equal(proof.error, undefined, 'Original command rejected: ' + proof.error)
  assert.equal(proof.final, 'succeeded')
  assert.deepEqual(proof.events, ['creating', 'running', 'succeeded'])
  assert.ok(proof.phases.includes('succeeded') && proof.sameCommand && !proof.opened)

  const state = await workspace()
  assert.equal(state.threads.length, 1)
  const thread = state.threads[0]
  assert.equal(thread.id, threadId)
  assert.equal(thread.projectId, project.id)
  assert.equal(thread.creationSource.kind, 'app-command')
  assert.deepEqual(thread.chatState.modelPick, configured.settings.projectModelPick)
  const messages = thread.chatState.items.filter(item => item.type === 'message')
  assert.equal(messages.filter(m => m.role === 'user' && m.content === prompt).length, 1)
  assert.equal(messages.filter(m => m.role === 'assistant' && m.status === 'done' && m.content === answer).length, 1)
  await click('.app-thread-select')
  await wait(() => js('!!document.querySelector(".app-thread-select[aria-current=page]") && ' +
    'document.querySelector(".chat-message--user")?.innerText.includes(' + JSON.stringify(prompt) + ') && ' +
    'document.querySelector(".chat-message--assistant")?.innerText.includes(' + JSON.stringify(answer) + ')'), 'native transcript')
  const calls = fs.readFileSync(ledger, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(calls.length, 1)
  assert.ok(Object.values(calls[0]).every(Boolean))
  assert.equal(dialogs.length, 0)
  assert.equal(BrowserWindow.getAllWindows().some(win => win.isVisible()), false)
  Object.assign(receipt, { ok: true, inheritedProjectModel: true, storedUserMessage: 1, storedFinalAnswer: 1,
    nativeTranscriptReadBack: true, calls })
  save()
  step('Original command succeeded once with the project default and was readable in native chat')
})
