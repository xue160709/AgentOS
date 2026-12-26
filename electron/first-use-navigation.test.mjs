import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as omni from '@xue160709/omni-ui-react'

const { outputFiles } = await build({
  stdin: { contents: `
    export { sidebarProjects, projectInterfaceTab, workspaceDestination } from '../src/components/sidebar-navigation'
    export { COLLECTION_ITEMS, collectionAppId } from '../src/project-app/collection'
    export { buildComposerSuggestions, composerAction } from '../src/components/chat/composer-suggestions'
    export { translate, I18nProvider } from '../src/i18n/i18n'
    export { ProjectSettingsDialog } from '../src/components/ProjectSettingsDialog'
    export { AppShellSidebar } from '../src/components/AppShellSidebar'
    export { BotWorkspace } from '../src/components/bots/BotWorkspace'
    export { AppSearchModal } from '../src/components/AppSearchModal'
    export { SideChat } from '../src/components/collaboration/SideChat'
  `, resolveDir: import.meta.dirname },
  format: 'cjs', platform: 'node', packages: 'external', bundle: true, write: false, jsx: 'automatic',
  define: { 'import.meta.env': '{}' }, logOverride: { 'duplicate-object-key': 'silent' },
  loader: { '.css': 'empty' },
  plugins: [{ name: 'sidebar-only', setup(ctx) {
    ctx.onLoad({ filter: /\/WeixinPage\.tsx$/ }, () => ({ contents: 'export const useWeixinVisible = () => true' }))
    ctx.onLoad({ filter: /\/Transcript\.tsx$/ }, () => ({ contents: 'export const Transcript = () => null' }))
  } }],
})
const mod = { exports: {} }
const require = createRequire(import.meta.url)
const storage = new Map()
const desktop = { listRecentChats() {}, collaborate() {}, projectApp() {} }
Function('module', 'exports', 'require', 'window', 'localStorage', outputFiles[0].text)(
  mod, mod.exports, id => id === '@xue160709/omni-ui-react' ? omni : require(id),
  { desktop, botProfiles: {} }, { getItem: key => storage.get(key) ?? null },
)
const { sidebarProjects, projectInterfaceTab, workspaceDestination, COLLECTION_ITEMS, collectionAppId, buildComposerSuggestions, composerAction, translate } = mod.exports
const { AppShellSidebar, BotWorkspace, I18nProvider, AppSearchModal, SideChat } = mod.exports

const ordinary = { id: 'private', name: '今天', path: '/demo/today', createdAt: 3 }
const imported = COLLECTION_ITEMS.map(({ slug, name }, index) => ({
  id: slug, name, createdAt: index + 10, path: '/sample/' + slug,
  space: { home: { appId: collectionAppId(slug), root: '/sample/' + slug + '/.agentos', enabled: true } },
}))

const render = child => renderToStaticMarkup(createElement(I18nProvider, null,
  createElement(omni.MultimodalProvider, null, child)))

