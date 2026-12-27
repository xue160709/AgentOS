// Production main, preload, renderer and activity worker. Only the CLI endpoints are local fixtures.
const { app, BrowserWindow, globalShortcut, nativeTheme, protocol, session } = require('electron')
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const { setTimeout: pause } = require('node:timers/promises')
const root = resolve(__dirname, '..')
const temp = mkdtempSync(join(tmpdir(), 'agentos-side-window-'))
const out = process.env.COLLAB_EVIDENCE || join(temp, 'out')
const profile = join(temp, 'profile'),
  home = join(temp, 'home')
for (const p of [profile, home, out]) mkdirSync(p, { recursive: true })
console.log('Evidence', out)
const write = (path, value) => writeFileSync(path, JSON.stringify(value))
const now = Date.now()
const projects = ['Client', 'API'].map((name, i) => ({
  id: 'p' + i,
  name,
  path: join(home, name),
  createdAt: now,
  updatedAt: now,
}))
for (const p of projects) mkdirSync(p.path)
const tools = { codex: 'gpt-5.6-luna', antigravity: 'gemini-4-neon-low' }
const backends = {}
for (const [id, model] of Object.entries(tools)) {
  const executablePath = join(temp, id === 'codex' ? 'codex' : 'agy')
  writeFileSync(
    executablePath,
    '#!/usr/bin/env node\n' +
      String.raw`
const {randomUUID}=require('node:crypto')
const fs=require('node:fs')
const sessionId=randomUUID()
const emit=o=>process.stdout.write(JSON.stringify(o)+'\n')
const notify=(method,params)=>emit({jsonrpc:'2.0',method,params})
function answer(text){
 if(text.includes('MEDIA-CHECK'))return '[PDF](example.pdf) [HTML](demo.html) clip.webm sound.wav ![sample](local.png)'
 if(text.includes('You are the moderator.'))return '{"criteria":"核对刷新策略和异常处理。","tasks":["核对刷新次数","检查失败时的处理"]}'
 if(text.includes('Moderate the discussion'))return '{"action":"finish","summary":"最多刷新一次，失败后请用户重新登录。","evidence":"登录已失效时，重复刷新会造成请求循环。"}'
 if(text.includes('You are a guest')){
   if(!text.includes('401'))return 'LOST THE SHARED CONTEXT'
   if(text.includes('"goal":"@Neon'))return text.includes('请求循环')?'在重试请求中增加标记，避免循环。':'MISSING SUMMARY'
   return text.includes('"task":"核对刷新次数"')?'同一请求只重试一次。并发请求应共用刷新结果。':'令牌失效时结束重试，保留当前页面并提示重新登录。'
 }
 if(text.includes('续聊分支'))return text.includes('401')?'分支已继承公开发言':'BRANCH LOST CONTEXT'
 if(text.includes('只看主持'))return text.includes('请求循环')?'主持人已接续群聊':'HOST LOST CONTEXT'
 if (text.includes('Continue formal thread')&&!text.includes('privateContext')&&!text.includes('current question only'))return text.includes('Answer two')?'Resumed with context 10:40.':'Lost context'
 if (text.includes('coordinate a bounded discussion')) return '{"criteria":"Test the schedule","tasks":["clock","review"]}'
 if (text.includes('Evaluate the acceptance'))return '{"action":"finish","summary":"Ten forty","evidence":"35 minutes"}'
 if (text.includes('Formulate one precise'))return 'Which time?'
 if (text.includes('Explain the answer'))return 'The time is 10:40.'
 if (text.includes('current question only'))return text.includes('Answer one')?'Answer two':'Answer one'
 return '10:40.'
}
if(process.argv.includes('--version')){console.log('0.177.3');process.exit(0)}
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const {id,method,params:p}=JSON.parse(line)
 const result=result=>emit({id,jsonrpc:'2.0',result})
 if (method==='initialize') result({userAgent:'test',protocolVersion:1})
 else if (method==='config/read') result({config:{mcp_servers:{fixture:{enabled:true}}}})
 else if (method==='mcpServerStatus/list')result({data:[{name:'fixture',runtimeStatus:'disabled',tools:{}}]})
 else if (method==='session/new') result({sessionId})
 else if (method==='session/prompt'){
  if(p.prompt[0].text.includes('"goal":"@Neon 等待'))return
  const text=answer(p.prompt[0].text)
  notify('session/update',{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}})
  result({stopReason:'end_turn',usage:{totalTokens:40,inputTokens:31,outputTokens:9}})
 } else if(method==='thread/start'||method==='thread/resume'){
  if(p.ephemeral && p.config.mcp_servers.fixture.enabled!==false)process.exit(2)
  result({thread:{id:p.threadId||sessionId}})
 }
 else if (method==='turn/start'){
  const text=p.input[0].text,threadId=p.threadId
  result({turn:{id:'turn'}})
  const finish=()=>{
   notify('thread/tokenUsage/updated',{threadId,tokenUsage:{total:{inputTokens:25,outputTokens:15,totalTokens:40}}})
   notify('turn/completed',{threadId,turn:{id:'turn',status:'completed',items:[{id:'answer',type:'agentMessage',text:answer(text)}]}})
  }
  if(text.includes('SIDE-WAIT')&&text.includes('current question only'))return
  if(text.includes('STOP-CHECK')&&text.includes('Formulate one precise'))return
  if(text.includes('MAIN-WAIT')&&!text.includes('current question only')&&!text.includes('privateContext')){
   const timer=setInterval(()=>{if(fs.existsSync('release')){clearInterval(timer);finish()}},80)
  }else setTimeout(finish,100)
 } else if(id!=null)result({})
})
`,
    { mode: 0o700 },
  )
  backends[id] = {
    enabled: true,
    // Ambiguity requires two distinct families. Effort levels of the same model
    // collapse to one guest, and a unique match is selected automatically.
    models: process.argv.includes('--group') && id === 'antigravity'
      ? [model, 'claude-opus-5-5-high', 'claude-opus-4-6-high'] : [model],
    defaultModel: model,
    executablePath,
  }
}
const threads = ['Main task', 'Check the API', 'Review'].map((title, i) => {
  const backendId = i === 1 ? 'antigravity' : 'codex'
  const model = tools[backendId]
  const message = (role, content) => ({ id: role + '-' + i, type: 'message', role, status: 'done', content })
  return {
    id: 't' + i,
    projectId: i ? 'p1' : 'p0',
    title,
    createdAt: now,
    updatedAt: now,
    creationSource: { kind: 'user' },
    chatState: {
      model,
      modelPick: { backendId, providerId: backendId, anthropicModel: model },
      sessionId: 'original-' + i,
      sessionBackendId: backendId,
      items: [
        message('user', '检查登录过期时的行为。'),
        message('assistant', i ? 'Verify the session.' : '接口返回 401 时，客户端最多刷新一次。'),
      ],
    },
  }
})
if (process.argv.includes('--group')) {
  // 两份旧数据互相指向。只修复关系，不允许丢失它们的消息。
  threads[1].creationSource.parentThreadId = 't2'
  threads[2].creationSource.parentThreadId = 't1'
}
if(process.argv.includes('--file-actions')) require('./verify-file-actions.cjs').prepare(home,projects,threads)
if(process.argv.includes('--workspace-media')) require('./verify-workspace-media.cjs').prepare(home,projects,threads)
const statusTest = process.argv.includes('--status') ? require('./verify-status-window.cjs') : null
statusTest?.seed({ threads, backends, temp, profile, projects })
write(join(profile, 'agent-backend-settings.json'), { version: 1, backends })
write(join(profile, 'chat-workspace.json'), {
  activeProjectId: 'p0',
  activeThreadId: 't0',
  projects,
  threads,
  sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['p0', 'p1'] },
})
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.setPath('home', home)
if (process.env.COLLAB_HEADLESS === '1') {
  app.setActivationPolicy?.('prohibited')
  app.dock?.hide()
  app.on('browser-window-created', (_, window) => {
    window.show = window.showInactive = () => {}
  })
}
process.env.HOME = home
for (const key of ['AGENTOS_HOME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'DSH_HOME', 'VITE_DEV_SERVER_URL']) delete process.env[key]
const schemes = [
  {
    scheme: 'agentos-static',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true },
  },
  { scheme: 'agentos', privileges: { standard: true, secure: true } },
  { scheme: 'agentos-app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]
protocol.registerSchemesAsPrivileged(schemes)
protocol.registerSchemesAsPrivileged = (s) => assert.deepEqual(s, schemes)
app.setAsDefaultProtocolClient = () => false
app.setLoginItemSettings = () => {}
globalShortcut.register = () => false
app
  .whenReady()
  .then(() =>
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) =>
      cb({ cancel: true }),
    ),
  )
let win
const errors = []
app.on('browser-window-created', (_, w) =>
  w.webContents.on('console-message', (_e, l, m) => {
    if (l >= 3) errors.push(m.slice(0, 160))
  }),
)
const js = (src) => win.webContents.executeJavaScript(src, true)
const q = (s, n = 0) => 'document.querySelectorAll(' + JSON.stringify(s) + ')[' + n + ']'
const by = (name) => '[data-testid="' + name + '"]'
const wait = async (code, label = String(code)) => {
  const until = Date.now() + 12000
  while (Date.now() < until) {
    if (await (typeof code === 'function' ? code() : js(code))) return
    await pause(65)
  }
  throw new Error('Timeout: ' + label)
}
const click = async (s, n = 0) => {
  await wait('!!' + q(s, n) + ' && !' + q(s, n) + '.disabled')
  await js(q(s, n) + '.click()')
  await pause(120)
}
const fill = async (s, val, n = 0) => {
  const field = q(s, n)
  await wait('!!' + field)
  await js(
    '(()=>{let el=' +
      field +
      ';Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,' +
      JSON.stringify(val) +
      ');el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}))})()',
  )
  await pause(110)
}
const snap = async (name) => {
  await pause(250)
  writeFileSync(join(out, name + '.png'), (await win.webContents.capturePage()).toPNG())
}
const read = async (threadId = 't0') =>
  js('window.desktop.collaborate(' + JSON.stringify({ threadId, kind: 'get' }) + ').then(x=>x.value)')
const target = async (n, id) => {
  await fill(by('target-project'), 'p1', n)
  await fill(by('target-thread'), id, n)
}
async function run() {
  await import(pathToFileURL(join(root, 'dist-electron', 'main.js')).href)
  await wait(
    () =>
      Boolean(
        (win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/dist/index.html'))),
      ),
    'production window',
  )
  win.setContentSize(1280, 845)
  nativeTheme.themeSource = 'light'
  if (statusTest) return statusTest.run({ win, nativeTheme, js, wait, snap, pause, errors, write, out, fill })
  await wait('!!' + q(by('open-btw')))
  await wait('!' + q('#btn-send') + '?.disabled || !!' + q('#chat-input'))
  if(process.argv.includes('--file-actions'))return require('./verify-file-actions.cjs').run({js,wait,click,by,q,snap,fill,win,projects,out})
  if(process.argv.includes('--workspace-media'))return require('./verify-workspace-media.cjs').run({js,wait,click,by,q,snap,fill,win,projects,out})
  if (process.argv.includes("--side-tabs")) return require("./verify-side-tabs.cjs")({win, nativeTheme, js, wait, click, by, q, snap, fill, projects, out})
  if (process.argv.includes('--group'))
    return require('./verify-group-window.cjs')({
      win,
      nativeTheme,
      js,
      wait,
      click,
      by,
      q,
      snap,
      fill,
      pause,
      read,
      errors,
      write,
      out,
      foreign: async (commands) => {
        const other = new BrowserWindow({
          show: false,
          webPreferences: {
            preload: join(root, 'dist-electron', 'preload.mjs'),
            contextIsolation: true,
            nodeIntegration: false,
          },
        })
        try {
          await other.loadURL('data:text/html,<title>Untrusted</title>')
          for (const operation of ['getChatWorkspace()', 'saveChatWorkspace({projects:[],threads:[]})']) {
            assert.ok(
              await other.webContents.executeJavaScript(
                '!window.desktop || window.desktop.' + operation + '.then(()=>false,()=>true)',
              ),
            )
          }
          for (const command of commands)
            assert.ok(
              await other.webContents.executeJavaScript(
                '!window.desktop?.collaborate || window.desktop.collaborate(' +
                  JSON.stringify(command) +
                  ').then(()=>false,()=>true)',
              ),
            )
        } finally {
          other.destroy()
        }
      },
    })
  await fill('#chat-input', 'MAIN-WAIT')
  await click('#btn-send')
  await wait(
    'window.projectChat.getSnapshot("p0").then(s=>s.value?.runs.some(r=>r.threadId==="t0"&&!r.finishedAt))',
    'main running',
  )
  await fill('#chat-input', 'Original draft')
  await js(
    '(()=>{let r=document.createRange();r.selectNodeContents(document.querySelector(".chat-message--assistant .chat-message__bubble"));window.getSelection().removeAllRanges();window.getSelection().addRange(r)})()',
  )
  await click(by('selection-btw'))
  await wait(q(by('side-model')) + '?.options.length>2')
  await fill(by('side-model'), 'antigravity:antigravity:gemini-4-neon-low')
  await fill(by('btw-input'), '为什么只刷新一次？')
  await click(by('btw-send'))
  await wait('!!' + q(by('btw-add')))
  assert.ok((await read()).aside.turns[0].quote.includes('401'))
  assert.equal((await read()).aside.turns[0].pick.backendId, 'antigravity')
  await fill(by('side-model'), 'codex:codex:gpt-5.6-luna')
  await fill(by('btw-input'), 'What happens next?')
  await click(by('btw-send'))
  await wait('!!' + q(by('btw-add'), 1))
  await click(by('btw-add'), 1)
  assert.equal(await js(q('#chat-input') + '.value'), 'Original draft\nAnswer two')
  assert.equal(
    await js(
      'window.projectChat.getSnapshot("p0").then(s=>s.value.runs.some(r=>r.threadId==="t0"&&!r.finishedAt))',
    ),
    true,
  )
  assert.equal((await js('window.desktop.listRecentChats({refresh:true})')).rows.length, 3)
  assert.equal((await js('window.desktop.getTokenOverview("all",true)')).total.total, 80)
  await snap('btw')
  writeFileSync(join(projects[0].path, 'release'), '1')
  await wait(
    'window.projectChat.getSnapshot("p0").then(s=>!s.value.runs.some(r=>r.threadId==="t0"&&!r.finishedAt))',
  )
  await click(by('drawer-files'))
  await wait('!!' + q('.app-file-tree-pane'))
  await click(by('drawer-team'))
  await fill(by('discussion-goal'), 'Verify the time')
  await target(0, 't1')
  await click(by('discussion-start'))
  await wait('!!' + q(by('discussion-record')))
  await wait('!!' + q(by('collaboration-unread')), 'delivery dot')
  assert.equal((await read('t1')).discussions[0].lines[0].text, 'Verify the time')
  await click('.discussion-people button', 1)
  await wait(q('.discussion-people button', 1) + '?.disabled===true', 'receiver opened')
  await wait('!' + q(by('collaboration-unread')), 'mark delivery read')
  await fill(by('mail-reply'), 'It is 10:40')
  await click('.discussion-card > button')
  await wait(async () => (await read()).discussions[0].lines.length === 2, 'reply returned')
  await click('.discussion-people button', 0)
  await wait(q('.discussion-people button', 0) + '?.disabled===true')
  await click('.discussion-switch button')
  await click(by('mode-team'))
  await fill(by('discussion-goal'), 'Check the schedule and report disagreements')
  await target(0, 't1')
  await target(1, 't2')
  assert.ok((await js(q(by('target-model')) + '.innerText')).includes('gemini-4-neon-low'))
  assert.ok((await js(q(by('target-model'), 1) + '.innerText')).includes('gpt-5.6-luna'))
  await snap('members')
  await click(by('discussion-start'))
  await wait(async () => (await read()).discussions[0].state === 'done', 'team complete')
  assert.equal((await read()).discussions[0].calls, 4)
  await wait('!!' + q(by('discussion-result-draft')))
  await snap('team')
  await click(by('discussion-result-draft'))
  assert.ok((await js(q('#chat-input') + '.value')).endsWith('Ten forty\n\n35 minutes'))
  await click(by('drawer-btw'))
  await wait('!!' + q(by('btw-add'), 1))
  await click(by('btw-promote'))
  await wait(q('.app-main') + '.innerText.includes("Answer two")', 'formal thread')
  assert.equal((await js('window.desktop.listRecentChats({refresh:true})')).rows.length, 4)
  const saved = await js('window.desktop.getChatWorkspace()')
  const promoted = saved.threads.find((t) => t.id.startsWith('thread-btw-'))
  assert.equal(promoted.chatState.items.length, 4)
  assert.equal(promoted.chatState.modelPick.backendId, 'codex')
  assert.equal(promoted.chatState.sessionId, undefined)
  assert.equal(saved.threads.find((t) => t.id === 't0').chatState.sessionId, 'original-0')
  await snap('promoted')
  await fill('#chat-input', 'Continue formal thread')
  await click('#btn-send')
  await wait(q('.app-main') + '.innerText.includes("Resumed with context 10:40.")', 'continued promoted chat')
  await click(by('open-team'))
  await click(by('mode-ask'))
  await fill(by('discussion-goal'), 'Check the schedule with a new reviewer')
  await target(0, '__new')
  await fill(by('target-title'), 'Independent reviewer')
  await fill(by('side-model'), 'antigravity:antigravity:gemini-4-neon-low')
  await click(by('discussion-start'))
  await wait(async () => (await read(promoted.id)).discussions[0]?.state === 'done', 'L2 with created recipient')
  const help = (await read(promoted.id)).discussions[0]
  assert.equal(help.calls, 3)
  assert.equal(help.lines.at(-1).text, 'The time is 10:40.')
  const created = (await js('window.desktop.getChatWorkspace()')).threads.find(
    (t) => t.id === help.peers[0].threadId,
  )
  assert.equal(created.projectId, 'p1')
  assert.equal(created.title, 'Independent reviewer')
  assert.equal(created.chatState.modelPick.backendId, 'antigravity')
  assert.equal(created.chatState.sessionId, undefined)
  assert.deepEqual(
    (await read(created.id)).discussions.map((d) => d.id),
    [help.id],
  )
  await snap('help')
  await click('.discussion-switch button')
  await click(by('mode-ask'))
  await target(0, 't1')
  await fill(by('discussion-goal'), 'STOP-CHECK')
  await click(by('discussion-start'))
  await wait('!!' + q(by('discussion-stop')))
  await snap('stop')
  await click(by('discussion-stop'))
  await wait(async () => (await read(promoted.id)).discussions[0].state === 'stopped', 'manual stop')
  await pause(250)
  assert.equal((await read(promoted.id)).discussions[0].lines.length, 1)
  await click(by('drawer-btw'))
  await wait('!!' + q(by('btw-input')))
  assert.equal((await read(promoted.id)).aside.turns.length, 0)
  await fill(by('btw-input'), 'SIDE-WAIT')
  await click(by('btw-send'))
  await click(by('btw-stop'))
  await wait(async () => (await read(promoted.id)).aside.turns[0].state === 'stopped', 'side stopped')
  await click(by('btw-clear'))
  await click(by('btw-clear'))
  await wait(async () => !(await read(promoted.id)).aside.turns.length, 'side cleared')
  assert.equal((await read('t0')).aside.turns.length, 2)
  await js('localStorage.setItem("CodeX-UI-Template-locale-v1","en")')
  win.webContents.reload()
  await wait(() => !win.webContents.isLoading())
  win.setContentSize(900, 750)
  nativeTheme.themeSource = 'dark'
  await click(by('open-team'))
  await wait('!!' + q(by('mode-team')) + ' || !!' + q('.discussion-switch button'))
  if (await js('!!' + q('.discussion-switch button'))) await click('.discussion-switch button')
  await wait(q(by('mode-team')) + '?.innerText==="Team up"')
  await click(by('mode-team'))
  await snap('narrow')
  assert.equal(
    await js(
      'document.querySelector(".discussion-stream").scrollWidth<=document.querySelector(".discussion-stream").clientWidth+1',
    ),
    true,
  )
  await click('.app-file-panel-actions button:last-child')
  const foreign = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: join(root, 'dist-electron', 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  await foreign.loadURL('data:text/html,<title>Untrusted</title>')
  assert.ok(
    await foreign.webContents.executeJavaScript(
      '!window.desktop?.collaborate||window.desktop.collaborate({kind:"get",threadId:"t0"}).then(()=>false,()=>true)',
    ),
  )
  foreign.destroy()
  assert.ok(existsSync(join(home, '.agentos', 'sessions', 'thread-collaboration-v1.json')))
  assert.doesNotMatch(
    readFileSync(join(home, '.agentos', 'sessions', 'thread-collaboration-v1.json'), 'utf8'),
    /Original draft|Answer two|original-0/,
  )
  assert.equal(errors.length, 0)
  const result = {
    fixture: 'local CLI doubles',
    mainRunning: true,
    followup: true,
    draftPreserved: true,
    promotion: true,
    continued: true,
    mail: true,
    unread: true,
    createdRecipient: true,
    help: true,
    manualStop: true,
    clear: true,
    team: true,
    narrowEnglish: true,
    foreignDenied: true,
    errors,
  }
  write(join(out, 'report.json'), result)
  console.log(JSON.stringify(result))
}
run()
  .then(() => app.exit(0))
  .catch(async (e) => {
    console.error(e.stack, errors)
    if (win && !win.isDestroyed()) {
      await snap('failure').catch(() => {})
      console.log(await js('document.body.innerText.slice(-1100)').catch(() => null))
    }
    app.exit(1)
  })
