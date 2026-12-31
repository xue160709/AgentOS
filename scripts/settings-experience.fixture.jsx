// Render the settings panels in an offline Electron renderer. All credentials and IPC responses are synthetic.
import '../src/style.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider, LOCALE_STORAGE_KEY } from '../src/i18n/i18n'
import { SettingsPage } from '../src/components/setting/SettingsPage'

const root = createRoot(document.getElementById('app'))
const passed = []
const tick = () => new Promise(resolve => setTimeout(resolve, 25))
const find = s => document.querySelector(s)
const all = s => Array.from(document.querySelectorAll(s))
const text = () => document.body.innerText
function check(value, message) { if (!value) throw Error(message) }
async function until(fn, reason) {
  const deadline = performance.now() + 6000
  while (!fn()) {
    check(performance.now() < deadline, reason)
    await tick()
  }
}
async function click(selector) {
  const el = typeof selector === 'string' ? find(selector) : selector
  check(el && !el.disabled, 'Button unavailable: ' + selector)
  el.focus()
  el.click()
  await tick()
}
async function fill(el, value) {
  check(el && !el.disabled, 'Field unavailable')
  el.focus()
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
}
let instance = 0
async function show(category, locale = 'zh') {
  localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  root.render(<StrictMode><I18nProvider key={++instance}>
    <SettingsPage hidden={false} settingsCategory={category} projects={[]}
      showProjectSkillsInSidebar={true} onShowProjectSkillsInSidebarChange={() => {}} />
  </I18nProvider></StrictMode>)
  await tick()
}

