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
const desktop = { openVoiceWindow() {}, listRecentChats() {}, collaborate() {}, projectApp() {} }
Function('module', 'exports', 'require', 'window', 'localStorage', outputFiles[0].text)(
  mod, mod.exports, id => id === '@xue160709/omni-ui-react' ? omni : require(id),
  { desktop, botProfiles: {} }, { getItem: key => storage.get(key) ?? null },
)
const { sidebarProjects, projectInterfaceTab, workspaceDestination, buildComposerSuggestions, composerAction, translate } = mod.exports
const { AppShellSidebar, BotWorkspace, I18nProvider, AppSearchModal, SideChat } = mod.exports

const ordinary = { id: 'private', name: '今天', path: '/demo/today', createdAt: 3 }
const plugins = [
  {owner:ordinary.id,key:'page:a',id:'catalog',name:'资料目录',navigation:Array.from({length:23},(_,i)=>({id:'row'+i,label:'条目'+i}))},
  {owner:ordinary.id,key:'page:b',id:'editor',name:'编辑器'},
]
const render = child => renderToStaticMarkup(createElement(I18nProvider, null,
  createElement(omni.MultimodalProvider, null, child)))

test('the rail keeps one shortcut row above chats and projects, without a standalone website section', () => {
  const rail = (projects, pagePlugins=[], pageTarget, personalHome) => {
    const workspace = { projects, threads: [], activeProjectId: projects.at(-1)?.id ?? personalHome?.id ?? '' }
    return render(createElement(BotWorkspace, { enabled: true, workspace },
      createElement(AppShellSidebar, {
        ...workspace, personalHome, pagePlugins, pageTarget, onOpenPage:()=>{}, activeViewId: 'home', projectOrderIds: [], collapsedProjectIds: [], showWorkbench: true,
        projectSkillStates: {}, hiddenSkillPathsByProject: {}, workspaceTabs: [],
      })))
  }
  const empty = rail([], [], undefined, {id:'personal-home:default', path:'/hidden/personal', name:'personal'})
  for (const id of ['project-add', 'memory-nav', 'library-nav', 'btn-footer-settings', 'recent-chats', 'bot-manage']) {
    assert.ok(empty.includes('="' + id + '"'), 'missing in empty workspace: ' + id)
  }
  for (const id of ['btn-sidebar-new-thread', 'personal-chat', 'btn-sidebar-search', 'bot-create-group']) {
    assert.ok(empty.includes('="' + id + '"'), 'missing without projects: ' + id)
  }
  assert.doesNotMatch(empty, /app-project-group|hidden\/personal/)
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
  const order = ['btn-sidebar-voice', 'btn-sidebar-search', 'memory-nav', 'library-nav', 'bot-manage', 'weixin-nav', 'sidebar-chats', 'sidebar-projects', 'recent-chats']
    .map(id => single.indexOf('="' + id + '"'))
  assert.ok(order.every((position, i) => position >= 0 && (!i || position > order[i - 1])))
  const folded = rail([ordinary],plugins)
  assert.match(folded, /data-testid="page-plugin-catalog"[^>]+aria-expanded="false"/)
  for (const markup of [single, folded]) {
    assert.doesNotMatch(markup, /locate-current-project|runtime-new-tab|workbench-add-empty|runtime-tab-menu|工作台/)
    assert.match(markup, /id="sidebar-projects">项目<\/h2><button [^>]*data-testid="project-add"/)
  }
  assert.match(folded, /资料目录<\/span><small>23<\/small>/)
  assert.match(folded, /data-testid="page-plugin-editor"/)
  assert.ok(folded.indexOf('page-plugin-editor') < folded.indexOf('id="sidebar-projects"'))
  assert.doesNotMatch(folded, /page-item-row0/)
  assert.doesNotMatch(rail([ordinary],plugins.map(p=>({...p,disabled:true}))),/page-plugin-/)
  const home = { ...plugins[0], root: '/demo/pages/catalog' }
  const owner = { ...ordinary, space: { showInNavigation: true, allowNewChat: false,
    home: { enabled: true, appId: home.id, root: home.root }, navigation: home.navigation } }
  const withHome = rail([owner], [home, plugins[1]], { page: plugins[1] })
  const section = withHome.match(/<section class="sidebar-pages">(.*?)<\/section>/s)?.[1]
  assert.match(section, /编辑器.*资料目录.*条目22/s)
  assert.doesNotMatch(withHome, /page-plugin-catalog|app-project-group is-active|data-testid="project-new-chat"/)
  assert.match(section, /sidebar-page-row" data-active="true"/)
  assert.equal(withHome.match(/class="app-project-name">资料目录</g)?.length, 1)
  const selectedHome = rail([owner], [home])
  assert.match(selectedHome, /sidebar-pages.*app-project-group is-active.*资料目录/s)
  const unpinned = rail([{ ...owner, space: { ...owner.space, showInNavigation: false } }], [home])
  assert.doesNotMatch(unpinned, /class="sidebar-pages"/)
  assert.match(unpinned, /id="sidebar-projects".*class="app-project-name">今天</s)
  const custom = rail([{ ...ordinary, space: { showInNavigation: true, allowNewChat: false,
    home: { enabled: true, appId: 'sample' }, navigation: [{id:'activity', label:'动态', icon:'chart'}, {id:'files',label:'文档'}] } }])
  assert.match(custom, /动态.*文档/s)
  assert.doesNotMatch(custom, /data-testid="project-new-chat"/)
  assert.match(single, /data-testid="project-new-chat"/)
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

test('page names and historical identifiers do not override project preferences', () => {
  const rows=[ordinary,{...ordinary,id:'legacy',space:{home:{appId:'intelligent.today'}}}]
  const current={...ordinary,id:'visible',space:{showInNavigation:true}}
  const result=sidebarProjects([...rows,current],rows.map(p=>p.id),current.id)
  assert.deepEqual(result.rows,rows)
  assert.deepEqual(result.navigation,[current])
  assert.equal(result.current,current)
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
