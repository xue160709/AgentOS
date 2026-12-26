// Offline client integration fixture: genuine CLI runtimes, deterministic local responses.
// No user profile, API keys, stored trust or external inference. Only fixed,
// synthetic CLI commands may be emitted by the loopback fixture.
import { fixture } from '../native/memory/tests/fixture.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import http from 'node:http'
import path from 'node:path'
import readline from 'node:readline'

const f = fixture(undefined, process.argv[2] && path.resolve(process.argv[2]))
const service = http.createServer()
const requests = []
let instruction
const callCommand = (client) => {
  if (instruction?.client !== client || instruction.sent) return undefined
  instruction.sent = true
  return instruction.command
}
const mock = {
  codex: '已完成合成导出测试，修改 alpha.ts。下一步校验 CSV。',
  claude: '已完成 CSV 校验，增加 beta.ts 用例。测试通过。',
}
function reply(res, events) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  for (const event of events) res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
  res.end()
}
service.on('request', async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const body = Buffer.concat(chunks).toString()
  if (req.url.includes('/responses')) {
    requests.push({ name: 'codex', body })
    const part = { type: 'output_text', text: mock.codex, annotations: [] }
    const item = { id: 'msg_local', type: 'message', role: 'assistant', status: 'completed', content: [part] }
    const response = {
      id: 'resp_local',
      object: 'response',
      model: 'gpt-5.4',
      created_at: Math.floor(Date.now() / 1000),
      output: [],
    }
    const cmd = callCommand('codex')
    if (cmd) {
      const tools = JSON.parse(body).tools.map((t) => t.name)
      const name = tools.includes('exec_command') ? 'exec_command' : 'shell_command'
      const args = name === 'exec_command' ? { cmd, login: false } : { command: cmd, login: false }
      const tool = {
        id: 'fc_fixed',
        type: 'function_call',
        call_id: 'call_fixed',
        name,
        arguments: JSON.stringify(args),
        status: 'completed',
      }
      reply(res, [
        { type: 'response.created', response: { ...response, status: 'in_progress' } },
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: { ...tool, status: 'in_progress', arguments: '' },
        },
        { type: 'response.function_call_arguments.delta', item_id: tool.id, output_index: 0, delta: tool.arguments },
        { type: 'response.output_item.done', output_index: 0, item: tool },
        {
          type: 'response.completed',
          response: {
            ...response,
            output: [tool],
            status: 'completed',
            usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
          },
        },
      ])
      return
    }
    reply(res, [
      { type: 'response.created', response: { ...response, status: 'in_progress' } },
      { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
      { type: 'response.output_text.delta', output_index: 0, item_id: item.id, content_index: 0, delta: mock.codex },
      { type: 'response.output_item.done', output_index: 0, item },
      {
        type: 'response.completed',
        response: {
          ...response,
          output: [item],
          status: 'completed',
          usage: { input_tokens: 20, output_tokens: 10, total_tokens: 30 },
        },
      },
    ])
  } else if (req.url.includes('count_tokens')) {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"input_tokens":10}')
  } else if (req.url.includes('/messages')) {
    requests.push({ name: 'claude', body })
    const message = {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-sonnet-4-5',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 0 },
    }
    const command = callCommand('claude')
    if (command) {
      reply(res, [
        { type: 'message_start', message },
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'toolu_read', name: 'Bash', input: {} },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command }) },
        },
        { type: 'content_block_stop', index: 0 },
        {
          type: 'message_delta',
          delta: { stop_reason: 'tool_use', stop_sequence: null },
          usage: { output_tokens: 15 },
        },
        { type: 'message_stop' },
      ])
      return
    }
    reply(res, [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: mock.claude } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 15 } },
      { type: 'message_stop' },
    ])
  } else {
    res.writeHead(404)
    res.end()
  }
})
try {
  await f.enable('A')
  const command = (await f.connect('codex')).command
  await f.connect('claude')
  await f.connect('agy')
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  const url = 'http://127.0.0.1:' + service.address().port
  const env = {
    ...f.env,
    LANG: 'en_US.UTF-8',
    CODEX_HOME: f.home + '/.codex',
    CLAUDE_CONFIG_DIR: f.home + '/.claude',
    ANTHROPIC_API_KEY: 'test-only-placeholder',
    ANTHROPIC_BASE_URL: url,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    DISABLE_AUTOUPDATER: '1',
    NO_PROXY: 'localhost,127.0.0.1',
    HTTP_PROXY: 'http://127.0.0.1:1',
    HTTPS_PROXY: 'http://127.0.0.1:1',
    ALL_PROXY: 'http://127.0.0.1:1',
  }
  f.put(
    '.codex/config.toml',
    [
      'model_provider = "memory_fixture"',
      'model = "gpt-5.4"',
      '[analytics]',
      'enabled = false',
      '[model_providers.memory_fixture]',
      'name = "Isolated local test"',
      'base_url = "' + url + '/v1"',
      'wire_api = "responses"',
      'requires_openai_auth = false',
      'supports_websockets = false',
      'request_max_retries = 0',
      'stream_max_retries = 0',
    ].join('\n'),
  )
  const run = (name, args) => spawn(name, args, { cwd: f.project, env, timeout: 22000, stdio: 'pipe' })
  const server = run('codex', ['app-server'])
  const send = (id, method, params) => server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  server.stderr.resume()
  const messages = readline.createInterface({ input: server.stdout })
  send(1, 'initialize', {
    clientInfo: { name: 'memory_fixture', title: 'Memory fixture', version: '1.0.0' },
    capabilities: { experimentalApi: true },
  })
  let checked = false
  try {
    for await (const line of messages) {
      const message = JSON.parse(line)
      if (message.id === 1) send(2, 'hooks/list', { cwds: [f.project] })
      if (message.id === 2) {
        const { hooks, errors } = message.result.data[0]
        assert.deepEqual(errors, [])
        assert.deepEqual(hooks.map((x) => x.eventName).sort(), ['sessionStart', 'stop', 'userPromptSubmit'])
        for (const h of hooks) {
          assert.equal(h.sourcePath, path.join(f.home, '.codex', 'hooks.json'))
          assert.equal(h.source, 'user')
          assert.equal(h.handlerType, 'command')
          assert.equal(h.command, command)
          assert.equal(h.enabled, true)
        }
        console.log('Codex registry: 3 isolated commands, trust status ' + hooks[0].trustStatus)
        send(3, 'skills/list', { cwds: [f.project] })
      }
      if (message.id === 3) {
        const skill = message.result.data[0].skills.find((s) => s.name === 'agentos-memory')
        assert.ok(skill?.enabled && skill.path.startsWith(f.home), 'Skill discovered in isolated HOME')
        checked = true
        break
      }
    }
  } finally {
    server.stdin.end()
    server.kill()
  }
  assert.ok(checked)
  async function turn(name, args) {
    const proc = run(name, args)
    const out = []
    const err = []
    proc.stdout.on('data', (b) => out.push(b))
    proc.stderr.on('data', (b) => err.push(b))
    proc.stdin.end()
    const [status, signal] = await once(proc, 'close')
    if (status !== 0 || !Buffer.concat(out).toString().includes(mock[name]))
      throw Error(
        name +
          ' ' +
          status +
          ' ' +
          signal +
          ' ' +
          Buffer.concat(err).toString().slice(-800) +
          ' ' +
          Buffer.concat(out).toString().slice(-300),
      )
    const s = await f.snap()
    console.log(
      name +
        ': ' +
        s.cards
          .filter((c) => c.source === 'work')
          .map((c) => c.author + ' ' + c.title)
          .join(' | '),
      JSON.stringify(Object.keys(s.observed)),
    )
  }
  // The fixture vetted all three hooks above. No trust is persisted. Tool sandbox stays read-only.
  const codexArgs = [
    'exec',
    '--skip-git-repo-check',
    '--ephemeral',
    '--sandbox',
    'read-only',
    '--dangerously-bypass-hook-trust',
  ]
  await turn('codex', [...codexArgs, '完成合成导出测试'])
  assert.ok((await f.snap()).cards.some((c) => c.author === 'codex' && c.body.includes('alpha.ts')))
  await turn('claude', [
    '-p',
    '继续',
    '--no-session-persistence',
    '--setting-sources',
    'user',
    '--tools',
    '',
    '--model',
    'claude-sonnet-4-5',
  ])
  assert.ok(
    requests.some((r) => r.name === 'claude' && r.body.includes('alpha.ts')),
    'Claude must receive the Codex handoff',
  )
  assert.ok((await f.snap()).cards.some((c) => c.author === 'claude' && c.body.includes('beta.ts')))
  await turn('codex', [...codexArgs, '继续'])
  assert.ok(
    requests.some((r) => r.name === 'codex' && r.body.includes('beta.ts')),
    'Codex must receive the Claude handoff',
  )
  assert.ok(
    requests.some((r) => r.name === 'codex' && r.body.includes('agentos-memory')),
    'Codex sees Skill or startup hint',
  )
  assert.equal(f.cli(['overview', '--scope', 'project']).total, 0)
  console.log('PASS: Codex → Claude Code → Codex real hook lifecycle, simulated local model, no permanent write')
  const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"
  const example = {
    scope: 'project',
    request_id: 'fixture-write',
    title: 'fixture 8437',
    body: 'synthetic durable note 8437',
    kind: 'decision',
  }
  const writeCommand =
    'printf %s ' +
    quote(JSON.stringify(example)) +
    ' | AGENTOS_MEMORY_HOME=' +
    quote(f.paths.bank) +
    ' AGENTOS_MEMORY_CLIENT=codex ' +
    quote(f.paths.cli) +
    ' memory write'
  instruction = { client: 'codex', command: writeCommand }
  await turn('codex', [
    ...codexArgs.map((x) => (x === 'read-only' ? 'workspace-write' : x)),
    '--add-dir',
    f.paths.bank,
    '$agentos-memory 请记住合成项目决定 fixture 8437',
  ])
  const saved = (await f.snap()).cards.find((c) => c.body === example.body)
  if (!saved) {
    const last = JSON.parse(requests.filter((r) => r.name === 'codex').at(-1).body)
    console.log(
      'Synthetic command result',
      JSON.stringify(last.input.filter((x) => x.type === 'function_call_output')).slice(-550),
    )
  }
  assert.equal(saved?.author, 'codex', 'Runtime tool wrote the approved synthetic project entry')
  const readCommand = quote(f.paths.cli) + ' memory read ' + saved.id + ' --scope project'
  instruction = { client: 'claude', command: readCommand }
  const start = requests.length
  await turn('claude', [
    '-p',
    '/agentos-memory 读取项目决定 fixture 8437',
    '--no-session-persistence',
    '--setting-sources',
    'user',
    '--tools',
    'Bash',
    '--allowedTools',
    'Bash(' + readCommand + ')',
    '--permission-mode',
    'dontAsk',
    '--model',
    'claude-sonnet-4-5',
  ])
  const reads = requests.slice(start).filter((r) => r.name === 'claude')
  if (!reads.some((r) => r.body.includes(example.body)))
    console.log('Synthetic read result', JSON.stringify(JSON.parse(reads.at(-1).body).messages.at(-1)).slice(-500))
  assert.ok(
    reads.some((r) => r.body.includes(example.body)),
    'Claude received the saved durable body via CLI',
  )
  assert.ok(
    reads.some((r) => r.body.includes('memory overview')),
    'Claude loaded installed Skill',
  )
  assert.equal(f.cli(['overview']).total, 0)
  console.log('PASS: installed Skill, Codex CLI tool write → Claude Code tool read with local scripted responses')
} finally {
  service.closeAllConnections()
  service.close()
  f.dispose()
}