async function run() {
  let prefs = { closeToTray: false, openAtLogin: false, eyeComfortMode: false }
  let prefsReadFails = true, prefsWriteFails = true
  let search = { mode: 'native', provider: 'duckduckgo', braveApiKeys: [], tavilyApiKeys: [], braveApiKey: '', tavilyApiKey: '' }
  let testCalls = 0, saveFails = false, testFails = false
  let broadcasts
  let updater = { updatesSupported: false, currentVersion: '0.2.0', phase: 'idle' }
  window.desktop = {
    getDesktopPreferences: async () => {
      if (prefsReadFails) throw Error('unavailable')
      return prefs
    },
    setDesktopPreferences: async patch => {
      if (prefsWriteFails) throw Error('unavailable')
      prefs = { ...prefs, ...patch }
      return prefs
    },
    getGeminiLiveKeyStatus: async () => ({ configured: false }),
    getGlobalWebSearchSettings: async () => ({ ok: true, settings: search }),
    saveGlobalWebSearchSettings: async settings => {
      if (saveFails) return { ok: false, message: 'Write failed' }
      search = settings
      return { ok: true, settings }
    },
    testGlobalWebSearchProvider: async ({ provider }) => {
      testCalls++
      const base = { providerId: provider, providerName: provider, credentialStatus: 'configured' }
      return testFails ? { ...base, ok: false, message: 'Offline', errorKind: 'network' }
        : { ...base, ok: true, resultCount: 2 }
    },
    onAppUpdaterState: fn => { broadcasts = fn; return () => { broadcasts = null } },
    getAppUpdaterState: async () => updater,
    checkForAppUpdates: async () => { throw Error('offline') },
    downloadAppUpdate: async () => updater,
    quitAndInstallAppUpdate: async () => { throw Error('Not expected') },
  }
  const eye = '#settings-comfort input'
  await show('skills')
  await until(() => find('[role=alert] button'), 'Missing preference read failure')
  check(find(eye).disabled, 'Preference defaults editable before load')
  prefsReadFails = false
  await click('[role=alert] button')
  await until(() => !find(eye).disabled, 'Retry did not re-enable controls')
  await click(eye)
  await until(() => find('[data-testid=settings-preference-save][data-status=error]'), 'Missing preference write failure')
  check(!find(eye).checked && !document.documentElement.classList.contains('is-eye-comfort'), 'Failed preference applied')
  prefsWriteFails = false
  await click(eye)
  await until(() => find(eye).checked && prefs.eyeComfortMode, 'Retry did not save')
  check(document.documentElement.classList.contains('is-eye-comfort'), 'Eye comfort not applied')
  check(document.activeElement === find(eye), 'Focus lost while saving the preference')
  check(find('#gemini-live-key').type === 'password' && find('[data-testid=gemini-live-save]').disabled, 'Unexpected live voice state')
  await fill(find('#gemini-live-key'), '   ')
  check(find('[data-testid=gemini-live-save]').disabled, 'Whitespace allowed as voice key')
  await fill(find('#gemini-live-key'), 'fixture')
  check(!find('[data-testid=gemini-live-save]').disabled, 'Voice key cannot be saved')
  passed.push('AC-03 PASS read failure, disabled defaults, retry, write failure, recovery, explicit voice-key save')

  const mode = s => '[name=web-search-mode][value=' + s + ']'
  const service = s => '[name=web-search-provider][value=' + s + ']'
  const field = (i = 0) => find('[data-testid=web-search-key-pool-input-' + i + ']')
  const probe = '[data-testid=web-search-provider-test]'
  const result = '[data-testid=web-search-provider-test-status]'
  await show('search')
  await until(() => find(mode('native'))?.checked, 'Search unavailable')
  check(!find(probe) && !field() && !text().includes('data-mm-label'), 'Inactive controls or markup visible')
  saveFails = true
  await click(mode('agentos'))
  await until(() => find('[data-status=error]'), 'Missing mode save error')
  check(find(mode('native')).checked && !find(probe), 'Mode did not roll back')
  saveFails = false
  await click(mode('agentos'))
  await until(() => find(probe) && !find(probe).disabled, 'No test for keyless service')
  await click(service('brave'))
  await until(() => find(probe).disabled && find('[data-testid=web-search-key-status]')?.textContent.includes('缺密钥'), 'Missing-key state not shown')
  check(!find('[data-status=saved]') && !testCalls, 'Missing key appeared ready or triggered a test')
  await fill(field(), '    ')
  check(find(probe).disabled, 'Empty key allowed')
  await fill(field(), 'fixture-a')
  check(field().type === 'password' && field().dataset.mmSensitive === 'true', 'Key not protected')
  await click('.web-search-key-pool__actions button[aria-pressed]')
  check(field().type === 'text', 'Reveal unavailable')
  await click('.web-search-key-pool__footer button')
  await until(() => field(1), 'Cannot add a second key')
  check(field().type === 'password', 'Key remained visible while adding backup')
  await fill(field(1), 'fixture-b')
  await click(all('.web-search-key-pool__row')[1].querySelector('button[title]'))
  await until(() => search.braveApiKeys.join(',') === 'fixture-b,fixture-a', 'Backup key order not saved')
  check(!text().includes('fixture-'), 'Credential leaked in status text')
  testFails = true
  await click(probe)
  await until(() => find(result)?.textContent.includes('网络'), 'Failure or recovery missing')
  testFails = false
  await click(probe)
  await until(() => find(result)?.textContent.includes('2'), 'Successful retry missing')
  check(testCalls === 2 && all(result).length === 1, 'Unexpected or duplicate provider tests')
  await click(service('tavily'))
  check(!find(result) && find(probe).disabled && !field().value, 'Carried another service’s state forward')
  await click(service('brave'))
  await click(mode('native'))
  check(!field() && !find(probe) && search.mode === 'native', 'Native search did not collapse controls')
  await show('search', 'en')
  await until(() => find(mode('native'))?.checked, 'Saved mode not restored')
  await click(mode('agentos'))
  check(field().type === 'password' && field().value === 'fixture-b' && !find(result), 'Search preference or masked key not restored')
  await click('.web-search-key-pool__button--danger')
  await until(() => search.braveApiKeys.length === 1, 'Removal not saved')
  await click('.web-search-key-pool__button--danger')
  check(find(probe).disabled && !field().value && !search.braveApiKey, 'Final key removal left an active credential')
  passed.push('AC-04 PASS native, rollback, missing key, mask, backups, testing, service change, return and deletion')

  await show('updates')
  await until(() => text().includes('此版本不支持'), 'Unsupported build still promises updates')
  check(!find('.settings-update-actions') && text().split('0.2.0').length === 2, 'Duplicate version or unavailable action')
  updater = { ...updater, updatesSupported: true }
  broadcasts(updater)
  await until(() => find('.settings-update-actions button'), 'No action when supported')
  await click('.settings-update-actions button')
  await until(() => text().includes('暂时不可用'), 'Missing check failure feedback')
  broadcasts({ ...updater, phase: 'downloading', percent: 29 })
  await until(() => find('[role=progressbar]')?.getAttribute('aria-valuenow') === '29', 'Download progress unavailable')
  broadcasts({ ...updater, phase: 'downloaded', availableVersion: '0.3.0' })
  await until(() => text().includes('退出应用并安装') && find('.settings-update-actions button'), 'Missing install consequence')
  passed.push('AC-06 PASS unsupported, supported, failed check, in-progress and downloaded states without installing')
  root.unmount()
  return { ok: true, passed }
}

window.testPromise = run().catch(error => ({ error: [passed.join('\n'), error.stack].join('\n') }))
