// AC-APP-033. Offline Electron, two synthetic projects, a local static workbench and no model.
// node_modules/.bin/electron scripts/verify-project-app-compat.cjs
// For a packaged build use PROJECT_APP_TEST_RESOURCES=<offline .app/Contents/Resources>.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { register } = require('node:module')
const { pathToFileURL } = require('node:url')
const { app, WebContentsView, shell } = require('electron')
const ts = require('typescript')
assert.ok(!process.env.PROJECT_APP_REOPEN && !process.argv.includes('--neon'), 'Fresh offline profiles only')
const { run } = require('./project-app/window.cjs')

const name = '项目应用样例'
const ordinary = '原有项目'
const draft = '保留这一条普通聊天草稿。\n稍后再核对日期，不要发送。'
const marker = '待整理的卡片 · 7'
const heading = '本地网页 · 春季清单'
let folder, original, site
const json = JSON.stringify

// The legacy channel has a module API, no window global. Run its unmodified public caller
// in a scoped project window against the real preload and broker, without exposing new APIs.
function legacyCaller() {
  const source = fs.readFileSync(join(__dirname, '../src/agent-command-channel.ts'), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }}).outputText
  return '(async (projectId) => { const exports = {}; ((exports) => {\n' + code + '\n})(exports);\n' + `
    const { agentCommandChannel, createProjectChatAgentCommandRuntime, sendAgentCommand } = exports
    const proof = { events: [], submitted: false, opened: false }
    const api = {
      async createThread(input) {
        proof.projectId = input.projectId
        proof.source = input.source
        const result = await window.projectChat.createThread(input)
        proof.error = result.error?.code
        return result
      },
      async submitRun() { proof.submitted = true; throw Error('Unexpected submission') }
    }
    const release = agentCommandChannel.configure({projectId,
      runtime: createProjectChatAgentCommandRuntime(api, () => { proof.opened = true })
    })
    const stop = agentCommandChannel.subscribe(e => proof.events.push(e.status))
    try { await sendAgentCommand('仅测试项目范围', {navigation: 'open'}) }
    catch (error) { proof.commandError = error.code }
    finally { stop(); release() }
    return proof
  })`
}

// Electron exposes setVisible but some versions do not expose a visibility getter.
const views = new WeakMap()
const visibility = []
const setVisible = WebContentsView.prototype.setVisible
WebContentsView.prototype.setVisible = function (value) {
  const result = setVisible.call(this, value)
  views.set(this, value)
  if (this.webContents?.getURL().startsWith('agentos-static:')) visibility.push(value)
  return result
}

