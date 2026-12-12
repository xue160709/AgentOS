import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const root = path.resolve(import.meta.dirname, '..')

function createTsLoader(overrides = {}) {
  const cache = new Map()
  const load = (absPath) => {
    if (cache.has(absPath)) return cache.get(absPath).exports
    const source = fs.readFileSync(absPath, 'utf8')
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
      fileName: absPath,
    })
    const mod = { exports: {} }
    cache.set(absPath, mod)
    const dir = path.dirname(absPath)
    const localRequire = (specifier) => {
      if (overrides[specifier]) return overrides[specifier]
      if (specifier.startsWith('.')) {
        const candidate = path.resolve(dir, `${specifier}.ts`)
        if (fs.existsSync(candidate)) return load(candidate)
      }
      return require(specifier)
    }
    Function('exports', 'module', 'require', outputText)(mod.exports, mod, localRequire)
    return mod.exports
  }
  return load
}

const loadTs = createTsLoader({
  './safe-console': { safeConsoleError() {}, safeConsoleInfo() {}, safeConsoleWarn() {} },
  '../safe-console': { safeConsoleError() {}, safeConsoleInfo() {}, safeConsoleWarn() {} },
})

const { CodexBackendAdapter } = loadTs(path.resolve(root, 'electron/agent-backends/codex/adapter.ts'))
const { AntigravityBackendAdapter } = loadTs(path.resolve(root, 'electron/agent-backends/antigravity/adapter.ts'))
const { DeepSeekHarnessBackendAdapter } = loadTs(path.resolve(root, 'electron/agent-backends/deepseek-harness/adapter.ts'))
const {
  StdioJsonRpcClient,
  disposeAllStdioJsonRpcClients,
  getActiveStdioJsonRpcClientCount,
} = loadTs(path.resolve(root, 'electron/agent-backends/stdio-jsonrpc.ts'))

function writeExecutableScript(dir, name, body) {
  const filePath = path.join(dir, name)
  fs.writeFileSync(filePath, `#!/usr/bin/env node\n${body}\n`, { mode: 0o755 })
  return filePath
}

function makeTurnContext(overrides = {}) {
  const events = []
  const approvals = []
  const abortController = new AbortController()
  return {
    events,
    approvals,
    abortController,
    context: {
      requestId: 'req-1',
      assistantMessageId: 'assistant-req-1',
      threadId: 'thread-1',
      cwd: process.cwd(),
      permissionMode: 'default',
      effectivePermissionMode: 'default',
      prompt: 'hello cli',
      appendSystemPrompt: 'SYSTEM_CTX',
      payload: { text: 'hello cli' },
      attachments: [],
      agents: {},
      uiLocale: 'zh',
      abortSignal: abortController.signal,
      emit: (e) => events.push(e),
      requestPermission: async (req) => {
        approvals.push(req)
        return overrides.permissionDecision ?? { behavior: 'allow' }
      },
      requestUserQuestion: async () => ({ behavior: 'allow' }),
      checkRuntimeMutation: async () => overrides.mutationCheck ?? { allowed: true },
      notifyBeforeTool() {},
      notifyAfterTool() {},
      ...overrides,
    },
  }
}