test('the rail keeps one shortcut row above chats and projects, without a standalone website section', () => {
  const rail = projects => {
    const workspace = { projects, threads: [], activeProjectId: projects.at(-1).id }
    return render(createElement(BotWorkspace, { enabled: true, workspace },
      createElement(AppShellSidebar, {
        ...workspace, activeViewId: 'home', projectOrderIds: [], collapsedProjectIds: [], showWorkbench: true,
        projectSkillStates: {}, hiddenSkillPathsByProject: {}, workspaceTabs: [],
      })))
  }
  const single = rail([ordinary])
  assert.doesNotMatch(single, /sidebar-collection-toggle/)
  for (const id of ['btn-sidebar-new-thread', 'bot-create-group', 'project-add', 'recent-chats', 'btn-sidebar-search',
    'memory-nav', 'library-nav', 'bot-manage', 'weixin-nav', 'btn-footer-settings']) {
    assert.ok(single.includes('="' + id + '"'), 'missing control ' + id)
  }
  const shortcuts = single.match(/<nav class="sidebar-shortcuts no-drag"[^>]*>(.*?)<\/nav>/s)?.[1]
  assert.equal(shortcuts?.match(/<button /g)?.length, 4)
  assert.doesNotMatch(shortcuts, /btn-sidebar-search/)
  assert.match(single, /class="btn btn-toolbar app-sidebar-search no-drag"[^>]+aria-label=/)
  const order = ['btn-sidebar-search', 'memory-nav', 'library-nav', 'bot-manage', 'weixin-nav', 'sidebar-chats', 'sidebar-projects', 'recent-chats']
    .map(id => single.indexOf('="' + id + '"'))
  assert.ok(order.every((position, i) => position >= 0 && (!i || position > order[i - 1])))
  const folded = rail([ordinary, ...imported])
  assert.match(folded, /data-testid="sidebar-collection-toggle"[^>]+aria-expanded="false"/)
  for (const markup of [single, folded]) {
    assert.doesNotMatch(markup, /locate-current-project|runtime-new-tab|workbench-add-empty|runtime-tab-menu|工作台/)
    assert.match(markup, /id="sidebar-projects">项目<\/h2><button [^>]*data-testid="project-add"/)
  }
  assert.match(folded, /情报中心<\/span><small>23<\/small>/)
  assert.match(folded, /data-project-id="writing"/)
  assert.ok(folded.indexOf('data-project-id="writing"') < folded.indexOf('id="sidebar-projects"'))
  assert.doesNotMatch(folded, /data-project-id="today"/)
  const custom = rail([{ ...ordinary, space: { showInNavigation: true, allowNewChat: false,
    home: { enabled: true, appId: 'sample' }, navigation: [{id:'activity', label:'动态', icon:'chart'}, {id:'files',label:'文档'}] } }])
  assert.match(custom, /动态.*文档/s)
  assert.doesNotMatch(custom, /data-testid="project-new-chat"/)
  assert.match(single, /data-testid="project-new-chat"/)
  storage.set('CodeX-UI-Template-sidebar-collection-expanded-v1', '1')
  const expanded = rail([ordinary, ...imported])
  storage.clear()
  assert.equal(expanded.match(/data-project-id=/g)?.length, 25)
  assert.match(expanded, /class="app-project-group is-active"[^>]*><div [^>]*data-project-id="writing"/)
  assert.match(expanded, /data-project-id="writing"/)
})

test('the search dialog only offers the side-chat destination for an eligible conversation', () => {
  const search = props => render(createElement(AppSearchModal, {
    activeProject: ordinary, projects: [ordinary], threads: [], projectSkills: [], threadRunStates: {},
    initialScope: 'all', initialQuery: 'BTW', ...props,
  }))
  assert.match(search({ onOpenSideChat() {} }), /当前项目入口.*顺便问问/)
  assert.doesNotMatch(search({}), /当前项目入口/)
  assert.doesNotMatch(search({ onOpenSideChat() {}, initialScope: 'files' }), /当前项目入口/)
  assert.match(search({ onOpenProjectInterface() {}, initialQuery: 'Runtime' }), /当前项目入口.*项目界面/)
})

test('side chat explains its context and offers an explicit draft append only after a reply', () => {
  const panel = (quote, turns = []) => render(createElement(SideChat, {
    threadId: 'demo', fields: { question: '', quote }, editor: { current: null }, catalog: { rows: [] }, aside: { turns },
  }))
  const intro = panel('')
  assert.match(intro, /顺便问问.*不打断主任务.*最近 10 条/)
  assert.match(intro, /不用工具/)
  assert.match(panel('selected text'), /首问只附带选中文字/)
  const turn = { id: 'turn', question: 'demo', pick: { backendId: 'codex', anthropicModel: 'sample' } }
  assert.doesNotMatch(panel('', [{ ...turn, state: 'running' }]), /data-testid="btw-add"/)
  assert.match(panel('', [{ ...turn, state: 'done', answer: 'reply' }]),
    /aria-description="追加到主对话草稿末尾，保留原稿，不自动发送。"[^>]+data-testid="btw-add"[^>]*>带回草稿/)
})

test('a single project stays visible, a matching title or unregistered ID does not join the collection', () => {
  const single = sidebarProjects([ordinary], [], ordinary.id, false)
  assert.deepEqual(single.rows, [ordinary])
  assert.equal(single.current, ordinary)
  assert.equal(single.collectionIds.size, 0)
  const other = { ...ordinary, id: 'other', space: { home: { appId: 'intelligent.another' } } }
  const mixed = sidebarProjects([ordinary, other, ...imported], [], 'missing', false)
  assert.equal(mixed.current, undefined)
  assert.deepEqual(mixed.rows, [ordinary, other])
})