run(async ({base, home, profile, write, errors}) => {
  register(pathToFileURL(join(__dirname, 'project-app/linked/loader.mjs')))
  app.setPath('appData', home)
  app.setActivationPolicy?.('prohibited')
  app.dock?.hide()
  app.commandLine.appendSwitch('disable-background-networking')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  shell.openExternal = shell.openPath = async () => { errors.push('Unexpected OS navigation'); return '' }
  globalThis.fetch = async () => { throw Error('External network disabled for compatibility check') }
  process.chdir(home)
  for (const key of Object.keys(process.env)) {
    if (/^(?:ANTHROPIC|OPENAI|GEMINI|GOOGLE|CODEX|CLAUDE|AGY|ANTIGRAVITY|DSH|DEEPSEEK|XDG|NPM_CONFIG)_|(?:TOKEN|API_KEY|CREDENTIALS)$/i.test(key)) delete process.env[key]
  }
  Object.assign(process.env, {npm_config_offline:'true', npm_config_audit:'false', npm_config_update_notifier:'false'})
  const root = fs.realpathSync.native(base)
  folder = join(root, 'cards')
  original = join(root, 'notes')
  site = join(root, 'spring')
  const off = {enabled:false, executablePath:join(root,'not-installed'), models:[], defaultModel:''}
  write(join(profile,'desktop-preferences.json'), {locale:'zh', hideDockIcon:true})
  write(join(profile,'agent-backend-settings.json'), {version:1, backends:{
    'claude-code':off, codex:off, 'deepseek-harness':off, antigravity:off,
  }})
  fs.mkdirSync(original)
  fs.writeFileSync(join(original,'note.md'),'本月记录\n')
  fs.mkdirSync(join(folder,'.agentos','client'),{recursive:true})
  write(join(folder,'.agentos','agentos.json'), {api:1,id:'test.compat',name,version:'1.0.0',permissions:[]})
  fs.writeFileSync(join(folder,'.agentos','client','App.tsx'),
    "import {Page, Text} from '@agentos/ui'\nexport default function App() {return <Page title=\"资料整理\"><Text>" + marker + "</Text></Page>}\n")
  fs.mkdirSync(join(site,'node_modules'),{recursive:true})
  write(join(site,'package.json'), {name:'spring',private:true,scripts:{build:'node build.cjs'}})
  fs.writeFileSync(join(site,'.npmrc'),'offline=true\naudit=false\nfund=false\nupdate-notifier=false\n')
  fs.writeFileSync(join(site,'build.cjs'),[
    "const fs = require('node:fs')",
    "fs.mkdirSync('dist',{recursive:true})",
    "fs.appendFileSync('build.log','local\\n')",
    "fs.writeFileSync('dist/index.html'," + json('<!doctype html><meta charset="utf-8"><h1>'+heading+'</h1><p>本机静态预览</p>') + ")",
  ].join('\n'))
}, async ({js, main, BrowserWindow, create, project, fill, click, by, snap, allow, wait, dirs,
           workspace, write, step, output, expectPage, dialogs, pause}) => {
  const proof = []
  const pass = (check, detail) => {
    proof.push({check,detail})
    write(join(output, 'compat.json'), {acceptance:'AC-APP-033', packaged:app.isPackaged, hidden:true,
      models:'disabled', channel:'repository public caller → desktop preload → project broker', proof})
    step('Compatibility', check)
  }
  const visibleSite = () => main.contentView.children.find(view => {
    const wc = view.webContents
    return wc && !wc.isDestroyed() && wc.getURL().startsWith('agentos-static:') &&
      views.get(view) && view.getBounds().width > 50 && view.getBounds().height > 50
  })
  const preview = () => wait(async () => {
    const frame = visibleSite()
    if (!frame) return false
    try { return await frame.webContents.executeJavaScript('document.querySelector("h1")?.textContent') === heading }
    catch { return false }
  }, 'real static preview', 30000)
  const appPage = async () => {
    await expectPage(marker, 30000)
    await wait(() => !visibleSite(), 'native preview detached from app')
    assert.equal(await js('!!document.querySelector("#chat-input")'), false)
  }
  assert.equal((await workspace())?.projects.length ?? 0, 0)
  await create(ordinary,[original],'default')
  const owner = (await workspace()).projects.find(row => row.name === ordinary)
  const created = await js('window.projectChat.createThread(' + json({
    projectId:owner.id, title:'本月整理', source:'user',
  }) + ')')
  assert.equal(created.ok,true,created.error?.message)
  const thread = {id:created.value.threadId}
  await click('.app-thread-select')
  await wait(() => js('!!document.querySelector(".app-thread-select[aria-current=page]")'), 'selected native chat')
  await fill('#chat-input', draft)
  const readDraft = () => js('window.projectChat.composerDraft(' + json({
    projectId:owner.id,request:{op:'read',threadId:thread.id},
  }) + ')')
  await wait(async()=> (await readDraft()).value?.text === draft,'ordinary draft persisted')
  const saved = (await readDraft()).value
  assert.ok(saved.version)
  await snap('01-ordinary-draft')
  pass('ordinary project draft persisted without sending')

  dirs.push(site)
  await click(by('runtime-new-tab'))
  await click(by('runtime-choose-new'))
  await click(by('runtime-trust-confirm'))
  await preview()
  await snap('02-workbench')
  // A hidden macOS child sometimes has no compositor surface. Keep a separate
  // DOM/layout receipt and distinguish that case from a captured screenshot.
  const view = visibleSite()
  const page = await view.webContents.executeJavaScript(`(() => {
    const title = document.querySelector('h1')
    return {heading:title.innerText, width:title.offsetWidth, height:title.offsetHeight,
      scheme:location.protocol, readyState:document.readyState}
  })()`)
  assert.equal(page.heading, heading)
  assert.ok(page.width > 0 && page.height > 0 && page.scheme === 'agentos-static:' && page.readyState === 'complete')
  const staticProof = {...page, bounds:view.getBounds(), screenshot:false}
  try {
    const image = await view.webContents.capturePage(undefined, {stayHidden:true,stayAwake:true})
    if (!image.isEmpty()) {
      fs.writeFileSync(join(output,'02-static.png'), image.toPNG())
      staticProof.screenshot = true
    }
  } catch (error) {
    if (!String(error).includes('display surface not available')) throw error
  }
  assert.equal(fs.readFileSync(join(site,'build.log'),'utf8'),'local\n')
  pass('legacy workbench built a local static page and attached the native view',staticProof)

  const settings = by('project-settings')
  const cancel = settings + ' footer button[data-mm-label="取消"]'
  const originalTab = await js('document.querySelector(".runtime-tab-row.is-active [data-runtime-tab-id]").dataset.runtimeTabId')
  await click(by('project-add'))
  await wait(() => js('document.querySelector(' + json(settings) + ')?.open'), 'project dialog opened')
  await wait(() => !visibleSite(), 'project dialog hides workbench preview')
  await snap('02-add-project')
  assert.equal(Boolean(visibleSite()),false,'Workbench preview covers the project dialog')
  pass('opening Add Project hides the workbench view')
  await click(cancel)
  await wait(() => js('!document.querySelector(' + json(settings) + ')'), 'project dialog closed')
  await preview()
  assert.equal(await js('document.querySelector(".runtime-tab-row.is-active [data-runtime-tab-id]").dataset.runtimeTabId'),originalTab)
  assert.equal((await workspace()).projects.length,1)
  assert.equal(fs.readFileSync(join(site,'build.log'),'utf8'),'local\n')
  pass('cancelling Add Project restores the original workbench tab without rebuilding')
  visibility.length = 0
  allow('允许此版本',folder)
  await create(name,[folder],'import',folder)
  await expectPage(marker,30000)
  await pause(800)
  // Defer this assertion so a stale workbench view cannot hide the independent
  // scope and draft results in the same report.
  const staleAfterImport = Boolean(visibleSite())
  write(join(output,'import-visibility.json'),{staleAfterImport, visibility:visibility.slice(),
    ...(staleAfterImport && {bounds:visibleSite().getBounds()})})
  step('Workbench visible after importing a project app',staleAfterImport,visibility.slice())
  await snap('03-project-app')
  await click('[data-runtime-tab-id]')
  await preview()
  assert.equal(await js('!!document.querySelector(".project-app-native:not([hidden])")'),false)
  await project(name)
  await appPage()
  assert.equal(fs.readFileSync(join(site,'build.log'),'utf8'),'local\n')
  assert.equal(dialogs.length,1)
  pass('selecting the existing app and workbench through the sidebar, no extra build or grant')

  const before = await workspace()
  const other = before.projects.find(row => row.name === name)
  assert.ok(other && other.id !== owner.id)
  const opened = await js('window.projectChat.openProjectWindow(' + json(owner.id) + ')')
  assert.equal(opened.ok,true,opened.error?.message)
  const popup = () => BrowserWindow.getAllWindows().find(w => w !== main && w.webContents.getURL().includes('window-kind=project-chat'))
  await wait(() => popup() && js('!!document.querySelector("#chat-input")',popup()),'project-scoped chat window')
  const child = popup()
  const active = await js('window.projectChat.getSnapshot(' + json(owner.id) + ')',child)
  assert.equal(active.ok,true)
  const result = await js(legacyCaller()+'('+json(other.id)+')',child)
  assert.deepEqual(result, {events:['creating','failed'], submitted:false, opened:false, projectId:other.id,
    source:'app-command', error:'sender-not-authorized', commandError:'thread_creation_failed'})
  assert.deepEqual((await workspace()).threads.map(t=>t.id), before.threads.map(t=>t.id))
  await snap('04-project-window', child)
  child.close()
  await wait(() => !popup(), 'project window closed')
  pass('legacy command channel denied another existing project before submission',result)

  await project(ordinary)
  await click('.app-thread-select')
  await wait(() => js('document.querySelector("#chat-input")?.value === '+json(draft)), 'ordinary draft restored')
  assert.deepEqual((await readDraft()).value, saved)
  assert.equal((await workspace()).threads.find(row => row.id === thread.id).chatState.items.length,0)
  assert.equal(fs.readFileSync(join(original,'note.md'),'utf8'),'本月记录\n')
  assert.equal(BrowserWindow.getAllWindows().some(w => w.isVisible()),false)
  await snap('05-draft-restored')
  pass('same ordinary draft version and text restored, transcript empty and source untouched')
  assert.equal(staleAfterImport,false,'A native workbench preview still covers the imported app')
  pass('importing an app directly from the workbench hides its native preview')
})
