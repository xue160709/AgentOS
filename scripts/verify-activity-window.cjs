// Run with electron after vite build. Uses the production main, preload, renderer and worker.
// The only writable app profile and CLI home are private temporary folders.
const { app, BrowserWindow, globalShortcut, nativeTheme, protocol, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const os = require('node:os')
const assert = require('node:assert/strict')
const { setTimeout: pause } = require('node:timers/promises')
const { createFixture, write } = require('./activity-fixtures.cjs')
const root = path.resolve(__dirname, '..')
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-activity-window-')))
const out = process.env.ACTIVITY_EVIDENCE || path.join(tmp, 'out')
const profile = path.join(tmp, 'profile')
const home = path.join(tmp, 'home')
for (const dir of [out, profile, home]) fs.mkdirSync(dir, { recursive: true })
console.log('Evidence', out)
const legacy = process.argv.includes('--legacy')
const linked = legacy || process.argv.includes('--linked')
const checkEffort = process.argv.includes('--effort')
const checkComposer = process.argv.includes('--composer')
const input = process.env.ACTIVITY_SAMPLES
if (input) fs.cpSync(path.join(input, 'home'), home, { recursive: true })
const records = checkEffort
  ? []
  : input
    ? JSON.parse(fs.readFileSync(path.join(input, 'records.json'), 'utf8'))
    : createFixture(home)
const now = Date.now(),
  project = path.join(home, '示例项目')
fs.mkdirSync(project, { recursive: true })
const msg = (id, role, content) => ({ id, type: 'message', role, status: 'done', content })
const threads = [
  {
    id: 'home',
    projectId: 'p1',
    title: '工作区对话',
    createdAt: now,
    updatedAt: now,
    chatState: {
      model: 'sonnet',
      items: [msg('user-home', 'user', '这是项目中的对话。'), msg('assistant-home', 'assistant', '这条对话可以继续。')],
    },
  },
]
if (linked) {
  for (const { receipt: r, second, title, time, items } of records) {
    if (!items) throw new Error('Linked replay needs protocol data')
    const history = legacy ? items.filter((item) => item.type !== 'subagent') : items.slice()
    if (second) history.push(msg('user-2', 'user', '确认续聊'), msg(second.assistantId, 'assistant', 'OK-27'))
    threads.push({
      id: r.threadId,
      projectId: 'p1',
      title,
      createdAt: time,
      updatedAt: time,
      chatState: {
        model: r.model || r.tool,
        modelPick: { backendId: r.tool, providerId: r.tool, anthropicModel: r.model || r.tool },
        sessionId: r.session,
        sessionBackendId: r.tool,
        items: history,
      },
    })
  }
  if (!legacy)
    write(
      path.join(profile, 'token-receipts.jsonl'),
      records
        .flatMap((r) => [r.receipt, r.second].filter(Boolean))
        .map((r) => JSON.stringify(r))
        .join('\n') + '\n',
    )
}
const effortCases = [
  ['claude-code', 'sonnet', 'high', ['low', 'medium', 'high', 'xhigh']],
  ['codex', 'gpt-5.6-luna', 'max', ['low', 'medium', 'high', 'xhigh', 'max']],
  ['deepseek-harness', 'deepseek-flash', 'off', ['off', 'low', 'high', 'max']],
  ['antigravity', 'gemini-4-neon-high', 'medium', ['low', 'medium', 'high', 'xhigh']],
]
if (checkEffort) {
  const backends = {}
  for (const [tool, model, , levels] of effortCases) {
    const models = tool === 'antigravity' ? levels.map((l) => 'gemini-4-neon-' + l) : [model]
    backends[tool] = { enabled: true, models, defaultModel: model, executablePath: '' }
    const modelPick = {
      backendId: tool,
      providerId: tool === 'claude-code' ? '@claude-code' : tool,
      anthropicModel: model,
    }
    threads.push({
      ...threads[0],
      id: 'ui-' + tool,
      title: '强度测试 ' + tool,
      chatState: {
        model,
        modelPick,
        sessionBackendId: tool,
        sessionId: 'native-' + tool,
        items: [msg('user-first', 'user', '核对已有对话'), msg('assistant-first', 'assistant', '保留已有上下文。')],
      },
    })
  }
  const runtimeDevelopmentThreads = threads.slice(1).map(({ projectId, ...t }) => ({
    ...t,
    id: 'runtime-' + t.id,
    title: 'PRIVATE ' + t.title,
    purpose: 'runtime-development',
    runtimeScopeId: 'project:' + projectId,
    runtimeOwner: { kind: 'project', projectId },
    creationSource: { kind: 'user' },
    chatState: { ...t.chatState, cwd: project, sessionId: 'runtime-' + t.chatState.sessionId },
  }))
  write(
    path.join(profile, 'runtime-development-workspace.json'),
    JSON.stringify({ schemaVersion: 1, runtimeThreadRevision: 1, savedAt: now, runtimeDevelopmentThreads }),
  )
  write(path.join(profile, 'agent-backend-settings.json'), JSON.stringify({ version: 1, backends }))
  write(
    path.join(home, '.codex', 'models_cache.json'),
    JSON.stringify({
      models: [{ slug: 'gpt-5.6-luna', supported_reasoning_levels: effortCases[1][3].map((effort) => ({ effort })) }],
    }),
  )
}
const workspace = {
  activeProjectId: 'p1',
  activeThreadId: 'home',
  projects: [{ id: 'p1', name: '示例项目', path: project, createdAt: now, updatedAt: now }],
  threads,
  sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['p1'] },
}
if (checkComposer) {
  const active = { backendId:'codex',providerId:'codex',anthropicModel:'gpt-5.6-luna' }
  write(path.join(profile,'agent-backend-settings.json'), JSON.stringify({version:1,backends:{
    codex:{enabled:true,models:[active.anthropicModel],defaultModel:active.anthropicModel,executablePath:''},
  }}))
  Object.assign(threads[0].chatState,{model:active.anthropicModel,modelPick:active})
  const other = path.join(home, '设计项目')
  fs.mkdirSync(other, { recursive: true })
  workspace.projects.push({id:'p2',name:'设计项目',path:other,createdAt:now,updatedAt:now})
  workspace.sidebarPrefs.projectOrderIds.push('p2')
  for (const [id, projectId, title, detail] of [
    ['local','p1','输入框调研','这一条属于当前项目。'],
    ['foreign','p2','设计评审记录','对齐输入框的权限设置。核对标记 UI7826。'],
  ]) {
    threads.push({id,projectId,title,createdAt:now-500,updatedAt:now-500,chatState:{
      model:'gpt-5.6-luna',modelPick:{backendId:'codex',providerId:'codex',anthropicModel:'gpt-5.6-luna'},
      items:[msg(id+'-q','user','请看一下草图。'),msg(id+'-a','assistant',detail)],
    }})
  }
  write(path.join(project,'src','Input.tsx'),'export const sample = "local-file-512"')
  write(path.join(other,'outside.txt'),'SHOULD-NOT-BE-READ')
  fs.symlinkSync(path.join(other,'outside.txt'),path.join(project,'outside-link.txt'))
}
write(path.join(profile, 'chat-workspace.json'), JSON.stringify(workspace))
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.setPath('home', home)
process.env.HOME = home
for (const key of ['AGENTOS_HOME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'DSH_HOME', 'VITE_DEV_SERVER_URL']) delete process.env[key]
app.commandLine.appendSwitch('disable-background-networking')
// electron 脚本入口需要在异步加载生产 ESM 之前同步注册协议。
const privileged = [
  {
    scheme: 'agentos-static',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true },
  },
  { scheme: 'agentos', privileges: { standard: true, secure: true } },
]
protocol.registerSchemesAsPrivileged(privileged)
protocol.registerSchemesAsPrivileged = (schemes) => assert.deepEqual(schemes, privileged)
app.setAsDefaultProtocolClient = () => false
app.setLoginItemSettings = () => {}
globalShortcut.register = () => false
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) =>
    cb({ cancel: true }),
  )
})
let win
const errors = []
app.on('browser-window-created', (_, w) => {
  w.webContents.on('console-message', (_e, l, m) => {
    if (l >= 3) errors.push(m.slice(0, 185))
  })
})
const js = (source) => win.webContents.executeJavaScript(source, true)
const spin = async (check, label, ms = 16000) => {
  const until = Date.now() + ms
  do {
    if (await check()) return
    await pause(70)
  } while (Date.now() < until)
  throw new Error('Timed out: ' + label)
}
const q = (s) => 'document.querySelector(' + JSON.stringify(s) + ')'
const all = (s) => '[...document.querySelectorAll(' + JSON.stringify(s) + ')]'
const wait = (code, label = code) => spin(() => js(code), label)
const click = async (s) => {
  await wait('!!' + q(s))
  await js(q(s) + '.click()')
  await pause(95)
}
const snap = async (name) => {
  await pause(180)
  const image = await win.webContents.capturePage()
  write(path.join(out, name + '.png'), image.toPNG())
  if (checkComposer && name.startsWith('composer-')) {
    // Capture the actual controls at the display's pixel density, without the
    // surrounding sidebar or synthetic history distracting from the evidence.
    const bounds = await js(`(() => {
      const dialog = document.querySelector('.composer-reference-dialog[open]')
      const nodes = dialog ? [dialog] : Array.from(document.querySelectorAll(
        '#chat-form, .composer-autocomplete-popover, .composer-mode-popover, .composer-model-popover, .composer-add-menu:popover-open'))
      const rects = nodes.map(el => el.getBoundingClientRect()).filter(box => box.width && box.height)
      if (!rects.length) return null
      const x = Math.max(0, Math.floor(Math.min(...rects.map(box => box.left))) - 16)
      const y = Math.max(0, Math.floor(Math.min(...rects.map(box => box.top))) - 16)
      const right = Math.min(innerWidth, Math.ceil(Math.max(...rects.map(box => box.right))) + 16)
      const bottom = Math.min(innerHeight, Math.ceil(Math.max(...rects.map(box => box.bottom))) + 16)
      return { x, y, width: right - x, height: bottom - y }
    })()`)
    assert.ok(bounds, 'composer evidence missing')
    const detail = await win.webContents.capturePage(bounds)
    write(path.join(out, name + '-detail.png'), detail.toPNG())
  }
}
const recent = '.recent-chats',
  row = '.recent-row'
