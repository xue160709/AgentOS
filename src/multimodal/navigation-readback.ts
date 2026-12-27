import type { ActionExecutionResult, InteractionSnapshot } from '@xue160709/omni-ui-core'
import type { AppSearchScope, SettingsCategoryId } from '../components/types'
import { retainsProjectPage } from '../project-app/navigation'
import { hasUnsettledAutoSave } from '../hooks/auto-save-controller'

type Category = Exclude<SettingsCategoryId, 'weixin'>
export type NavigationDestination =
  | { kind: 'view'; view: 'docs' | 'library' | 'memory' }
  | { kind: 'resume' }
  | { kind: 'home'; projectId: string; threadId?: string }
  | { kind: 'settings'; category: Category }
  | { kind: 'search'; scope: AppSearchScope; query?: string }
  | { kind: 'sidebar'; collapsed: boolean }
  | { kind: 'files'; open: boolean }
  | { kind: 'status'; refresh: boolean }

type Page = InteractionSnapshot['page']
type Navigation = {
  destination: NavigationDestination
  readPage: () => Page
  execute: (onRead: () => void) => void
  t: (key: string) => string
  message: string
  signal?: AbortSignal
  timeoutMs?: number
}

const panels: Record<Category, string> = {
  // The form mounts after hydration and also renders when no accounts exist.
  general: '#panel-settings [data-testid="settings-model-provider-list"]',
  skills: '#panel-settings #voice-shortcut:enabled',
  updates: '#panel-settings #settings-section-update-heading',
  agent: '#panel-settings #agent-mode-user:enabled',
  mcp: '#panel-settings-mcp [data-testid="mcp-add"]:enabled',
  search: '[data-testid="global-web-search-settings-page"] [data-testid="web-search-mode-options"]',
  'website-bindings': '.website-settings #website-list-title',
  developer: '#panel-settings-developer',
}
const views = {
  library: '[data-testid="library-page"] .lib-layout',
  memory: '[data-testid="memory-page"] .mem-actions > button:enabled',
  docs: '#panel-docs',
}

function shown(selector: string) {
  const element = document.querySelector(selector)
  return !!element && !element.closest('[hidden],[inert],[aria-hidden="true"]') &&
    element.checkVisibility({ checkVisibilityCSS: true })
}

// Guard before dispatch, including the interval before an auto-save indicator renders.
// Never extract field values or activate a save, confirmation, or cancel control.
function blocker(destination: NavigationDestination, settingsOpen: boolean, alreadyThere: boolean) {
  if (destination.kind === 'sidebar') return
  // A failed singleton save must not prevent reopening its page to retry.
  if (hasUnsettledAutoSave(settingsOpen) || document.querySelector(
    '.mcp-form, .model-account, [data-testid="mcp-cancel"], #gemini-live-key:not(:placeholder-shown), ' +
    '[data-testid="gemini-live-confirm-remove"], .wx-compose textarea:not(:placeholder-shown), .wx-login form',
  )) return 'navigationEdit'
  if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]:not(.app-search-panel)') ||
    (destination.kind !== 'search' && document.querySelector('.app-search-panel'))) return 'navigationUnavailable'
  // 只有卸载项目页面的导航才需要拦截无法检查的网页或写作草稿。
  if (!alreadyThere && (destination.kind === 'home' || (destination.kind === 'view' && !retainsProjectPage(destination.view)))) {
    // The embedded web view owns its own document. The host cannot inspect or
    // safely flush that document's edits during unmount.
    if (document.querySelector('.project-app-home__web, .project-app-native [data-testid="writing-article"]')) {
      return 'navigationEdit'
    }
  }
  if (destination.kind === 'status' && !shown('.agent-status-trigger')) return 'navigationUnavailable'
  if (destination.kind === 'files' && document.querySelector(
    '.recent-reader, [data-testid="memory-page"], [data-testid="library-page"], .wx-chat',
  )) return 'navigationUnavailable'
}

function homeVisible() {
  return shown('#panel-home') || shown('.project-app-native') || shown('.project-app-home__web[data-state="ready"]')
}

