import '../src/style.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider, LOCALE_STORAGE_KEY } from '../src/i18n/i18n'
import { SettingsPage } from '../src/components/setting/SettingsPage'
import { ProjectHomeSurface } from '../src/components/chat/ProjectHomeSurface'
import { createModelProvider } from '../src/model-provider-presets'
import { CLI_AGENT_BACKEND_IDS } from '../src/claude-chat-types'

const root = createRoot(document.getElementById('app'))
const passed = []
const wait = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms))
const find = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
function check(condition, message) {
  if (!condition) throw new Error(message)
}
async function until(checkReady, message) {
  const deadline = performance.now() + 3000
  while (!checkReady()) {
    check(performance.now() < deadline, message)
    await wait()
  }
}
async function input(element, value) {
  check(element && !element.disabled, 'Input unavailable')
  element.focus()
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
  await wait()
}
async function click(element) {
  check(element && !element.disabled, 'Button unavailable')
  element.click()
  await wait()
}
async function render(category, name = 'A', panel, locale = 'zh') {
  localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  const project = { id: name, name, path: '/' + name }
  root.render(<StrictMode><I18nProvider>
    {panel
      ? <ProjectHomeSurface key={project.path} project={project} projects={[project]} projectOrderIds={[name]}
          agent={{ enabled: true }} threads={[]} hiddenSkillPaths={[]} threadRunStates={{}}
          agentSettingsOpen agentSettingsPanel={panel} onCloseAgentSettings={() => {}}
          onAgentSettingsPanelChange={next => render(category, name, next)} />
      : <SettingsPage hidden={false} activeProject={project} projects={[project]} settingsCategory={category} />}
  </I18nProvider></StrictMode>)
  await wait()
}

