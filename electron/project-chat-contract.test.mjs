import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const testDir = dirname(fileURLToPath(import.meta.url))

function loadTypeScriptModule(relativePath, localRequire = require) {
  const modulePath = resolve(testDir, relativePath)
  const source = readFileSync(modulePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: modulePath,
  })
  const module = { exports: {} }
  Function('exports', 'module', 'require', outputText)(module.exports, module, localRequire)
  return module.exports
}

function loadRunnerModule() {
  class ImmediateCoalescer {
    constructor(publish) { this.publish = publish }
    emit(event) { this.publish(event) }
    flushRequest() {}
  }
  class Router { constructor() {} }
  const cache = new Map()
  const loadTs = (absPath) => {
    if (cache.has(absPath)) return cache.get(absPath).exports
    const source = readFileSync(absPath, 'utf8')
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      fileName: absPath,
    })
    const mod = { exports: {} }
    cache.set(absPath, mod)
    const dir = resolve(absPath, '..')
    const localRequire = (specifier) => {
      if (specifier === '@anthropic-ai/claude-agent-sdk') return { query: () => undefined }
      if (specifier.endsWith('/event-coalescer') || specifier === './claude-agent-runner/event-coalescer') return { ClaudeChatEventCoalescer: ImmediateCoalescer }
      if (specifier.endsWith('/sdk-message-router') || specifier === './claude-agent-runner/sdk-message-router') return { ClaudeSdkMessageRouter: Router }
      if (specifier.endsWith('/input') || specifier === './claude-agent-runner/input') return { normalizeSubmitAttachments: () => [], resolveWorkspaceCwd: (cwd, fallback) => cwd ?? fallback, buildSdkPromptInput: (p) => p }
      if (specifier.endsWith('/chat-broker-core') || specifier === './chat-broker-core') return { runtimeMutationTargetAllowed: async () => true }
      if (specifier.endsWith('/safe-console') || specifier === './safe-console') return { safeConsoleError() {}, safeConsoleInfo() {}, safeConsoleWarn() {} }
      if (specifier.includes('/claude-agent-runner/') || specifier.endsWith('/agent-context') || specifier.endsWith('/home-plugin-customization-prompt')) return {}
      if (specifier.endsWith('/project-runtime-prompt')) return { resolveProjectAgentRuntimeContext: async () => null, buildProjectRuntimeSystemPrompt: () => '' }
      if (specifier.startsWith('.')) {
        const candidate = resolve(dir, `${specifier}.ts`)
        try { return loadTs(candidate) } catch {}
      }
      return require(specifier)
    }
    Function('exports', 'module', 'require', outputText)(mod.exports, mod, localRequire)
    return mod.exports
  }
  return loadTs(resolve(testDir, './claude-agent-runner.ts'))
}

test('project chat error helper preserves the frozen error result contract', () => {
  const { projectChatError } = loadTypeScriptModule('../src/project-chat-contract.ts')
  assert.deepEqual(projectChatError('thread-busy', 'Thread is busy.', true), {
    code: 'thread-busy', message: 'Thread is busy.', retryable: true,
  })
})

test('Runtime development contract narrows creation source and preserves shared thread base exports', () => {
  const projectContract = readFileSync(resolve(testDir, '../src/project-chat-contract.ts'), 'utf8')
  const runtimeContract = readFileSync(resolve(testDir, '../src/runtime-development-contract.ts'), 'utf8')
  assert.match(projectContract, /export type \{ ChatThreadBase \} from '.\/components\/types'/)
  assert.match(projectContract, /RuntimeDevelopmentThread,/)
  assert.match(runtimeContract, /Omit<ChatThreadBase, 'creationSource'>/)
  assert.match(runtimeContract, /Extract<[\s\S]*\{ kind: 'user' \| 'app-command' \}>/)
  assert.doesNotMatch(runtimeContract, /bindingId:/)
})

test('Project Chat contract exposes the Runtime creation command and select-thread client event', () => {
  const contract = readFileSync(resolve(testDir, '../src/project-chat-contract.ts'), 'utf8')
  assert.match(contract, /export type StartProjectRuntimeChatResult = \{ threadId: string; requestId: string \}/)
  assert.match(contract, /export type ProjectChatSelectThreadEvent = \{ type: 'select-thread'; projectId: string; threadId: string \}/)
  assert.match(contract, /startProjectRuntimeChat\(projectId: string\): Promise<ProjectChatResult<StartProjectRuntimeChatResult>>/)
})

test('pure project chat reducer preserves transcript folding and terminal fences', () => {
  const { reduceProjectChatEvent } = loadTypeScriptModule('../src/project-chat-reducer.ts')
  const initial = { chatState: { model: 'Claude Agent', items: [] }, terminalRequestIds: [] }
  const streamed = reduceProjectChatEvent(initial, { type: 'assistant_delta', requestId: 'request-1', messageId: 'message-1', text: 'Hello' }, { now: 10 })
  const complete = reduceProjectChatEvent(streamed, { type: 'result', requestId: 'request-1', sessionId: 'session-1', result: 'ignored' }, { now: 20, assistantMessageId: 'message-1' })
  const late = reduceProjectChatEvent(complete, { type: 'assistant_delta', requestId: 'request-1', messageId: 'message-1', text: ' world' }, { now: 30 })
  assert.deepEqual(complete.chatState.items, [{
    type: 'message', id: 'message-1', role: 'assistant', content: 'Hello', status: 'done',
    createdAt: 10, startedAt: 10, completedAt: 20, durationMs: 10,
  }])
  assert.strictEqual(late, complete)
})

test('runner publishes each normalized event once and absorbs sink failures', () => {
  const { ClaudeAgentRunner } = loadRunnerModule()
  const events = []
  const runner = new ClaudeAgentRunner(
    { publish(event) { events.push(event) } },
    '/workspace', () => ({}), async () => ({}), async () => ({}), () => 'zh',
  )
  runner.emit({ type: 'assistant_delta', requestId: 'request-1', messageId: 'message-1', text: 'Hello' })
  assert.deepEqual(events, [{ type: 'assistant_delta', requestId: 'request-1', messageId: 'message-1', text: 'Hello' }])

  const throwingRunner = new ClaudeAgentRunner(
    { publish() { throw new Error('sink unavailable') } },
    '/workspace', () => ({}), async () => ({}), async () => ({}), () => 'zh',
  )
  throwingRunner.activeRequests.set('request-2', { cancelled: false })
  assert.doesNotThrow(() => throwingRunner.emit({ type: 'cancelled', requestId: 'request-2' }))
  assert.equal(throwingRunner.activeRequests.get('request-2').cancelled, false)
})
