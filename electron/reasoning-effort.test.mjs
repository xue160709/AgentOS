import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'

const bundle = buildSync({
  stdin: {
    contents: [
      "export * from './src/reasoning-effort'",
      "export * from './src/model-pick'",
      "export * from './electron/chat-model-projection'",
      "export * from './electron/chat-preflight'",
      "export {createDefaultCliAgentBackendSettings} from './electron/agent-backend-settings'",
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  platform: 'node',
  format: 'cjs',
  write: false,
  bundle: true,
  packages: 'external',
})
const mod = { exports: {} }
Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports)
const {
  availableEfforts,
  agyVariant,
  normalizeModelPick,
  sameModelTarget,
  sameModelPick,
  validateChatSelection,
  projectCliBackends,
  createDefaultCliAgentBackendSettings,
} = mod.exports
const pick = (backendId, anthropicModel, reasoningEffort) => ({
  backendId,
  providerId: backendId,
  anthropicModel,
  reasoningEffort,
})
const options = (tool, model) => availableEfforts(pick(tool, model))

test('AC-REC-6 only offer native efforts, preserving omission, off and model identity independently', () => {
  const settings = createDefaultCliAgentBackendSettings()
  assert.deepEqual(options('claude-code', 'haiku'), [])
  assert.deepEqual(options('claude-code', 'opus'), ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.deepEqual(options('deepseek-harness', 'deepseek-flash'), ['off', 'low', 'high', 'max'])
  assert.deepEqual(options('antigravity', settings.backends.antigravity.defaultModel), [
    'low',
    'medium',
    'high',
    'xhigh',
  ])
  assert.deepEqual(options('antigravity', 'claude-opus-5-5-high'), ['low', 'medium', 'high'])
  assert.deepEqual(options('antigravity', 'gemini-pro-orchestrator'), [])
  assert.deepEqual(options('unknown', 'gpt-5.6-luna'), [])
  assert.deepEqual(agyVariant('gemini-4-neon-xhigh'), { family: 'gemini-4-neon', effort: 'xhigh' })
  const original = pick('deepseek-harness', 'deepseek-flash')
  const explicit = normalizeModelPick({ ...original, reasoningEffort: 'off' })
  assert.equal(explicit.reasoningEffort, 'off')
  assert.equal(sameModelTarget(original, explicit), true)
  assert.equal(sameModelPick(original, explicit), false)
  assert.equal(sameModelTarget({ ...original, providerId: 'other' }, explicit), false)
  assert.equal('reasoningEffort' in normalizeModelPick(original), false)
  assert.equal('reasoningEffort' in normalizeModelPick({ ...original, reasoningEffort: 'wrong' }), false)
})

test('AC-REC-6 preflight and menus share declared model limits including an explicitly empty list', () => {
  const raw = createDefaultCliAgentBackendSettings()
  const model = 'gpt-5.6-luna'
  raw.backends.codex = {
    enabled: true,
    installed: true,
    executablePath: '/private/test',
    models: [model, 'gpt-5.4'],
    defaultModel: model,
    reasoningEfforts: { [model]: ['max', 'low', 'unknown', 'max'], 'gpt-5.4': [], secret: ['low'] },
  }
  const config = projectCliBackends(raw)
  const selection = (model, level) =>
    validateChatSelection({ modelPick: pick('codex', model, level) }, { providers: [] }, config)
  assert.deepEqual(availableEfforts(pick('codex', model), config), ['low', 'max'])
  assert.deepEqual(availableEfforts(pick('codex', 'gpt-5.4'), config), [])
  assert.equal(selection(model, 'max'), undefined)
  assert.equal(selection(model, undefined), undefined)
  assert.match(selection(model, 'high'), /不支持/)
  assert.match(selection('gpt-5.4', 'low'), /不支持/)
  assert.doesNotMatch(JSON.stringify(config), /private|secret|unknown/)
})