async function run() {
  const writes = [], docs = [], servers = [], probes = [], cli = [], search = []
  const context = []
  let fail = true, hold, releaseDocs, detect, rejectCli = true, readOnly = true
  const reading = new Promise(resolve => { releaseDocs = resolve })
  const provider = { ...createModelProvider(), id: 'p', model: 'm', apiKey: 'fixture' }
  const settings = { configSource: 'settings', activeProviderId: 'p', activeAnthropicModel: '', providers: [provider] }
  const mcpToolPolicies = { mcp__one__read: 'deny', mcp__one__write: 'allow' }
  const server = { name: 'demo', command: 'demo', enabled: true, transport: 'stdio', args: [], cwd: '', url: '', env: {}, headers: {} }
  window.desktop = {
    getGlobalWebSearchSettings: async () => ({ ok: true, settings: {
      mode: 'native', provider: 'brave', braveApiKeys: ['existing'], tavilyApiKeys: [],
    } }),
    saveGlobalWebSearchSettings: async settings => {
      search.push(settings)
      return fail ? { ok: false, message: 'disk full' } : { ok: true, settings }
    },
    getAgentModeSettings: async path => ({ ok: true, settings: { user: path, identity: '', mcpToolPolicies } }),
    saveAgentModeSettings: async (path, patch) => {
      writes.push({ path, patch })
      if (hold) await hold
      return fail ? { ok: false, message: 'disk full' } : { ok: true, settings: patch }
    },
    listProjectContext: async () => ({ ok: true, entries: [], instructions: 'initial', readOnly }),
    saveProjectContextInstructions: async (path, text) => { context.push({ path, text }); return { ok: true } },
    readAgentProjectDocuments: () => reading,
    saveAgentProjectDocuments: async (path, patch) => { docs.push({ path, patch }); return { ok: true } },
    getGlobalMcpSettings: async () => ({ ok: true, settings: { mcpServers: [server] } }),
    saveGlobalMcpSettings: async settings => {
      servers.push(settings.mcpServers)
      if (hold) {
        await hold
        return { ok: false, message: 'old write failed' }
      }
      return { ok: true, settings }
    },
    testGlobalMcpServer: async config => { probes.push(config.command); return { ok: true } },
  }
  window.claudeChat = {
    getSettings: async () => ({ settings, env: {} }),
    getBackendSettings: async () => {
      if (rejectCli) throw new Error('read failed')
      const config = { enabled: false, models: ['m'], defaultModel: 'm', executablePath: '', extraArgs: [] }
      return { version: 1, backends: Object.fromEntries(CLI_AGENT_BACKEND_IDS.map(id => [id, config])) }
    },
    testBackend: () => new Promise(resolve => { detect = resolve }),
    saveBackendSettings: async value => { cli.push(value); return value },
  }
  await render('agent')
  const user = () => find('#agent-mode-user')
  await until(() => user()?.value === '/A', 'Agent load')
  const status = () => find('[data-testid="agent-mode-save-status"]')
  const height = status().parentElement.offsetHeight
  await input(user(), 'draft')
  await input(user(), 'final')
  check(!writes.length && status().textContent.includes('保存'), 'Debounce or Chinese label')
  await until(() => status().dataset.status === 'error', 'Expected failure')
  check(writes.length === 1 && user().value === 'final', 'Retry lost input')
  fail = false
  await click(find('.auto-save-status__retry'))
  check(writes[1].patch.user === 'final' && status().dataset.status === 'saved', 'Retry failed')
  check(height === status().parentElement.offsetHeight, 'Header height changed')
  await until(() => status().dataset.status === 'idle', 'Saved indicator did not fade')
  passed.push('PASS StrictMode, debounce, retry, Chinese status and stable header')

  let release
  hold = new Promise(resolve => { release = resolve })
  await input(user(), 'first')
  user().blur()
  await until(() => writes.length === 3, 'Blur failed')
  await input(user(), 'latest')
  await render('agent', 'B', undefined, 'en')
  release()
  hold = null
  await until(() => writes.length === 4 && user()?.value === '/B', 'Switch did not drain')
  check(writes[3].path === '/A' && writes[3].patch.user === 'latest', 'Wrong project')
  await input(user(), 'english')
  check(/saving/i.test(status().textContent), 'English status')
  passed.push('PASS blur, delayed write, project switch and English status')

  await render(null, 'A', 'project')
  const doc = () => find('.agent-project-doc-textarea')
  await until(() => doc()?.disabled, 'Document enabled before read')
  releaseDocs({ ok: true, files: { 'AGENTS.md': 'agents', 'SOUL.md': 'soul', 'GOAL.md': 'goal' } })
  await until(() => doc() && !doc().disabled, 'Document disabled after read')
  await input(doc(), 'one edit')
  await click(find('[data-testid="agent-settings-mcp-tab"]'))
  check(docs.length === 1 && Object.values(docs[0].patch).join() === 'one edit', 'Unexpected document patch')
  passed.push('PASS document loading guard and single-file patch on tab switch')

  const rows = () => all('[data-testid="mcp-tool-policy-list"] input')
  await until(() => rows().length === 2, 'Missing manual tools')
  const before = writes.length
  await input(rows()[1], rows()[0].value)
  rows()[1].blur()
  check(find('[data-status="invalid"]') && writes.length === before, 'Duplicate permission written')
  await render(null, 'A', 'project')
  await render(null, 'A', 'mcp')
  check(rows()[1]?.value === rows()[0]?.value && find('[data-status="invalid"]'), 'Invalid manual draft lost across tabs')
  await input(rows()[1], 'mcp__one__append')
  rows()[1].blur()
  await until(() => writes.length > before, 'Corrected permission not saved')
  check(writes.at(-1).patch.mcpToolPolicies.mcp__one__read === 'deny', 'Deny lost')
  passed.push('PASS duplicate policy rejection and recovery')

  await render(null, 'A', 'context')
  const instructions = () => find('#agent-settings-context-instructions')
  await until(() => instructions()?.readOnly, 'Read-only context became editable')
  await input(instructions(), 'blocked')
  instructions().blur()
  check(!context.length, 'Read-only context saved')
  readOnly = false
  await render(null, 'A', 'project')
  await render(null, 'A', 'context')
  await until(() => instructions() && !instructions().disabled && !instructions().readOnly, 'Context did not reload')
  await input(instructions(), 'latest')
  await click(find('[data-testid="agent-settings-mcp-tab"]'))
  check(context.length === 1 && context[0].path === '/A' && context[0].text === 'latest', 'Context not flushed')
  passed.push('PASS read-only context and immediate save on panel switch')

  await render('mcp')
  await until(() => probes.length === 1, 'Missing initial probe')
  await click(find('.global-mcp-installed-row__main'))
  const command = () => find('[id$="-command"]')
  await input(command(), '')
  command().blur()
  check(!servers.length && probes.length === 1 && find('[data-status="invalid"]'), 'Invalid MCP wrote or probed')
  hold = new Promise(resolve => { release = resolve })
  await input(command(), 'changed')
  command().blur()
  await click(find('.global-mcp-editor__topbar button'))
  await click(find('[data-testid="global-mcp-add-server"]'))
  const name = find('.global-mcp-editor [id$="-name"]')
  await input(name, 'demo!')
  await input(command(), 'second')
  await click(find('.agent-settings-panel-actions .agent-card-secondary-button'))
  check(!find('.agent-settings-panel-actions .agent-card-secondary-button').disabled && servers.length === 1, 'Normalized duplicate was accepted')
  await input(name, 'second')
  await click(find('.agent-settings-panel-actions .agent-card-secondary-button'))
  check(servers.length === 1 && probes.length === 1, 'Add bypassed queue or editor probed')
  release()
  hold = null
  await until(() => servers.length === 2 && !find('.global-mcp-editor'), 'MCP add failed')
  check(servers[1].map(item => item.command).join() === 'changed,second', 'MCP edit overwritten')
  check(!find('.auto-save-status__retry'), 'Earlier failure left a stale retry')
  await until(() => probes.includes('changed'), 'Missing exit probe')
  passed.push('PASS MCP validation, serialized add and post-edit probe')

  await click(find('[data-testid="global-mcp-add-server"]'))
  await input(command(), 'discard')
  await click(find('.global-mcp-editor__topbar button'))
  check(servers.length === 2 && !probes.includes('discard'), 'Cancelled add wrote or probed')
  await click(find('.global-mcp-installed-row__main'))
  const remove = () => find('.global-mcp-editor__topbar .project-home-icon-button--danger')
  window.confirm = () => false
  await click(remove())
  check(servers.length === 2 && remove(), 'Cancelled delete wrote')
  window.confirm = () => true
  await click(remove())
  check(servers.length === 3 && servers[2].length === 1 && servers[2][0].command === 'second', 'Delete confirmation failed')
  passed.push('PASS explicit creation cancellation and delete confirmation')

  await render('search')
  const mode = value => find('input[name="web-search-mode"][value="' + value + '"]')
  await until(() => mode('native')?.checked && !mode('native').disabled, 'Search load')
  fail = true
  await click(mode('agentos'))
  check(mode('native').checked && find('[data-status="error"]') && !find('.auto-save-status__retry'), 'Switch rollback failed')
  fail = false
  await click(mode('agentos'))
  const key = find('[data-testid="web-search-key-pool-input-0"]')
  await input(key, 'new token')
  key.blur()
  await until(() => search.at(-1)?.braveApiKeys[0] === 'new token', 'Search key not flushed')
  passed.push('PASS switch rollback without retry and search key on blur')

  await render('models')
  await click(all('[role="tab"]')[2])
  await until(() => find('[role="alert"] button'), 'CLI load failure not reported')
  check(!cli.length, 'Defaults persisted')
  rejectCli = false
  await click(find('[role="alert"] button'))
  await click(find('button.btn-secondary'))
  await render('agent')
  detect({ backendId: 'antigravity', available: true, discoveredModels: ['new'] })
  await until(() => cli.length > 0, 'Lost CLI detection after navigation')
  check(cli[0].backends.antigravity.models.join() === 'm,new', 'Incorrect CLI merge')
  passed.push('PASS CLI read failure, retry and detection across routes')
  root.unmount()
  return { ok: true, passed }
}

window.testPromise = run().catch(error => ({
  error: [passed.join('\n'), error.stack, document.body.innerText.slice(0, 450)].join('\n'),
}))