function arrived(destination: NavigationDestination, source: Page, page: Page, refreshed: boolean) {
  if (!source?.state || !page?.state) return false
  const hash = window.location.hash.replace(/^#\/?/, '')
  const state = page.state
  if (destination.kind === 'resume') {
    if (state.activeViewId !== 'home' || (hash && hash !== 'home') ||
        state.activeProjectId !== source.state.activeProjectId || state.activeThreadId !== source.state.activeThreadId ||
        state.activeTabId !== source.state.activeTabId) return false
    if (state.activeTabId) return page.id === 'agentos.page.runtime' && shown('[data-testid="runtime-workspace"]')
    if (state.activeThreadId) return page.id === 'agentos.page.chat' && shown('#panel-home')
    return page.id === 'agentos.page.home' && homeVisible()
  }
  if (destination.kind === 'home') {
    if (state.activeProjectId !== destination.projectId || state.activeThreadId !== destination.threadId ||
      state.activeTabId || state.activeViewId !== 'home' || (hash && hash !== 'home')) return false
    if (destination.threadId) return page.id === 'agentos.page.chat' && shown('#panel-home')
    return page.id === 'agentos.page.home' && !document.querySelector('.app-main[data-project-subpage]') && homeVisible()
  }
  if (state.activeProjectId !== source.state.activeProjectId || state.activeThreadId !== source.state.activeThreadId) return false
  if (destination.kind === 'settings') {
    const { category } = destination
    return state.activeViewId === 'settings' && state.settingsCategory === category &&
      hash === 'settings/' + category && page.id === 'agentos.page.settings.' + category &&
      !!document.querySelector('.app-sidebar [data-settings-category="' + category + '"].is-active') && shown(panels[category])
  }
  if (destination.kind === 'view') {
    const { view } = destination
    return state.activeViewId === view && page.id === 'agentos.page.' + view && hash === view && shown(views[view])
  }
  if (page.id !== source.id || state.activeTabId !== source.state.activeTabId) return false
  switch (destination.kind) {
    case 'search': {
      const box = document.querySelector<HTMLInputElement>('#app-search-input')
      return !!box && shown('.app-search-panel[data-search-scope="' + destination.scope + '"]') &&
        (destination.query === undefined || box.value === destination.query)
    }
    case 'sidebar': {
      const shell = document.querySelector('#app-shell')
      const sidebar = document.querySelector('#app-shell .app-sidebar')
      return !!shell && !!sidebar && shell.classList.contains('is-sidebar-collapsed') === destination.collapsed &&
        getComputedStyle(sidebar).opacity === (destination.collapsed ? '0' : '1') &&
        (sidebar.getBoundingClientRect().width === 0) === destination.collapsed
    }
    case 'files': {
      const panel = document.querySelector('#app-file-panel')
      const files = document.querySelector('#workspace-side-panel-files')
      if (!panel || !files) return false
      if (!destination.open) return panel.getAttribute('aria-hidden') === 'true' || files.hasAttribute('hidden')
      return panel.getAttribute('aria-hidden') === 'false' && shown('#workspace-side-panel-files') &&
        !!panel.querySelector('[data-testid="drawer-files"][aria-selected="true"]')
    }
    case 'status':
      return shown('#agent-status-panel') && shown('.agent-status-panel__overview') && (!destination.refresh || refreshed)
  }
}

// Execute exactly once. Lazy settings routes, state updates and panel transitions
// are read back from the mounted host, never inferred from the event delivery.
export async function navigateAndVerify({
  destination, readPage, execute, t, message, signal, timeoutMs = 2500,
}: Navigation): Promise<ActionExecutionResult> {
  const source = readPage()
  if (!source?.state?.activeProjectId || signal?.aborted) {
    return { status: 'rejected', reason: t('multimodal.candidateExpired'), code: 'target_changed' }
  }
  if (destination.kind === 'resume' && !retainsProjectPage(source.state.activeViewId)) {
    return { status: 'rejected', reason: t('multimodal.navigationUnavailable'), code: 'navigationUnavailable' }
  }
  // 已显示的同一首页无需再次选择项目，也不应误报正在编辑。
  const alreadyThere = arrived(destination, source, source, false)
  const blocked = blocker(destination, source.state.activeViewId === 'settings', alreadyThere)
  if (blocked) {
    const reason = blocked === 'navigationEdit' ? t('multimodal.navigationEdit') : t('multimodal.navigationUnavailable')
    return { status: 'rejected', reason, code: blocked }
  }
  if (alreadyThere) return { status: 'unchanged', reason: message }

  const retained = destination.kind === 'resume' && document.querySelector('.project-app-home__web, .project-app-native')
  let refreshed = false
  const deadline = performance.now() + timeoutMs
  execute(() => { refreshed = true })
  while (!signal?.aborted && performance.now() < deadline) {
    if (retained && !retained.isConnected) break
    if (arrived(destination, source, readPage(), refreshed)) return { status: 'changed', message }
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  return { status: 'unverified', reason: t('multimodal.checkOutcome') }
}
