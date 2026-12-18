import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const testDir = dirname(fileURLToPath(import.meta.url))
const presetCatalog = require('../src/model-provider-presets.json')

function loadSettingsModule() {
  const modulePath = resolve(testDir, 'claude-agent-settings.ts')
  const source = readFileSync(modulePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      resolveJsonModule: true,
    },
    fileName: modulePath,
  })
  const module = { exports: {} }
  const localRequire = (specifier) => {
    if (specifier === './safe-console') return { safeConsoleInfo() {} }
    if (specifier === '../src/model-provider-presets.json') return presetCatalog
    return require(specifier)
  }
  Function('exports', 'module', 'require', outputText)(module.exports, module, localRequire)
  return module.exports
}

function withSettingsStore(run) {
  const dir = mkdtempSync(join(tmpdir(), 'agentos-settings-'))
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  try {
    const { ClaudeAgentSettingsStore } = loadSettingsModule()
    const result = run(new ClaudeAgentSettingsStore(dir), dir)
    if (result && typeof result.then === 'function') {
      return result.finally(cleanup)
    }
    cleanup()
    return result
  } catch (error) {
    cleanup()
    throw error
  }
}

test('new installations start with one empty provider instead of the entire preset catalog', () => {
  withSettingsStore((store) => {
    const settings = store.read()

    assert.equal(settings.providers.length, 1)
    assert.equal(settings.providers[0].apiKey, '')
    assert.equal(settings.providers[0].baseUrl, '')
    assert.equal(settings.providers[0].model, '')
  })
})

test('legacy preset-catalog pollution is removed while the configured provider is preserved', () => {
  withSettingsStore((store, dir) => {
    const minimax = presetCatalog.providers.find((provider) => provider.name.en === 'MiniMax-CN')
    assert.ok(minimax)
    const configuredProvider = {
      ...minimax,
      id: 'anthropic',
      presetId: 'minimax',
      name: 'MiniMax-CN',
      apiKey: 'configured-secret',
    }
    const legacySettings = {
      configSource: 'settings',
      activeProviderId: configuredProvider.id,
      activeAnthropicModel: configuredProvider.model,
      providers: [configuredProvider, ...presetCatalog.providers.slice(1)],
    }
    writeFileSync(join(dir, 'claude-agent-settings.json'), JSON.stringify(legacySettings), 'utf8')

    const settings = store.read()

    assert.equal(settings.providers.length, 1)
    assert.equal(settings.providers[0].name, 'MiniMax-CN')
    assert.equal(settings.providers[0].apiKey, 'configured-secret')
  })
})

test('connection tests send the visible primary model before tier fallbacks', async () => {
  await withSettingsStore(async (store) => {
    const originalFetch = globalThis.fetch
    let requestedModel = ''
    globalThis.fetch = async (_url, options) => {
      requestedModel = JSON.parse(options.body).model
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    }

    try {
      const result = await store.testProvider({
        id: 'minimax',
        presetId: 'minimax',
        name: 'MiniMax-CN',
        apiKeyUrl: '',
        authMode: 'authToken',
        apiKey: 'secret',
        authToken: '',
        baseUrl: 'https://api.minimaxi.com/anthropic',
        model: 'MiniMax-M2.7',
        modelSupportsImages: false,
        defaultHaikuModel: 'MiniMax-M3',
        defaultHaikuSupportsImages: false,
        defaultOpusModel: 'MiniMax-M3',
        defaultOpusSupportsImages: false,
        defaultSonnetModel: 'MiniMax-M3',
        defaultSonnetSupportsImages: false,
      })

      assert.equal(requestedModel, 'MiniMax-M2.7')
      assert.equal(result.message, '连接成功，已验证 MiniMax-M2.7。')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

test('AC-VOICE-009: public snapshots never return credentials, editing preserves by id and clearing is explicit', () => {
  withSettingsStore((store) => {
    const providers = ['one', 'two'].map((id, i) => ({
      id,
      name: id,
      baseUrl: 'https://provider.invalid/' + id,
      model: 'test',
      authMode: i ? 'authToken' : 'apiKey',
      apiKey: 'synthetic-secret-' + id,
    }))
    const initial = store.save({ providers })
    const selected = store.setActiveChatPick({ providerId: 'two' })
    for (const result of [initial, selected, store.getSnapshot()]) {
      assert.doesNotMatch(JSON.stringify(result), /synthetic-secret/)
      assert.deepEqual(
        result.settings.providers.map((p) => p.hasStoredCredential),
        [true, true],
      )
    }
    const edited = selected.settings.providers.reverse()
    edited[0].name = 'renamed'
    store.save({ ...selected.settings, providers: edited })
    assert.deepEqual(
      store.read().providers.map((p) => p.apiKey),
      ['synthetic-secret-two', 'synthetic-secret-one'],
    )
    assert.throws(() => store.save({ providers: [{ ...edited[0], baseUrl: 'https://other.invalid' }] }))
    assert.throws(() => store.save({ providers: [edited[0], edited[0]] }))
    assert.equal(store.resolve().authToken, 'synthetic-secret-two')
    const changed = store.save({
      providers: [
        { ...edited[1], hasStoredCredential: false },
        { ...edited[0], apiKey: 'new-value' },
      ],
    })
    assert.equal(changed.settings.providers[0].hasStoredCredential, false)
    assert.deepEqual(
      store.read().providers.map((p) => p.apiKey),
      ['', 'new-value'],
    )
    assert.doesNotMatch(JSON.stringify(changed), /new-value/)
  })
})

test('AC-VOICE-009: test connection reuses only the bound endpoint, never echoes provider errors', async () => {
  await withSettingsStore(async (store) => {
    const [p] = store.save({
      providers: [{ id: 'a', model: 'm', apiKey: 'synthetic-secret', baseUrl: 'https://provider.invalid' }],
    }).settings.providers
    const original = globalThis.fetch
    let calls = 0
    globalThis.fetch = async (_url, init) => {
      calls++
      assert.equal(init.redirect, 'error')
      assert.equal(init.headers['x-api-key'], 'synthetic-secret')
      return new Response('synthetic-secret', { status: 401 })
    }
    try {
      const wrong = await store.testProvider({ ...p, baseUrl: 'https://other.invalid' })
      assert.equal(wrong.ok, false)
      assert.equal(calls, 0)
      const result = await store.testProvider(p)
      assert.equal(result.status, 401)
      assert.equal(calls, 1)
      assert.doesNotMatch(JSON.stringify(result), /synthetic-secret/)
    } finally {
      globalThis.fetch = original
    }
  })
})