test('all reader projects keep their original targets and writing remains independent', () => {
  const projects = [ordinary, ...imported]
  const order = ['today', ordinary.id, 'writing', 'reports']
  const current = imported.find(row => row.id === 'writing')
  assert.equal(sidebarProjects(imported.slice(0, 2), [], 'today').collectionExpanded, true)
  assert.equal(sidebarProjects(projects, order, current.id).collectionExpanded, false)
  const folded = sidebarProjects(projects, order, current.id, false)
  assert.equal(folded.collectionIds.size, 23)
  assert.deepEqual(folded.rows, [ordinary])
  assert.equal(folded.current, current)
  const open = sidebarProjects(projects, order, current.id, true)
  assert.deepEqual(open.navigation, [current])
  assert.deepEqual(open.children.map(item => item.project), imported.slice(0,-1))
  for (const item of open.children) assert.equal(item.id, item.project.id)
  const detached = { ...imported[0], space: { ...imported[0].space, showInNavigation: false } }
  assert.deepEqual(sidebarProjects([detached], [], detached.id).rows, [detached])
  assert.equal(open.current, current)
  assert.equal(projects[0], ordinary)
})

test('interface actions follow the current project and a resumable edit, never imply a saving session can resume', () => {
  const label = (status, phase, canReopen = false) => translate('zh',
    projectInterfaceTab({ status, viewMode: 'runtime', runtimeDevelopment: phase && { phase, canReopen } }))
  assert.equal(label('not_initialized'), '创建项目界面')
  assert.equal(label('ready'), '打开项目界面')
  assert.equal(label('trust_required'), '打开项目界面')
  assert.equal(label('ready', 'live'), '继续修改')
  assert.equal(label('not_initialized', 'needs_attention', true), '继续修改')
  assert.equal(label('ready', 'saving', true), '打开项目界面')
  assert.equal(label('ready', 'closed', true), '打开项目界面')
  assert.equal(projectInterfaceTab({ viewMode: 'overview', status: 'not_initialized', hasExistingInterface: true }), 'runtime.openInterface')
  assert.equal(projectInterfaceTab({ viewMode: 'overview', status: 'ready', hasExistingInterface: false }), 'runtime.createWithAgent')
})

test('both the friendly name and legacy slash command find the same side chat without bypassing eligibility', () => {
  assert.equal(composerAction('/BTW'), 'btw')
  for (const [locale, name] of [['zh', '顺便问问'], ['en', 'side']]) {
    const lookup = (query, aside) => buildComposerSuggestions({ kind: 'slash', query }, null, [], [],
      key => translate(locale, key), { aside }).map(item => item.insertText)
    assert.deepEqual(lookup(name, true), ['/btw '])
    assert.deepEqual(lookup('btw', true), ['/btw '])
    assert.deepEqual(lookup('btw', false), [])
  }
})

test('navigation aliases are exact and available only in the current context and global search', () => {
  for (const alias of [' btw ', 'BTW', '/btw', '顺便问问', '旁聊', 'Side chat']) {
    assert.equal(workspaceDestination(alias, 'all', true, false), 'btw')
    assert.equal(workspaceDestination(alias, 'all', false, true), undefined)
    assert.equal(workspaceDestination(alias, 'messages', true, true), undefined)
  }
  for (const alias of ['Runtime', '运行时', '项目界面', '打开项目界面', 'Project Runtime']) {
    assert.equal(workspaceDestination(alias, 'all', false, true), 'runtime')
    assert.equal(workspaceDestination(alias, 'all', true, false), undefined)
    assert.equal(workspaceDestination(alias, 'files', true, true), undefined)
  }
  assert.equal(workspaceDestination('runtime.ts', 'all', true, true), undefined)
  assert.equal(workspaceDestination('/btw hello', 'all', true, true), undefined)
})

test('settings render the migrated web page as the selected project home', () => {
  const html = render(createElement(mod.exports.ProjectSettingsDialog, {
    project: ordinary, projects: [ordinary], pages: [{ id: 'saved', title: '读书会' }], pageMode: 'web:saved',
  }))
  assert.match(html, /<option value="web:saved" selected="">网页 · 读书会<\/option>/)
  assert.doesNotMatch(html, /工作台/)
})
