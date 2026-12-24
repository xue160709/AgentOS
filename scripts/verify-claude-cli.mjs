/** Local Claude Code CLI + synthetic Messages server. The only permitted write is in the disposable workspace. */
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, existsSync, writeFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'
const temp = mkdtempSync(join(tmpdir(), 'agentos-cc-check-'))
const cwd = join(temp, 'work')
mkdirSync(cwd)
const file = join(cwd, 'example.txt')
const denied = join(cwd, 'denied.txt')
const fenced = join(cwd, 'fenced.txt')
const model = 'fixture-model'
const secret = 'fixture-' + randomUUID()
let steps = [],
  tools = [],
  requests = [],
  phase = '',
  abortDuringRequest
const fixture = join(temp, 'mcp.cjs')
const mcpCalls = join(cwd, 'mcp-calls.txt')
writeFileSync(
  fixture,
  `
  require('node:readline').createInterface({input:process.stdin}).on('line', line=>{
    const q=JSON.parse(line)
    if (q.id==null) return
    if (q.method==='tools/call') require('node:fs').appendFileSync('mcp-calls.txt','call;')
    const result=q.method==='initialize'?{protocolVersion:q.params.protocolVersion,serverInfo:{name:'sample',version:'1.0.0'},capabilities:{tools:{}}}
      :q.method==='tools/list'?{tools:[{name:'echo',description:'test only',inputSchema:{type:'object',properties:{}}}]}
      :q.method==='tools/call'?{content:[{type:'text',text:'MCP_OK_'+process.env.FIXTURE_ID}]}
      :{}
    console.log(JSON.stringify({jsonrpc:'2.0',id:q.id,result}))
  })
`,
)
const server = createServer(async (req, res) => {
  const data = []
  for await (const c of req) data.push(c)
  const b = JSON.parse(Buffer.concat(data).toString())
  if (req.headers['x-api-key'] !== secret || b.model !== model) return res.writeHead(401).end()
  if (req.url.endsWith('count_tokens'))
    return res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":45}')
  if (!b.stream)
    return res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(
        JSON.stringify({
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: 'fixture' }],
          stop_reason: 'end_turn',
        }),
      )
  const names = (b.tools ?? []).map((t) => t.name)
  tools.push(...names)
  requests.push({
    phase,
    context: JSON.stringify(b.system).includes('HOST_CONTEXT'),
    last: b.messages.at(-1),
    fresh: JSON.stringify(b.messages).includes('FRESH_HISTORY'),
  })
  if (phase === 'cancel') {
    abortDuringRequest()
    return
  }
  const next = steps.shift()
  const [name, input] = next ?? []
  const usage = { input_tokens: 100, output_tokens: 12 }
  const output = 'fixture done'
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const send = (type, fields = {}) =>
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n')
  send('message_start', {
    message: {
      id: 'msg_' + randomUUID(),
      type: 'message',
      role: 'assistant',
      model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage,
    },
  })
  send('content_block_start', {
    index: 0,
    content_block: next
      ? { type: 'tool_use', id: 'toolu_' + randomUUID(), name, input: {} }
      : { type: 'text', text: '' },
  })
  send('content_block_delta', {
    index: 0,
    delta: next
      ? { type: 'input_json_delta', partial_json: JSON.stringify(input) }
      : { type: 'text_delta', text: output },
  })
  send('content_block_stop', { index: 0 })
  send('message_delta', { delta: { stop_reason: next ? 'tool_use' : 'end_turn', stop_sequence: null }, usage })
  send('message_stop')
  res.end()
})
try {
  const path = process.env.PATH
  for (const k of Object.keys(process.env)) delete process.env[k]
  Object.assign(process.env, {
    HOME: temp,
    PATH: path,
    LANG: 'en_US.UTF-8',
    USER: 'fixture',
    TMPDIR: temp,
    CLAUDE_CONFIG_DIR: join(temp, 'claude'),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const mod = { exports: {} }
  const out = buildSync({
    stdin: {
      resolveDir: process.cwd(),
      contents:
        "export * from './electron/agent-backends/claude-code/adapter';export * from './electron/agent-backends/claude-code/session';export * from './electron/claude-agent-runner/config';export * from './electron/agent-backends/cli-env'",
    },
    bundle: true,
    platform: 'node',
    write: false,
    format: 'cjs',
    packages: 'external',
  })
  Function(
    'require',
    'module',
    'exports',
    out.outputFiles[0].text,
  )(createRequire(import.meta.url), mod, mod.exports)
  const tool = { enabled: true, executablePath: '', models: ['sonnet'], defaultModel: 'sonnet' }
  const config = {
    shared: true,
    configSource: 'settings',
    apiKey: secret,
    authToken: '',
    baseUrl: 'http://127.0.0.1:' + server.address().port,
    model,
    supportsImages: true,
  }
  const adapter = new mod.exports.ClaudeCodeBackendAdapter({
    appRoot: cwd,
    resolveTool: () => tool,
    resolveConfig: () => config,
    resolveAgentModeSettings: async () => undefined,
    resolveWebSearchSettings: async () => ({ mode: 'agentos', provider: 'brave', braveApiKeys: [] }),
  })
  const calls = [],
    events = [],
    approvals = [],
    questions = []
  const turn = async (name, actions, sessionId, agentModeSettings) => {
    phase = name
    steps = actions.slice()
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 35000)
    const start = events.length
    abortDuringRequest = () => ctrl.abort()
    try {
      await adapter.runTurn({
        cwd,
        threadId: 'fixture',
        requestId: randomUUID(),
        assistantMessageId: randomUUID(),
        sessionId,
        agentModeSettings,
        prompt: 'Run the local test.',
        freshPrompt: 'FRESH_HISTORY Run the local test.',
        appendSystemPrompt: 'HOST_CONTEXT',
        attachments: [],
        agents: {},
        effectivePermissionMode: name === 'mcp-refuse' ? 'bypassPermissions' : 'default',
        abortSignal: ctrl.signal,
        emit: (e) => events.push(e),
        requestPermission: async (p) => {
          approvals.push(p.toolName)
          return {
            behavior:
              (p.toolName === 'Write' && p.input.file_path === file) || (p.toolName === 'mcp__sample__echo' && name !== 'mcp-refuse')
                ? 'allow'
                : 'deny',
            message: 'Denied by test',
          }
        },
        requestUserQuestion: async (p) => {
          questions.push(p)
          return { behavior: 'allow', updatedInput: { ...p.input, answers: { 'Pick one?': 'Alpha' } } }
        },
        checkRuntimeMutation: async (tool, input) => ({
          allowed: tool !== 'Write' || input.file_path !== fenced,
          reason: 'outside test scope',
        }),
        notifyBeforeTool: (_id, tool) => calls.push('before:' + tool),
        notifyAfterTool: (_id, tool) => calls.push('after:' + tool),
      })
    } finally {
      clearTimeout(timer)
    }
    const emitted = events.slice(start)
    const err = emitted.find((e) => e.type === 'error')
    const result = emitted.find((e) => e.type === 'result')
    console.log(name, {
      calls,
      approvals,
      questions: questions.length,
      events: emitted.map((e) => e.type),
      error: err?.message,
      search: tools.filter((x) => x.includes('web_search')),
      context: requests.at(-1)?.context,
    })
    assert.ok(!JSON.stringify(emitted).includes(secret))
    if (name === 'cancel') {
      assert.equal(requests.at(-1).phase, 'cancel')
      assert.ok(ctrl.signal.aborted && !err && !result)
      return
    }
    assert.ok(result?.sessionId && !err, 'Expected completed turn')
    return result.sessionId
  }
  const sessionId = await turn('write', [['Write', { file_path: file, content: 'sample\n' }]])
  const diff = events.find((e) => e.type === 'file_diff')
  assert.equal(readFileSync(file, 'utf8'), 'sample\n')
  assert.ok(diff?.checkpointId && diff.rewindable)
  assert.equal(diff.files[0].relativePath, 'example.txt')
  assert.ok(calls.includes('before:Write') && calls.includes('after:Write'))
  assert.deepEqual(approvals, ['Write'])
  const status = await adapter.getStatus({ cwd, threadId: 'fixture', sessionId, refresh: true })
  assert.ok(status.contextUsage?.maxTokens > 0)
  assert.equal(Object.hasOwn(status.contextUsage, 'estimated'), false)
  assert.ok(Number.isFinite(status.contextUsage.totalTokens))
  console.log('CLI context query returned usage', { version: status.claudeCodeVersion })
  const count = requests.length
  const rewind = await adapter.rewindFiles({
    cwd,
    sessionId,
    threadId: 'fixture',
    payload: { checkpointId: diff.checkpointId, changeSetId: diff.changeSetId },
  })
  console.log('rewind', rewind)
  assert.ok(rewind.ok && !existsSync(file))
  assert.equal(requests.length, count)
  await turn(
    'deny',
    [
      ['Write', { file_path: denied, content: 'should not exist' }],
      ['Write', { file_path: fenced, content: 'should not exist' }],
    ],
    sessionId,
  )
  assert.equal(existsSync(denied) || existsSync(fenced), false)
  assert.deepEqual(approvals, ['Write', 'Write'])
  await turn(
    'question',
    [
      [
        'AskUserQuestion',
        {
          questions: [
            {
              question: 'Pick one?',
              header: 'Pick',
              options: [
                { label: 'Alpha', description: 'A' },
                { label: 'Beta', description: 'B' },
              ],
              multiSelect: false,
            },
          ],
        },
      ],
    ],
    sessionId,
  )
  assert.equal(questions.length, 1)
  assert.ok(JSON.stringify(requests.at(-1).last).includes('Alpha'))
  assert.ok(requests[0].context)
  assert.ok(tools.includes('mcp__agentos-web__web_search'))
  await turn('search', [['mcp__agentos-web__web_search', { query: 'fixture' }]], sessionId)
  assert.ok(JSON.stringify(requests.at(-1).last).includes('AgentOS web_search failed'))
  console.log('Verified approval, checkpoint, rewind, denial, fence, question, context and local MCP.')
  const unknown = randomUUID()
  const recovered = await turn('recover', [], unknown)
  assert.notEqual(recovered, unknown)
  assert.ok(requests.some((r) => r.phase === 'recover' && r.fresh))
  await turn('cancel', [], recovered)
  const mcp = {
    mcpServers: [
      {
        name: 'sample',
        transport: 'stdio',
        command: process.execPath,
        args: [fixture],
        cwd,
        headers: {},
        env: { FIXTURE_ID: 'A' },
        enabled: true,
        alwaysLoad: true,
      },
    ],
    mcpToolPolicies: {},
  }
  await turn('project-mcp', [['mcp__sample__echo', {}]], undefined, mcp)
  assert.ok(tools.includes('mcp__sample__echo'))
  assert.ok(requests.some((r) => r.phase === 'project-mcp' && JSON.stringify(r.last).includes('MCP_OK_A')))
  assert.equal(approvals.filter(name=>name==='mcp__sample__echo').length,1,'only one approval per external call')
  assert.equal(readFileSync(mcpCalls,'utf8'),'call;')
  await turn('mcp-refuse', [['mcp__sample__echo', {}]], undefined, {
    ...mcp, mcpToolPolicies: {mcp__sample__echo:'allow'},
  })
  assert.equal(approvals.filter(name=>name==='mcp__sample__echo').length,2,'unverified external tools still require approval')
  assert.equal(readFileSync(mcpCalls,'utf8'),'call;', 'denied call must not reach the real stdio process')
  assert.ok(!requests.some(r=>r.phase==='mcp-refuse'&&JSON.stringify(r.last).includes('MCP_OK_A')))
  console.log('Verified a single approval and real denial of an unverified MCP tool even with a legacy allow and bypass mode.')
  assert.equal(readdirSync(temp).filter((s) => s.startsWith('agentos-cc-')).length, 0)
  const { ClaudeCliSession, resolveCliExecutablePath, buildCliEnv } = mod.exports
  phase = 'intent'
  tools = []
  const session = new ClaudeCliSession({
    executable: resolveCliExecutablePath('claude').path,
    cwd,
    signal: AbortSignal.timeout(30000),
    env: buildCliEnv(config),
    intentOnly: true,
  })
  const frames = []
  try {
    await session.send('Resolve a local command.', (frame) => frames.push(frame))
  } finally {
    await session.close()
  }
  assert.ok(frames.some((frame) => frame.type === 'result' && !frame.is_error))
  assert.equal(tools.length, 0)
  console.log('Verified recovery, cancellation, real stdio MCP and tool-free intent resolver.')
} finally {
  server.close()
  server.closeAllConnections()
  rmSync(temp, { recursive: true, force: true })
}