test('AC-BACKEND-008 & AC-BACKEND-010: CodexBackendAdapter streams deltas, thinking, tools, diff, and bidirectional approval', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-codex-'))
  try {
    const script = writeExecutableScript(
      tmpDir,
      'mock-codex',
      `
      const readline = require('node:readline');
      const rl = readline.createInterface({ input: process.stdin });
      const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
      let pendingApproval = null;
      rl.on('line', (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        if (msg.id && !msg.method && pendingApproval) {
          const decision = msg.result && msg.result.decision;
          send({ jsonrpc: '2.0', method: 'item/completed', params: { item: { id: 'cmd-1', type: 'commandExecution', status: decision === 'accept' ? 'completed' : 'declined' } } });
          send({ jsonrpc: '2.0', method: 'turn/diff/updated', params: { diff: 'diff --git a/a.txt b/a.txt\\n--- a/a.txt\\n+++ b/a.txt\\n@@ -1 +1 @@\\n-old\\n+new\\n' } });
          send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { delta: 'Hello from Codex! decision=' + decision } });
          send({ jsonrpc: '2.0', method: 'turn/completed', params: { turn: { id: 'turn-1', status: 'completed' } } });
          pendingApproval = null;
          return;
        }
        if (msg.method === 'initialize') {
          send({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'codex-mock/1.0' } });
        } else if (msg.method === 'thread/start') {
          send({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'codex-thread-99' } } });
        } else if (msg.method === 'turn/start') {
          send({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: 'turn-1' } } });
          send({ jsonrpc: '2.0', method: 'item/reasoning/summaryTextDelta', params: { delta: 'thinking...' } });
          send({ jsonrpc: '2.0', method: 'item/started', params: { item: { id: 'cmd-1', type: 'commandExecution', command: 'echo hi' } } });
          pendingApproval = true;
          send({ jsonrpc: '2.0', id: 9001, method: 'item/commandExecution/requestApproval', params: { itemId: 'cmd-1', command: 'echo hi', reason: 'Run shell command' } });
        }
      });
      `,
    )

    const adapter = new CodexBackendAdapter(() => ({
      enabled: true,
      executablePath: script,
      defaultModel: 'gpt-5.4',
      models: ['gpt-5.4'],
    }))

    const { context, events, approvals } = makeTurnContext()
    await adapter.runTurn(context)

    assert.equal(approvals.length, 1)
    assert.ok(events.some((e) => e.type === 'session_start' && e.sessionId === 'codex-thread-99' && e.backendId === 'codex'))
    assert.ok(events.some((e) => e.type === 'thinking_delta' && e.text === 'thinking...'))
    assert.ok(events.some((e) => e.type === 'tool_start' && e.toolUseId === 'cmd-1'))
    assert.ok(events.some((e) => e.type === 'tool_done' && e.toolUseId === 'cmd-1' && e.status === 'done'))
    assert.ok(events.some((e) => e.type === 'file_diff' && e.rewindable === false))
    assert.ok(events.some((e) => e.type === 'result' && e.result.includes('decision=accept')))
    assert.equal(getActiveStdioJsonRpcClientCount(), 0)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('AC-BACKEND-008 & AC-BACKEND-010: AntigravityBackendAdapter handles ACP session/update and session/request_permission', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-agy-'))
  try {
    const script = writeExecutableScript(
      tmpDir,
      'mock-agy',
      `
      const readline = require('node:readline');
      const rl = readline.createInterface({ input: process.stdin });
      const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
      let promptReqId = null;
      rl.on('line', (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        if (msg.id && !msg.method && promptReqId !== null) {
          const outcome = msg.result && msg.result.outcome && msg.result.outcome.optionId;
          send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Agy reply opt=' + outcome } } } });
          send({ jsonrpc: '2.0', id: promptReqId, result: { stopReason: 'end_turn' } });
          promptReqId = null;
          return;
        }
        if (msg.method === 'initialize') {
          send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        } else if (msg.method === 'session/new') {
          send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'agy-sess-1' } });
        } else if (msg.method === 'session/prompt') {
          promptReqId = msg.id;
          send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'agy-thought' } } } });
          send({ jsonrpc: '2.0', id: 777, method: 'session/request_permission', params: { toolCall: { toolCallId: 'tc-1', kind: 'bash', title: 'Run test' }, options: [{ optionId: 'allow_once', kind: 'allow_once' }, { optionId: 'reject_once', kind: 'reject_once' }] } });
        }
      });
      `,
    )

    const adapter = new AntigravityBackendAdapter(() => ({
      enabled: true,
      executablePath: script,
      defaultModel: 'gemini-3-pro',
      models: ['gemini-3-pro'],
    }))

    const { context, events, approvals } = makeTurnContext({ permissionDecision: { behavior: 'deny', message: 'no' } })
    await adapter.runTurn(context)

    assert.equal(approvals.length, 1)
    assert.ok(events.some((e) => e.type === 'session_start' && e.sessionId === 'agy-sess-1' && e.backendId === 'antigravity'))
    assert.ok(events.some((e) => e.type === 'thinking_delta' && e.text === 'agy-thought'))
    assert.ok(events.some((e) => e.type === 'result' && e.result.includes('opt=reject_once')))
    assert.equal(getActiveStdioJsonRpcClientCount(), 0)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('AC-BACKEND-008 & AC-BACKEND-010: DeepSeekHarnessBackendAdapter handles approvalRequests and image blocks', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-dsh-'))
  try {
    const script = writeExecutableScript(
      tmpDir,
      'mock-dsh',
      `
      const readline = require('node:readline');
      const rl = readline.createInterface({ input: process.stdin });
      const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
      let promptReqId = null;
      let sawImage = false;
      rl.on('line', (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        if (msg.id && !msg.method && promptReqId !== null) {
          const decision = msg.result && msg.result.decision;
          send({ jsonrpc: '2.0', method: 'session/delta', params: { delta: 'DSH ok decision=' + decision + ' img=' + sawImage } });
          send({ jsonrpc: '2.0', id: promptReqId, result: { ok: true } });
          promptReqId = null;
          return;
        }
        if (msg.method === 'initialize') {
          send({ jsonrpc: '2.0', id: msg.id, result: { ok: true } });
        } else if (msg.method === 'session/open') {
          send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'dsh-sess-1' } });
        } else if (msg.method === 'session/prompt') {
          promptReqId = msg.id;
          sawImage = Array.isArray(msg.params.content) && msg.params.content.some((b) => b.type === 'image');
          send({ jsonrpc: '2.0', id: 555, method: 'approval/request', params: { toolUseId: 'dsh-t1', toolName: 'bash', description: 'run ls' } });
        }
      });
      `,
    )

    const adapter = new DeepSeekHarnessBackendAdapter(() => ({
      enabled: true,
      executablePath: script,
      defaultModel: 'deepseek-reasoner',
      models: ['deepseek-reasoner'],
      profile: 'sdk',
    }))

    const { context, events, approvals } = makeTurnContext({
      attachments: [{ id: 'i1', kind: 'image', name: 'pic.png', path: '/tmp/pic.png', mimeType: 'image/png', size: 12, base64: 'AAAA' }],
    })
    await adapter.runTurn(context)

    assert.equal(approvals.length, 1)
    assert.ok(events.some((e) => e.type === 'session_start' && e.sessionId === 'dsh-sess-1' && e.backendId === 'deepseek-harness'))
    assert.ok(events.some((e) => e.type === 'result' && e.result.includes('decision=allowed-once') && e.result.includes('img=true')))
    assert.equal(getActiveStdioJsonRpcClientCount(), 0)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('AC-BACKEND-018: StdioJsonRpcClient cleans up child processes on crash and app quit', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-crash-'))
  try {
    const sleeper = writeExecutableScript(tmpDir, 'sleeper', `setInterval(() => {}, 10000);`)
    const client = new StdioJsonRpcClient({
      command: sleeper,
      args: [],
      killGraceMs: 300,
    })
    assert.equal(getActiveStdioJsonRpcClientCount(), 1)
    await disposeAllStdioJsonRpcClients()
    assert.equal(getActiveStdioJsonRpcClientCount(), 0)
    assert.equal(client.isClosed, true)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