const reader = linked ? '.chat-page.has-messages:not([hidden])' : '.recent-reader'
const panel = reader + ' .agent-pane'
const tokens = (n) => n.toLocaleString('en-US')
async function ready() {
  const expected = checkComposer ? 7 : 5
  await wait(all(row) + '.length===' + expected + ' && !' + q(recent + ' [role="status"]'), expected + ' main conversations, no child')
  assert.equal(await js(q('.app-project-list') + '.lastElementChild.matches(".recent-chats")'), true)
  assert.equal(await js(q(recent) + '.innerText.includes("PRIVATE")'), false)
  assert.equal(await js(all(row) + '.every(el=>!el.innerText.includes("MINT-83"))'), true)
}
async function select(index) {
  const record = records[index]
  const value = record.title
  const tool = ['Claude Code', 'Codex', 'DeepSeek Harness', 'Antigravity'][index]
  const known =
    all(row) +
    '.filter(el=>el.querySelector("small").textContent.startsWith(' +
    JSON.stringify(tool) +
    ') && el.querySelector("span").textContent===' +
    JSON.stringify(value) +
    ')'
  assert.equal(await js(known + '.length'), 1)
  await js(known + '[0].click()')
  await wait(
    all(reader + ' article.chat-message--assistant') +
      '.some(el=>el.innerText.includes("AQUA-47")&&!el.innerText.includes("MINT-83"))',
    'isolated parent reply',
  )
  const number = reader + (linked ? ' .chat-token-total .token-number' : ' .recent-meta .token-number')
  await wait(
    q(number) + '?.textContent.startsWith(' + JSON.stringify(tokens(record.total)) + ')',
    'chat token total ' + record.receipt.tool,
  )
  const original = record.receipt.samples.reduce((n, s) => n + s.counts.total, 0)
  const expected = record.second ? [original, record.total - original] : [record.total]
  if (record.second)
    await wait(
      all(reader + ' article.chat-message--assistant') + '.some(el=>el.innerText.includes("OK-27"))',
      'second response',
    )
  assert.deepEqual(
    await js(all(reader + ' article.chat-message--assistant .token-number') + '.map(el=>el.textContent.split(" ")[0])'),
    expected.map(tokens),
  )
  await wait(all(reader + ' .agent-group__item') + '.length===1', 'one child in chat')
  await click(reader + ' .agent-group__item')
  await wait(q(panel) + '?.innerText.includes("MINT-83")', 'subagent reply')
  await js(all(panel + ' .tool-row:not([open]) summary') + '.forEach(el=>el.click())')
  await wait(
    all(panel + ' [data-testid=tool-output]') + '.some(el=>el.innerText.includes("MINT-83"))',
    'subagent tool output',
  )
  assert.equal(await js(q(panel) + '.scrollWidth<=' + q(panel) + '.clientWidth+1'), true)
  if (!linked) assert.equal(await js(q(reader + ' .chat-composer-wrap') + '===null'), true)
  await snap(record.receipt.tool)
  await click(panel + ' .agent-pane__close')
}
// Production main + both actual preload profiles, real local index, no prompt sent to a provider.
async function composerCheck() {
  const input = async text => {
    await wait('!!'+q('#chat-input:enabled'))
    await js('(()=>{const el=document.querySelector("#chat-input");el.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,'+
      JSON.stringify(text)+');el.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await pause(200)
  }
  const choices = all('.composer-autocomplete-option')
  const item = title => choices+'.find(el=>el.textContent.includes('+JSON.stringify(title)+'))'
  const choose = async title => {
    await wait('!!'+item(title),'composer option '+title)
    await js(item(title)+'.click()')
    await pause(150)
  }
  const text = selector => q(selector)+'?.innerText'
  const pre = '.composer-reference-dialog pre'
  await input('')
  await click('.composer-add')
  await wait('!!'+q('.composer-add-menu:popover-open'),'add menu')
  await snap('composer-add')
  await click('.composer-add')
  await wait('!'+q('.composer-add-menu:popover-open'),'close add menu')
  await click('#composer-model-trigger')
  await wait('!!'+q('.composer-model-popover'),'grouped model picker')
  await snap('composer-model')
  await click('#composer-model-trigger')
  await input('@')
  await wait('!!'+item('输入框调研')+' && !!'+item('设计评审记录'),'two projects')
  assert.ok(!await js('!!'+item('CHILD-PRIVATE')))
  await snap('composer-mentions')
  await input('请参考@UI7826')
  await choose('设计评审记录')
  await wait(text(pre)+'?.includes("UI7826")','selected excerpt')
  assert.ok(!await js(text(pre)+'.includes("请看一下草图")'))
  await snap('composer-reference')
  await click('.composer-reference-dialog .btn-primary')
  assert.equal(await js(q('#chat-input')+'.value'),'请参考')
  await input('请参考 @file:Input.tsx')
  await choose('src/Input.tsx')
  await wait(all('.composer-attachment')+'.length===2','source file chip')
  await js(all('button.composer-attachment__copy')+'[1].click()')
  await wait(text(pre)+'?.includes("local-file-512")','real file content')
  await click('.composer-reference-dialog .btn-ghost')
  assert.equal(await js(all('button.composer-attachment__copy') + '.every(el=>[...el.children].every(child=>child.getBoundingClientRect().right<=el.nextElementSibling.getBoundingClientRect().left))'), true)
  await snap('composer-attachments')
  await input('@file:outside-link')
  await choose('outside-link.txt')
  await wait('!!'+q('.composer-notices'),'link rejected')
  assert.equal(await js(all('.composer-attachment')+'.length'),2)
  assert.ok(!await js('document.body.innerText.includes("SHOULD-NOT-BE-READ")'))
  await input('@chat:检查导入流程')
  await choose('检查导入流程')
  await wait('!!'+q(pre),'native CLI history')
  assert.ok(!await js(text(pre)+'.includes("MINT-83")'))
  await click('.composer-reference-dialog .btn-ghost')
  await input('/')
  await snap('composer-commands')
  assert.ok(await js(choices+'.length<=7 && '+choices+'.length>0'))
  await input('')
  await click('.composer-mode-button')
  await wait(all('.composer-mode-option')+'.length===3')
  await snap('composer-permissions')
  await click('.composer-advanced')
  await wait(all('.composer-mode-option')+'.length===5')
  await click('.composer-mode-option[data-mode=plan]')
  await wait(q('.composer-mode-button')+'.dataset.permission==="plan"','permission applied')
  await input('/btw 这轮需要确认哪些变更？')
  await click('#btn-send')
  const side = '[data-testid=btw-input]'
  await wait(q(side)+'?.value==="这轮需要确认哪些变更？"','side-chat question prefill')
  assert.equal(await js(q('#chat-input')+'.value'),'')
  assert.equal(await js(all('.composer-attachment')+'.length'),2)
  await input('/btw 再列出测试。')
  await click('#btn-send')
  await wait(q(side)+'?.value==="这轮需要确认哪些变更？\\n再列出测试。"','preserve previous side draft')
  await click('[data-testid=open-btw]')
  const opened=await js('window.projectChat.openProjectWindow("p1")')
  assert.ok(opened.ok,opened.error?.message)
  await spin(()=>!!(win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('window-kind=project-chat'))),'project window')
  await wait('!!'+q('#chat-input:enabled'),'project input')
  assert.ok(!await js('!!window.desktop'))
  await input('@chat:')
  await wait(choices+'.some(el=>el.dataset.kind==="chat")','project history')
  assert.ok(!await js('!!'+item('设计评审记录')+' || !!'+item('检查导入流程')))
  await input('@file:Input.tsx')
  await choose('src/Input.tsx')
  await wait(all('.composer-attachment')+'.length===1','scoped file chip')
  await snap('composer-project')
  const report={ asideDraft:true, crossProject:true, indexedBody:true, native:true, file:true, externalSymlinkRejected:true, scopedWindow:true, errors }
  console.log(JSON.stringify(report))
  write(path.join(out,'report.json'),JSON.stringify(report,null,2))
  assert.deepEqual(errors,[])
}

