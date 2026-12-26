import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const testDir = dirname(fileURLToPath(import.meta.url))

function loadRouterModule() {
  const modulePath = resolve(testDir, './claude-agent-runner/cli-message-router.ts')
  const source = readFileSync(modulePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: modulePath,
  })
  const module = { exports: {} }
  const localRequire = (specifier) => {
    if (specifier === '../agent-backends/timeline') {
      const timeline = { exports: {} }
      const source = readFileSync(resolve(testDir, 'agent-backends/timeline.ts'), 'utf8')
      Function('exports', ts.transpileModule(source, { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
      } }).outputText)(timeline.exports)
      return timeline.exports
    }
    if (specifier === './file-diff') return { fileDiffFromPostToolUse: () => undefined }
    return require(specifier)
  }
  Function('exports', 'module', 'require', outputText)(module.exports, module, localRequire)
  return module.exports
}

function createActiveRequest(overrides = {}) {
  return {
    requestId: 'request-1',
    assistantMessageId: 'assistant-request-1',
    threadId: 'thread-1',
    cwd: '/workspace',
    didEmitText: false,
    didEmitThinking: false,
    seenToolUseIds: new Set(),
    seenTaskInputToolUseIds: new Set(),
    toolNamesByUseId: new Map(),
    diffedToolUseIds: new Set(),
    streamBlocks: new Map(),
    ...overrides,
  }
}

test('Claude CLI router surfaces local slash command output as assistant text', () => {
  const { ClaudeCliMessageRouter } = loadRouterModule()
  const events = []
  const router = new ClaudeCliMessageRouter(
    (event) => events.push(event),
    () => ({ model: 'Claude Agent' }),
  )
  const activeRequest = createActiveRequest()

  router.handleCliMessage(
    {
      type: 'system',
      subtype: 'local_command_output',
      content: 'Available commands:\n/help',
      uuid: 'message-1',
      session_id: 'session-1',
    },
    activeRequest,
  )

  assert.equal(activeRequest.didEmitText, true)
  assert.deepEqual(events[0], {
    type: 'assistant_delta',
    requestId: 'request-1',
    messageId: 'assistant-request-1',
    text: 'Available commands:\n/help',
  })
  assert.equal(events[1].type, 'agent_activity')
  assert.equal(events[1].title, '本地命令输出')
})

test('Claude CLI router surfaces context compaction as a transcript boundary event', () => {
  const { ClaudeCliMessageRouter } = loadRouterModule()
  const events = []
  const router = new ClaudeCliMessageRouter(
    (event) => events.push(event),
    () => ({ model: 'Claude Agent' }),
  )
  const activeRequest = createActiveRequest()

  router.handleCliMessage(
    {
      type: 'system',
      subtype: 'status',
      status: 'compacting',
      uuid: 'status-1',
      session_id: 'session-1',
    },
    activeRequest,
  )
  router.handleCliMessage(
    {
      type: 'system',
      subtype: 'compact_boundary',
      compact_metadata: {
        trigger: 'manual',
        pre_tokens: 128000,
        post_tokens: 21000,
        duration_ms: 1400,
        preserved_messages: {
          anchor_uuid: 'anchor-1',
          uuids: ['message-1', 'message-2'],
        },
      },
      uuid: 'boundary-1',
      session_id: 'session-1',
    },
    activeRequest,
  )

  assert.deepEqual(events[0], {
    type: 'context_compaction',
    requestId: 'request-1',
    compactionId: 'context-compact-request-1',
    status: 'running',
    error: undefined,
  })
  assert.deepEqual(events[1], {
    type: 'context_compaction',
    requestId: 'request-1',
    compactionId: 'context-compact-request-1',
    status: 'done',
    trigger: 'manual',
    preTokens: 128000,
    postTokens: 21000,
    durationMs: 1400,
    preservedMessageCount: 2,
  })
})

test('Claude reconciles thinking snapshots per block and never publishes incomplete JSON input', () => {
  const { ClaudeCliMessageRouter } = loadRouterModule()
  const events = []
  const router = new ClaudeCliMessageRouter(event => events.push(event), () => ({}))
  const request = createActiveRequest()
  const stream = event => router.handleCliMessage({ type: 'stream_event', event }, request)
  stream({ type: 'message_start', message: { id: 'm1' } })
  for (const index of [0,1]) {
    stream({ type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '' } })
    if (index === 1) stream({ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: 'par' } })
    stream({ type: 'content_block_stop', index })
  }
  stream({ type: 'content_block_start', index: 2, content_block: { type: 'tool_use', name: 'Bash', id: 'call' } })
  stream({ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"password":"dont-show' } })
  const message = { type:'assistant', message: { id: 'm1', content: [
    {type:'thinking', thinking:'late snapshot'}, {type:'thinking', thinking:'partial'},
  ] } }
  router.handleCliMessage(message, request)
  router.handleCliMessage(message, request)
  assert.doesNotMatch(JSON.stringify(events), /dont-show/)
  const starts = events.filter(e => e.type === 'thinking_start')
  assert.equal(starts.length, 2)
  assert.deepEqual(starts.map(start => events.filter(e => e.thinkingId === start.thinkingId)
    .reduce((text,e)=>e.content ?? text + (e.text ?? ''), '')), ['late snapshot', 'partial'])
})

test('Claude mixed snapshots keep block order and skip previously streamed text', () => {
  const { ClaudeCliMessageRouter } = loadRouterModule()
  for (const streamed of [false, true]) {
    const events = []
    const router = new ClaudeCliMessageRouter(event => events.push(event), () => ({}))
    const request = createActiveRequest()
    const stream = event => router.handleCliMessage({type:'stream_event',event},request)
    if (streamed) {
      stream({type:'message_start',message:{id:'mixed'}})
      stream({type:'content_block_start',index:0,content_block:{type:'text',text:'first'}})
    }
    const snapshot = { type:'assistant', message:{id:'mixed',content:[
      {type:'text',text:'first'}, {type:'thinking',thinking:'summary'},
      {type:'text',text:'second'}, {type:'tool_use',id:'read',name:'Read',input:{}},
      {type:'text',text:'last'},
    ]}}
    router.handleCliMessage(snapshot, request)
    router.handleCliMessage(snapshot, request)
    assert.deepEqual(events.filter(e=>['assistant_delta','thinking_delta','tool_start'].includes(e.type))
      .map(e=>e.text ?? e.name), ['first','summary','second','Read','last'])
  }
})
