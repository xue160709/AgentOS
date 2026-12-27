import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')

function loadWindowChromeModule() {
  const modulePath = resolve(dirname(fileURLToPath(import.meta.url)), 'window-chrome.ts')
  const source = readFileSync(modulePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: modulePath,
  })
  const module = { exports: {} }
  Function('exports', 'module', 'require', outputText)(module.exports, module, require)
  return module.exports
}


/**
 * `src/style.css` 现在只有 @import；断言样式规则时要看它实际拉进来的那些文件。
 * 随组件懒加载的区域文件（app-search / settings-page）不在这条链上，也不该在这里断言。
 */
function readStylesheet() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src')
  const entry = readFileSync(resolve(root, 'style.css'), 'utf8')
  const imports = [...entry.matchAll(/@import\s+'([^']+)'/g)].map((match) => match[1])
  return imports.map((specifier) => readFileSync(resolve(root, specifier), 'utf8')).join('\n')
}

test('Windows main window uses hidden titlebar overlay chrome', () => {
  const { getMainWindowChromeOptions } = loadWindowChromeModule()

  assert.deepEqual(getMainWindowChromeOptions('win32', false), {
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#f9f9f9',
      symbolColor: '#1f1f1f',
      height: 40,
    },
    autoHideMenuBar: true,
  })
})

test('non-Windows platforms keep platform-specific chrome unchanged', () => {
  const { getMainWindowChromeOptions } = loadWindowChromeModule()

  assert.deepEqual(getMainWindowChromeOptions('darwin', false), {})
  assert.deepEqual(getMainWindowChromeOptions('linux', false), {})
})

test('workspace header is not a global drag region', () => {
  const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/components/AppShellWorkspace.tsx'), 'utf8')

  assert.doesNotMatch(source, /className="app-workspace-header draggable"/)
  assert.match(source, /className="app-workspace-drag-gap draggable"/)
})

test('sidebar chrome keeps stable drag regions without swallowing interactive controls', () => {
  const appShellSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/components/AppShell.tsx'), 'utf8')
  const sidebarSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/components/AppShellSidebar.tsx'), 'utf8')
  const styleSource = readStylesheet()

  assert.match(appShellSource, /isWindows\s*\?\s*' is-platform-win32'/)
  assert.match(styleSource, /\.app-shell\.is-platform-win32\.is-shell-settings\s+\.app-sidebar-scroll\s*\{[^}]*padding-top:\s*calc\(var\(--spacing\) \* 3\)/s)
  assert.doesNotMatch(sidebarSource, /className="app-chrome-toolbar draggable"/)
  assert.match(sidebarSource, /className="app-chrome-toolbar no-drag"/)
  assert.match(sidebarSource, /className=\{`app-sidebar draggable\$\{isSettingsSidebar/)
  assert.ok(
    sidebarSource.indexOf('className="app-chrome-toolbar no-drag"') > sidebarSource.indexOf('</aside>'),
    'app-chrome-toolbar must render after aside.app-sidebar so no-drag wins over the sidebar drag region',
  )
  assert.match(styleSource, /\.app-chrome-toolbar\s*\{[^}]*-webkit-app-region:\s*no-drag/s)
  assert.doesNotMatch(appShellSource, /local-app-only-sidebar|RuntimeOnlySidebar/)
  assert.match(styleSource, /\.draggable \[draggable='true'\][^{]*\{\s*-webkit-app-region:\s*no-drag/s)
})

test('project titlebar is draggable with either sidebar state and leaves collapsed navigation clickable', () => {
  const shell = readStylesheet()
  const project = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/components/project-settings-dialog.css'), 'utf8')
  assert.match(shell, /\.is-sidebar-collapsed \.app-body\s*\{[^}]*--chrome-safe-left:[^;]*var\(--spacing-token-safe-header-left\)[^;]*var\(--width-chrome-toolbar\)/)
  assert.match(project, /:not\(\.is-sidebar-collapsed\) \.project-app-home::before\s*\{[^}]*position: absolute[^}]*height: var\(--height-toolbar-pane\)[^}]*pointer-events: none[^}]*-webkit-app-region: drag/)
  assert.match(project, /\.project-app-home :is\(button, input,[^)]+\)\s*\{[^}]*-webkit-app-region: no-drag/)
  assert.match(project, /\.is-sidebar-collapsed \.app-workspace:has\(\.project-app-home\)::before,[^{]*\{[^}]*flex: 0 0 max\([^}]*-webkit-app-region: drag/)
  assert.match(project, /\.is-sidebar-collapsed \.app-workspace:has\(\.project-app-home\)::before\s*\{[^}]*margin-left: var\(--chrome-safe-left, 0px\)/)
})

test('sidebar menu excludes the entire popup from the native drag region, including project page actions', () => {
  const sidebar = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/components/AppShellSidebar.tsx'), 'utf8')
  const menu = sidebar.indexOf('className="app-sidebar-context-menu"')
  assert.ok(menu > sidebar.indexOf('</aside>'))
  assert.match(sidebar.slice(menu), /item.id.startsWith\('project-'\)/)
  assert.doesNotMatch(sidebar, /runtime-tab-menu-close/)
  assert.match(readStylesheet(), /\.app-sidebar-context-menu\[role="menu"\]\s*\{[^}]*-webkit-app-region:\s*no-drag/s)
})