async function effortCheck() {
  const picker = '[data-testid=composer-effort]'
  const showModels = async tool => {
    const button = '#composer-model-trigger'
    await wait(q(button) + '?.dataset.backend===' + JSON.stringify(tool) + ' && !' + q(button) + '.disabled', 'selected ' + tool)
    if (!await js('!!' + q('.composer-backend select'))) await click(button)
    await wait(q('.composer-backend select') + '?.value===' + JSON.stringify(tool), 'tool picker ' + tool)
  }
  const clickTool = async (tool) => {
    const find = all(row) + '.find(el=>el.querySelector("span").innerText===' + JSON.stringify('强度测试 ' + tool) + ')'
    await wait('!!' + find)
    await js(find + '.click()')
    await showModels(tool)
    await wait(
      '!!' +
        q(picker) +
        ' && !' +
        q(picker) +
        '.disabled && ' +
        q('#workspace-title') +
        '?.textContent.includes(' +
        JSON.stringify(tool) +
        ')',
      'effort picker for ' + tool,
    )
  }
  const choose = async (tool, value) => {
    await js(
      '(()=>{const el=' +
        q(picker) +
        ';el.value=' +
        JSON.stringify(value) +
        ';el.dispatchEvent(new Event("change",{bubbles:true}))})()',
    )
    await pause(120)
    await showModels(tool)
    await wait(
      q(picker) + '?.value===' + JSON.stringify(value) + ' && !' + q(picker) + '.disabled',
      'effort changed ' + tool,
    )
    await wait(
      'window.desktop.getChatWorkspace().then(s=>{const t=s.threads.find(t=>t.id===' +
        JSON.stringify('ui-' + tool) +
        ').chatState;return (t.modelPick.reasoningEffort||"")===' +
        JSON.stringify(value) +
        '&&t.sessionId===' +
        JSON.stringify('native-' + tool) +
        '})',
      'effort on disk and intact session ' + tool,
    )
  }
  for (const [tool, , value, options] of effortCases) {
    await clickTool(tool)
    assert.deepEqual(await js('[...' + q(picker) + '.options].map(o=>o.value)'), ['', ...options])
    await choose(tool, value)
    await snap('effort-' + tool)
  }
  win.webContents.reload()
  await spin(() => !win.webContents.isLoading(), 'reload')
  await ready()
  win.setContentSize(860, 720)
  for (const [tool, , value] of effortCases) {
    await clickTool(tool)
    assert.equal(await js(q(picker) + '.value'), value)
    await choose(tool, '')
    assert.equal(
      await js(
        'document.querySelector(".composer-footer").scrollWidth <= document.querySelector(".composer-footer").clientWidth+1',
      ),
      true,
    )
  }
  const main = win
  const opened = await js('window.desktop.openRuntimeDevelopmentThread("runtime-ui-claude-code")')
  assert.equal(opened.ok, true, opened.error?.message)
  await spin(
    () =>
      !!(win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('window-kind=runtime-development'),
      )),
    'Runtime window',
  )
  const threadPicker = '.chat-window__thread-picker select'
  const setSelect = (selector, value) =>
    js(
      '(()=>{const el=' +
        q(selector) +
        ';el.value=' +
        JSON.stringify(value) +
        ';el.dispatchEvent(new Event("change",{bubbles:true}))})()',
    )
  await wait(q(threadPicker) + '?.options.length===5', 'Runtime thread picker')
  assert.equal(await js('!!window.desktop?.listRecentChats'), false)
  for (const [tool, , value, options] of effortCases) {
    const id = 'runtime-ui-' + tool
    await setSelect(threadPicker, id)
    await showModels(tool)
    await wait(
      q(threadPicker) +
        '.value===' +
        JSON.stringify(id) +
        ' && !!' +
        q(picker) +
        ' && !' +
        q(picker) +
        '.disabled && ' +
        q('.composer-backend select') +
        '.value===' +
        JSON.stringify(tool),
      'Runtime effort picker ' + tool,
    )
    assert.deepEqual(await js('[...' + q(picker) + '.options].map(o=>o.value)'), ['', ...options])
    await setSelect(picker, value)
    await wait(
      'window.runtimeChat.getSnapshot().then(r=>r.value?.threads.find(t=>t.id===' +
        JSON.stringify(id) +
        ')?.chatState.modelPick?.reasoningEffort===' +
        JSON.stringify(value) +
        ')',
      'Runtime saved ' + tool,
    )
    await showModels(tool)
    await wait(
      q(picker) + '?.value===' + JSON.stringify(value) + ' && !' + q(picker) + '.disabled',
      'Runtime rendered ' + tool,
    )
    await snap('runtime-' + tool)
  }
  win.webContents.reload()
  await spin(() => !win.webContents.isLoading(), 'Runtime reload')
  await wait(q(threadPicker) + '?.options.length===5', 'Runtime reloaded')
  for (const [tool, , value] of effortCases) {
    await setSelect(threadPicker, 'runtime-ui-' + tool)
    await showModels(tool)
    await wait(
      q(picker) +
        '?.value===' +
        JSON.stringify(value) +
        ' && ' +
        q('.composer-backend select') +
        '.value===' +
        JSON.stringify(tool),
      'Runtime retained ' + tool,
    )
  }
  await setSelect(threadPicker, 'runtime-ui-claude-code')
  await showModels('claude-code')
  await wait(q(picker) + '?.value==="high" && !' + q('#composer-model-trigger') + '.disabled', 'previous Claude effort')
  const pickAlias = (name) =>
    all('.composer-model-option') + '.find(o=>o.innerText.toLowerCase().includes(' + JSON.stringify(name) + '))'
  await wait('!!' + pickAlias('haiku'), 'alternate model')
  await js(pickAlias('haiku') + '.click()')
  await wait(
    'window.runtimeChat.getSnapshot().then(r=>{const pick=r.value?.threads.find(t=>t.id==="runtime-ui-claude-code")?.chatState.modelPick;return pick?.anthropicModel==="haiku"&&!pick.reasoningEffort})',
    'effort cleared when switching models',
  )
  await showModels('claude-code')
  await wait('!' + q(picker), 'no effort offered for Haiku')
  await click('.chat-window__new-thread')
  await wait(q(threadPicker) + '.value==="" && !' + q('#composer-model-trigger') + '?.disabled', 'new Runtime thread')
  await click('#composer-model-trigger')
  await setSelect('.composer-backend select', 'codex')
  await wait(
    q('.composer-backend select') + '.value==="codex" && !' + q('#composer-model-trigger') + '.disabled',
    'Codex ready',
  )
  await showModels('codex')
  await wait('!!' + pickAlias('gpt-5.6-luna'), 'choose new thread model')
  await js(pickAlias('gpt-5.6-luna') + '.click()')
  await pause(120)
  await showModels('codex')
  await wait(
    q(picker) + '?.value==="" && !' + q(picker) + '.disabled',
    'new thread did not inherit the previous selection',
  )
  await setSelect(picker, 'low')
  await pause(120)
  await showModels('codex')
  await wait(q(picker) + '?.value==="low"', 'effort set on new Runtime thread')
  // 主窗口不能从最近或搜索侧漏专用 Runtime 线程。
  win = main
  await ready()
  const report = {
    efforts: effortCases.map(([tool, , level]) => [tool, level]),
    reopen: true,
    reset: true,
    runtimeReopen: true,
    switchClears: true,
    draftEffort: true,
    runtimeIsolated: true,
    errors,
  }
  write(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
  assert.equal(errors.length, 0)
}
async function run() {
  await import(pathToFileURL(path.join(root, 'dist-electron', 'main.js')).href)
  await spin(
    () =>
      Boolean(
        (win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().split('#')[0].endsWith('/dist/index.html'),
        )),
      ),
    'main window',
  )
  win.setContentSize(1210, 825)
  nativeTheme.themeSource = 'light'
  await ready()
  if (checkEffort) return effortCheck()
  if (checkComposer) return composerCheck()
  await snap('recent')
  if (!linked) {
    const openTool = (name) =>
      js(all(row) + '.find(el=>el.querySelector("small").textContent.startsWith(' + JSON.stringify(name) + ')).click()')
    await openTool('Claude Code')
    await wait('!!' + q(reader))
    await openTool('Antigravity')
    await wait(
      q(reader + ' .recent-meta') +
        '?.innerText.startsWith("Antigravity") && ' +
        q(reader + ' .token-number') +
        '?.textContent.startsWith(' +
        JSON.stringify(tokens(records[3].total)) +
        ')',
      'latest selection wins',
    )
    await pause(190)
    assert.ok(await js(q(reader + ' .recent-meta') + '.innerText.startsWith("Antigravity")'))
  }
  for (let i = 0; i < records.length; i++) await select(i)
  await js(all(row) + '.find(el=>el.innerText.includes("工作区对话")).click()')
  await wait(
    '!' + q('.recent-reader') + ' && ' + q('.chat-page:not([hidden])') + '?.innerText.includes("这条对话可以继续")',
    'return to original application chat',
  )
  await click(recent + ' .app-sidebar-section-action')
  const filter = (i, v) =>
    js(
      '(()=>{const s=' +
        all('.recent-filters select') +
        '[' +
        i +
        '];s.value=' +
        JSON.stringify(v) +
        ';s.dispatchEvent(new Event("change",{bubbles:true}))})()',
    )
  await filter(0, 'codex')
  await filter(1, 'month')
  await wait(all(row) + '.length===1 && ' + q(row) + '.innerText.includes("Codex")', 'tool and time filters')
  await filter(0, '')
  await js(
    '(()=>{const el=' +
      q(recent + ' input') +
      ';Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"工作区对话");el.dispatchEvent(new Event("input",{bubbles:true}))})()',
  )
  await wait(all(row) + '.length===1 && ' + q(row) + '.innerText.includes("工作区对话")', 'search')
  await click(recent + ' .app-sidebar-section-action')
  await ready()
  await click('#btn-footer-settings')
  const total = records.reduce((sum, r) => sum + r.total, 0)
  const result = q('[data-testid=token-total]')
  await wait(
    result + '?.textContent===' + JSON.stringify(tokens(total)) + '&&!' + q('.usage-section [role=status]'),
    'settings total',
  )
  for (const r of records) {
    const selector = '[data-testid=token-' + r.receipt.tool + '] > span'
    assert.equal(await js(q(selector) + '.textContent'), tokens(r.total))
  }
  async function checkSettingsWidth() {
    const edges = await js(`['.settings-page--models .settings-page-header', '.usage-surface', '.settings-provider-list', '.model-tools'].map(selector => {
      const el = document.querySelector(selector)
      const rect = el.getBoundingClientRect()
      return [rect.left, rect.right, el.scrollWidth - el.clientWidth]
    })`)
    assert.ok(edges.every(([left, right, overflow]) => left === edges[0][0] && right === edges[0][1] && overflow <= 1))
  }
  win.setContentSize(1420, 920)
  await snap('settings')
  await checkSettingsWidth()
  await click('.usage-detail summary')
  for (const p of ['all', 'today', 'month', 'week']) {
    await js(
      '(()=>{const s=' +
        q('.usage-options select') +
        ';s.value="' +
        p +
        '";s.dispatchEvent(new Event("change",{bubbles:true}))})()',
    )
    await wait(
      result + '?.textContent===' + JSON.stringify(tokens(total)) + '&&!' + q('.usage-section [role=status]'),
      'period ' + p,
    )
  }
  nativeTheme.themeSource = 'dark'
  win.setContentSize(920, 780)
  if (await js('!!' + q('.usage-detail:not([open]) summary'))) await click('.usage-detail summary')
  await snap('settings-dark')
  await checkSettingsWidth()
  assert.ok(await js(q('.usage-section') + '.scrollWidth<=' + q('.usage-section') + '.clientWidth+1'))
  assert.ok(await js('window.desktop.readRecentChat("../file").then(()=>false,()=>true)'))
  const foreign = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(root, 'dist-electron', 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  await foreign.loadURL('data:text/html,<title>Isolated</title>')
  assert.ok(
    await foreign.webContents.executeJavaScript(
      '!window.desktop?.listRecentChats || window.desktop.listRecentChats({}).then(()=>false,()=>true)',
    ),
  )
  foreign.destroy()
  win.webContents.reload()
  await spin(() => !win.webContents.isLoading(), 'reload')
  await js('location.hash=""')
  await ready()
  await select(0)
  const report = {
    linked,
    legacy,
    records: records.length,
    turns: records.reduce((n, r) => n + (r.second ? 2 : 1), 0),
    top: 5,
    childRows: 0,
    chatChildren: 4,
    openedAgain: true,
    total,
    scopes: 4,
    foreignDenied: true,
    filters: true,
    rapidNavigation: !linked,
    errors,
  }
  write(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
  assert.equal(errors.length, 0)
}
run()
  .then(() => app.exit(0))
  .catch(async (e) => {
    console.error(e.message, errors.slice(0, 5))
    if (win && !win.isDestroyed()) {
      await snap('failure').catch(() => {})
      console.log(
        await js(
          'JSON.stringify({hash:location.hash,recent:document.querySelector(".recent-chats")?.innerText.slice(0,320),main:document.querySelector(".app-main")?.innerText.slice(0,235),err:document.querySelector("[role=alert]")?.textContent.slice(0,140)})',
        ).catch(() => null),
      )
    }
    app.exit(1)
  })
