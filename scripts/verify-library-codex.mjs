// Run with "node scripts/verify-library-codex.mjs [path-to-codex]".
// Real app-server, synthetic local Responses endpoint and per-run HOME.
// No user API key, workspace, Codex history, real model, or source documents.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { buildSync } from 'esbuild'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-library-codex-')))
const home = path.join(root, 'home')
const cwd = path.join(root, 'work')
const codexHome = path.join(home, '.codex')
const executablePath = process.argv[2] ? path.resolve(process.argv[2]) : ''
const service = http.createServer()
let current
let sequence = 0
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg=='

// Each new model request first asks to use the tool if it is available, even
// on a withdrawn turn. The next response completes normally in both cases.
service.on('request', async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/responses') return res.writeHead(404).end()
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const request = JSON.parse(Buffer.concat(chunks).toString())
  if (!current.callId) {
    current.image = JSON.stringify(request.input).includes('data:image/png;base64,' + png)
    current.exposed = request.tools.some(tool => tool.name === 'agentos_library')
  } else {
    // Resumed sessions include old outputs. Match this call, not the whole history.
    const output = JSON.stringify(request.input.find(item =>
      item.type === 'function_call_output' && item.call_id === current.callId) ?? null)
    current.returned = output.includes('RETURNED_' + current.label)
    current.denied = output.includes('Library lookup unavailable')
  }
  const id = ++sequence
  const response = {
    id: 'resp_local_' + id, object: 'response', model: 'gpt-5.4',
    created_at: Math.floor(Date.now() / 1000), output: [],
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  const emit = event => res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
  emit({ type: 'response.created', response: { ...response, status: 'in_progress' } })
  let item
  if (!current.callId && current.exposed) {
    current.callId = 'call_fixed_' + id
    item = {
      id: 'fc_fixed_' + id, type: 'function_call', call_id: current.callId,
      name: 'agentos_library', arguments: JSON.stringify({ op: 'search', query: 'local' }), status: 'completed',
    }
    emit({ type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', arguments: '' } })
    emit({ type: 'response.function_call_arguments.delta', item_id: item.id, output_index: 0, delta: item.arguments })
  } else {
    const part = { type: 'output_text', text: 'synthetic ' + current.label, annotations: [] }
    item = { id: 'msg_local_' + id, type: 'message', role: 'assistant', status: 'completed', content: [part] }
    emit({ type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } })
    emit({ type: 'response.output_text.delta', output_index: 0, item_id: item.id, content_index: 0, delta: part.text })
  }
  emit({ type: 'response.output_item.done', output_index: 0, item })
  emit({ type: 'response.completed', response: {
    ...response, output: [item], status: 'completed', usage: { input_tokens: 20, output_tokens: 10, total_tokens: 30 },
  } })
  res.end()
})

try {
  for (const dir of [home, cwd, codexHome]) fs.mkdirSync(dir, { mode: 0o700 })
  const bundle = path.join(root, 'adapter.cjs')
  buildSync({
    entryPoints: [path.resolve(import.meta.dirname, '../electron/agent-backends/codex/adapter.ts')],
    platform: 'node', format: 'cjs', bundle: true, outfile: bundle,
  })
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  fs.writeFileSync(path.join(codexHome, 'config.toml'), [
    'model_provider = "library_fixture"',
    'model = "gpt-5.4"',
    '[analytics]',
    'enabled = false',
    '[model_providers.library_fixture]',
    'name = "Local fixture"',
    'base_url = "http://127.0.0.1:' + service.address().port + '/v1"',
    'wire_api = "responses"',
    'requires_openai_auth = false',
    'supports_websockets = false',
    'request_max_retries = 0',
    'stream_max_retries = 0',
  ].join('\n'))
  // This standalone test process supplies a clean environment to the same
  // launcher that the desktop app uses, including its path discovery.
  const isolated = {
    HOME: home, USERPROFILE: home, CODEX_HOME: codexHome, LANG: 'en_US.UTF-8', PATH: process.env.PATH,
    TMPDIR: root, TEMP: root, TMP: root, USER: 'library_probe',
    NO_PROXY: 'localhost,127.0.0.1', HTTP_PROXY: 'http://127.0.0.1:1',
    HTTPS_PROXY: 'http://127.0.0.1:1', ALL_PROXY: 'http://127.0.0.1:1',
  }
  if (process.platform === 'win32') Object.assign(isolated, { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec })
  for (const key of Object.keys(process.env)) delete process.env[key]
  Object.assign(process.env, isolated)
  const { CodexBackendAdapter } = createRequire(import.meta.url)(bundle)
  const adapter = new CodexBackendAdapter(() => ({
    enabled: true, executablePath, defaultModel: 'gpt-5.4', models: ['gpt-5.4'],
  }))

  async function turn(label, sessionId, allowed, exposed, permissionMode = 'plan') {
    current = { label, exposed: false, dispatched: 0, returned: false, denied: false }
    const events = []
    const abort = new AbortController()
    const timeout = setTimeout(() => abort.abort(), 15000)
    try {
      await adapter.runTurn({
        requestId: label, assistantMessageId: 'assistant-' + label, threadId: 'p-test',
        cwd, permissionMode, effectivePermissionMode: permissionMode, sessionId,
        prompt: 'synthetic ' + label, payload: { text: 'synthetic ' + label }, attachments: label === 'native-fresh' ? [{kind:'image', name:'tide.png', path:'', mimeType:'image/png', base64:png}] : [],
        agents: {}, uiLocale: 'zh', abortSignal: abort.signal, emit: event => events.push(event),
        requestPermission: async () => ({ behavior: 'deny' }), requestUserQuestion: async () => ({ behavior: 'deny' }),
        checkRuntimeMutation: async () => ({ allowed: false }), notifyBeforeTool() {}, notifyAfterTool() {},
        libraryDispatch: allowed ? async command => {
          assert.deepEqual(command, { op: 'search', query: 'local' })
          current.dispatched++
          return { snippet: 'RETURNED_' + label }
        } : undefined,
      })
    } finally {
      clearTimeout(timeout)
    }
    const final = events.at(-1)
    assert.equal(final?.type, 'result', final?.message)
    assert.equal(final.result, 'synthetic ' + label)
    assert.equal(current.exposed, exposed, label)
    if (label === 'native-fresh') assert.equal(current.image,true)
    assert.ok(!JSON.stringify(events).includes(png))
    assert.equal(current.dispatched, allowed && exposed ? 1 : 0, label)
    assert.equal(current.returned, allowed && exposed, label)
    assert.equal(current.denied, !allowed && exposed, label)
    assert.doesNotMatch(JSON.stringify(events), /RETURNED_|tool_start|tool_done/)
    assert.ok(final.sessionId)
    if (sessionId) assert.equal(final.sessionId, sessionId)
    console.log(JSON.stringify({ ...current, permissionMode, resumed: Boolean(sessionId) }))
    return final.sessionId
  }

  const session = await turn('native-fresh', undefined, true, true)
  await turn('native-resume', session, true, true)
  await turn('native-denied', session, false, true)
  await turn('native-regrant', session, true, true, 'default')
  const old = await turn('legacy-fresh', undefined, false, false)
  await turn('legacy-resume', old, true, false)
} finally {
  service.closeAllConnections()
  service.close()
  fs.rmSync(root, { recursive: true, force: true })
}
