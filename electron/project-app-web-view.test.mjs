// Exercise the actual request handler and view lifecycle without starting the user's desktop.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildSync } from 'esbuild'

const require = createRequire(import.meta.url)
const source = buildSync({
  entryPoints: ['./electron/project-app/web-view.ts'], bundle: true, write: false, platform: 'node',
  external: ['electron'], format: 'cjs',
}).outputFiles[0].text
const tick = () => new Promise(resolve => setImmediate(resolve))
function latch() {
  let release
  const pending = new Promise(resolve => { release = resolve })
  return { pending, release }
}

function fixture(t, extra = {}) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'project-web-view-')))
  const root = join(parent, 'app')
  mkdirSync(join(root, 'assets'), {recursive: true})
  writeFileSync(join(root, 'index.html'), '<div id="root"></div>')
  writeFileSync(join(root, 'main.js'), 'document.getElementById("root").textContent="loaded"')
  writeFileSync(join(root, 'assets', '中文.woff2'), Uint8Array.of(1,2,3,4))
  writeFileSync(join(root, 'assets', 'test.wasm'), Uint8Array.of(0,97,115,109))
  writeFileSync(join(root, 'internal.json'), '{}')
  t.after(() => rmSync(parent, {recursive: true, force: true}))

  const views = [], errors = [], calls = [], win = new EventEmitter()
  const children = new Set()
  Object.assign(win, {
    isDestroyed: () => false, getContentBounds: () => ({x:10,y:25,width:950,height:680}),
    webContents: {getZoomFactor: () => 1.25, focus() { win.focused = true }},
    contentView: {addChildView: child => children.add(child), removeChildView: child => children.delete(child)},
  })
  const rendered = latch()
  const approved = latch()
  const protocol = new Map()
  const partition = Object.assign(new EventEmitter(), {
    protocol: {
      handle: (name,cb) => { protocol.set(name,cb) },
      unhandle: name => { protocol.delete(name) },
    },
    webRequest: {onBeforeRequest: cb => { partition.guard = cb }},
    clearStorageData: async () => { partition.cleared = true },
    clearCache: async () => { partition.cacheCleared = true },
    closeAllConnections: async () => { partition.disconnected = true },
    setPermissionRequestHandler: cb => { partition.request = cb },
    setPermissionCheckHandler: cb => { partition.check = cb },
    setDevicePermissionHandler: cb => { partition.device = cb },
  })
  const wc = Object.assign(new EventEmitter(), {
    id: 22, session: partition, isDestroyed: () => !!wc.closed,
    setWindowOpenHandler: cb => { wc.popup = cb },
    setWebRTCIPHandlingPolicy: value => { wc.rtc = value },
    loadURL: async url => {
      assert.equal(typeof protocol.get('agentos-app'), 'function', 'partition protocol must precede navigation')
      wc.url = url
      wc.emit('dom-ready')
    },
    getURL: () => wc.url,
    insertCSS: async css => { wc.injectedCSS = css; return 'title-drag' },
    executeJavaScriptInIsolatedWorld: async (id, scripts) => {
      assert.ok(id > 0 && scripts[0].code.includes('root'))
      return rendered.pending
    },
    isFocused: () => !!wc.focused,
    close: () => { wc.closed = true; wc.emit('destroyed') },
  })
  class WebContentsView {
    constructor(options) { this.options = options; this.webContents = wc; views.push(this) }
    setBounds(value) { this.bounds = value }
    setVisible(value) { this.visible = value }
  }
  const mod = {}
  Function('module', 'require',source)(mod, name => name === 'electron' ? {WebContentsView} : require(name))
  let notified = 0
  const controller = mod.exports.createWebView({
    window: () => win, root, origins: ['https://assets.example.test'], failed: x => errors.push(x),
    ready: async () => { notified++; await approved.pending },
    call: async (method,args) => { calls.push({method,args}); return 'ok' },
    ...extra,
  })
  t.after(() => controller.dispose())
  const bounds = {x:20,y:40,width:800,height:550}
  controller.layout(bounds)
  const view = views[0]
  const handler = protocol.get('agentos-app')
  const url = wc.url
  const base = url.slice(0, url.lastIndexOf('/'))
  const send = (path, init) => handler(new Request(base + path, init))
  const invoke = (method, args=[], headers={}) => send('/sdk', {
    method:'POST', headers:{'content-type':'application/json', origin:base,...headers},
    body: JSON.stringify({method,args}),
  })
  const ready = async () => { rendered.release(true); approved.release(); await tick() }
  return {parent,root,win,view,children,controller,wc,partition,protocol,send,handler,invoke,base,bounds,errors,calls,rendered,approved,notified:()=>notified,ready}
}

test('Web page uses an isolated session and cannot open external windows, navigate, download or request device access', async t => {
  const {wc,view,partition,base} = fixture(t)
  const preferences = view.options.webPreferences
  assert.ok(preferences.partition && !preferences.partition.startsWith('persist:'))
  assert.equal(preferences.sandbox,true)
  assert.equal(preferences.nodeIntegration,false)
  assert.equal(preferences.webviewTag,false)
  assert.equal(preferences.contextIsolation,true)
  assert.equal(preferences.webSecurity,true)
  assert.equal(preferences.preload,undefined)
  assert.deepEqual(wc.popup({url:'https://assets.example.test'}),{action:'deny'})
  for (const [obj,event] of [[wc,'will-navigate'],[wc,'will-frame-navigate'],[wc,'will-redirect'],[wc,'will-attach-webview'],[partition,'will-download']]) {
    let prevented = false
    obj.emit(event,{preventDefault() {prevented = true}},'https://assets.example.test')
    assert.equal(prevented,true,event)
  }
  assert.equal(partition.check(),false)
  assert.equal(partition.device(),false)
  let allowed
  partition.request(wc,'camera',v=>{allowed=v})
  assert.equal(allowed,false)
  const guard = (url,resourceType='xhr',id=wc.id) => {
    let cancelled
    partition.guard({url,resourceType,method:'GET',webContentsId:id},r=>{cancelled=r.cancel})
    return cancelled
  }
  assert.equal(guard(base+'/main.js','script'),false)
  assert.equal(guard('https://assets.example.test/assets','xhr'),false)
  for(const url of ['https://other.example.test','http://assets.example.test','https://assets.example.test:8443','file:///tmp/file','agentos://v1/task','agentos-app://other/index.html']) assert.equal(guard(url),true,url)
  assert.equal(guard('https://assets.example.test/module.js','script'),true)
  assert.equal(guard('https://assets.example.test/page','mainFrame'),true)
  assert.equal(guard(base+'/index.html','subFrame'),true)
  assert.equal(guard(base+'/main.js','script',wc.id+1),true)
})

test('Web assets pin the private host, MIME, CSP and the release directory', async t => {
  const {parent,root,send,handler} = fixture(t)
  const response = await send('/index.html')
  assert.equal(response.status,200)
  assert.match(response.headers.get('content-type'),/text\/html/)
  assert.equal(response.headers.get('x-content-type-options'),'nosniff')
  const csp = response.headers.get('content-security-policy')
  assert.match(csp,/default-src 'none'/)
  assert.match(csp,/connect-src 'self' https:\/\/assets.example.test/)
  assert.doesNotMatch(csp,/script-src[^;]*https:/)
  assert.match(await response.text(), /id="root"/)
  assert.match((await send('/main.js', {method:'HEAD'})).headers.get('content-type'),/javascript/)
  assert.equal((await send('/assets/test.wasm', {method:'HEAD'})).headers.get('content-type'),'application/wasm')
  assert.deepEqual([...new Uint8Array(await (await send('/assets/中文.woff2')).arrayBuffer())],[1,2,3,4])
  writeFileSync(join(parent, 'private.js'), 'not public')
  symlinkSync(join(parent, 'private.js'),join(root,'assets','link.png'))
  linkSync(join(parent, 'private.js'),join(root,'assets','hard.png'))
  for (const path of ['/internal.json','/sdk','/assets/link.png','/assets/hard.png','/assets/%2e%2e%2f%2e%2e%2fprivate.js','/assets/%5cprivate.js','/assets/%00.png','/assets/%ZZ.woff2']) {
    const denied = await send(path)
    assert.ok(denied.status >= 400,path)
    assert.ok(!(await denied.text()).includes(parent))
  }
  assert.ok((await handler(new Request('agentos-app://other/main.js'))).status>=400)
  assert.ok((await send('/index.html',{method:'POST'})).status>=400)
})

test('mount and SDK wait for first render AND host acceptance, then stay bound to this page', async t => {
  const f = fixture(t)
  const first = f.invoke('storage.get',['hello'])
  await tick()
  assert.equal(f.view.visible,false)
  assert.equal(f.wc.url, f.base + '/index.html')
  if (process.platform === 'darwin') assert.match(f.wc.injectedCSS, /-webkit-app-region: drag/)
  assert.equal(f.notified(),0)
  assert.equal(f.calls.length,0)
  f.rendered.release(true)
  await tick()
  assert.equal(f.notified(),1)
  assert.equal(f.calls.length,0)
  f.approved.release()
  assert.deepEqual(await (await first).json(), {ok:true,value:'ok'})
  assert.deepEqual(f.calls,[{method:'storage.get',args:['hello']}])
  assert.equal(f.view.visible,true)
  f.wc.url = 'https://assets.example.test/'
  assert.equal((await (await f.invoke('agent.list')).json()).ok,false)
  assert.equal(f.calls.length,1)
})

test('private and malformed SDK calls stop before host dispatch',async t=>{
  const f=fixture(t)
  await f.ready()
  for(const promise of [f.invoke('reading.call'),f.invoke('writing.call'),f.invoke('desktop.run'),f.invoke('constructor'),f.invoke('tasks.run',null),f.invoke('files.list',Array(9).fill('')),f.invoke('agent.list',[],{origin:'https://assets.example.test'}),f.invoke('agent.list',[],{'content-type':'text/plain'}),f.send('/sdk',{method:'POST',headers:{'content-type':'application/json'},body:'{'})]) {
    const response=await promise
    assert.equal((await response.json()).ok,false)
  }
  assert.equal(f.calls.length,0)
})

test('SDK limits concurrent calls, body size and replay when the parent window closes', async t => {
  const f = fixture(t)
  const oversized = await f.invoke('storage.set', ['note', 'x'.repeat(5 * 1024 * 1024)])
  assert.equal((await oversized.json()).ok, false)
  const queued = Array.from({ length: 32 }, () => f.invoke('project.get'))
  const overflow = await f.invoke('project.get')
  assert.equal((await overflow.json()).ok, false)
  assert.equal(f.calls.length, 0)
  f.win.emit('closed')
  for (const response of await Promise.all(queued)) assert.equal((await response.json()).ok, false)
  await f.ready()
  assert.deepEqual(f.calls, [])
  assert.deepEqual(f.errors, [])
  assert.equal(f.children.size, 0)
})

test('overlay hides, resize clips at content edge and unmount releases active requests',async t=>{
  const f=fixture(t)
  await f.ready()
  assert.deepEqual(f.view.bounds,{x:25,y:50,width:925,height:630})
  f.wc.focused=true
  f.controller.layout(null)
  assert.equal(f.view.visible,false)
  assert.equal(f.win.focused,true)
  f.controller.layout({x:10,y:40,width:280,height:130})
  assert.equal(f.view.visible,true)
  assert.ok(f.view.bounds.x>=12 && f.view.bounds.width<=350)
  f.controller.layout({x:NaN,y:0,width:91,height:40})
  assert.equal(f.view.visible,false)
  f.controller.dispose()
  f.controller.dispose()
  assert.equal(f.protocol.size,0)
  assert.equal(f.partition.cleared,true)
  assert.equal(f.partition.cacheCleared,true)
  assert.equal(f.partition.disconnected,true)
  f.partition.guard({url:f.base+'/main.js'}, result=>assert.equal(result.cancel,true))
  assert.equal(f.wc.closed,true)
  assert.equal(f.children.size,0)
  assert.equal(f.errors.length,0)
})

test('disposal before readiness wakes pending requests and ignores late events',async t=>{
  const f=fixture(t)
  const pending=f.invoke('project.get')
  await tick()
  f.controller.dispose()
  assert.equal((await (await pending).json()).ok,false)
  f.rendered.release(true)
  f.approved.release()
  await tick()
  assert.equal(f.errors.length,0)
  assert.equal(f.calls.length,0)
  assert.equal(f.notified(),0)
})

test('uncaught script errors stop a partial first render before the ready callback and SDK dispatch', async t => {
  for (const error of ['Uncaught Error: startup failed', 'Uncaught (in promise) Error: startup failed']) {
    const f = fixture(t)
    const pending = f.invoke('project.get')
    f.wc.emit('console-message', {}, 3, error, 1, f.base + '/main.js')
    await f.ready()
    assert.equal(f.errors.length, 1)
    assert.match(f.errors[0], /脚本/)
    assert.equal(f.notified(), 0)
    assert.equal(f.children.size, 0)
    assert.equal((await (await pending).json()).ok, false)
    assert.deepEqual(f.calls, [])
  }
  const f = fixture(t)
  f.wc.emit('console-message', {}, 3, 'nonfatal library diagnostic', 1, f.base + '/main.js')
  await f.ready()
  f.wc.emit('console-message', {}, 3, 'Uncaught Error: later', 1, f.base + '/main.js')
  assert.deepEqual(f.errors, [])
  assert.equal(f.view.visible, true)
})

test('a rejected candidate and a crashed renderer both close once and never commit late', async t=>{
  const f=fixture(t,{ready:async()=>{throw Error('invalid page')}})
  f.rendered.release(true)
  await tick()
  assert.equal(f.errors.length,1)
  assert.equal(f.children.size,0)
  assert.equal(f.wc.closed,true)
  const again=fixture(t)
  again.wc.emit('render-process-gone')
  again.rendered.release(true)
  await tick()
  assert.equal(again.errors.length,1)
  assert.equal(again.notified(),0)
  assert.equal(again.children.size,0)
})

const layoutSource = buildSync({
  entryPoints:['./src/project-app/web-layout.ts'],bundle:true,write:false,format:'cjs',platform:'browser',
}).outputFiles[0].text
test('renderer clips the viewport, hides for shell overlays and resumes without a new mount',()=>{
  const window = new EventTarget(), document = new EventTarget(), changes = [], frames = new Map()
  let rect={left:20,top:40,right:824,bottom:599}, topFrame=0, overlays=[], resized, changed, disconnected=0
  Object.assign(window,{
    innerWidth:800, innerHeight:600,
    requestAnimationFrame(cb){frames.set(++topFrame,cb);return topFrame},
    cancelAnimationFrame(id){frames.delete(id)},
  })
  const flush = () => {for(const cb of frames.values()) cb(); frames.clear()}
  Object.assign(document,{querySelector:()=>null,querySelectorAll:()=>overlays,body:{}})
  const element = {isConnected:true,getBoundingClientRect:()=>rect,closest:()=>null}
  class Observer { observe(){} disconnect(){disconnected++} }
  const mod={}
  Function('module','document','window','ResizeObserver','MutationObserver',layoutSource)(
    mod,document,window,class extends Observer{constructor(cb){super();resized=cb}},
    class extends Observer{constructor(cb){super();changed=cb}})
  const end=mod.exports.watchWebLayout(element,b=>changes.push(b))
  assert.deepEqual(changes,[{x:20,y:40,width:780,height:559}])
  changed();resized();flush()
  assert.equal(changes.length,1)
  const modal=active=>window.dispatchEvent(new CustomEvent('agentos:runtime-preview-modal',{detail:{active}}))
  modal(true)
  assert.equal(changes.at(-1),null)
  rect={left:50,top:10,right:520,bottom:345}
  resized()
  const layer={contains:()=>false,closest:()=>null,getBoundingClientRect:()=>({...rect,width:470,height:335}),matches:()=>false}
  overlays=[layer]
  modal(false);flush()
  assert.equal(changes.length,2)
  overlays=[]
  changed();flush()
  assert.deepEqual(changes.at(-1),{x:50,y:10,width:470,height:335})
  rect={left:-10,top:-5,right:500,bottom:810}
  window.dispatchEvent(new Event('scroll'));flush()
  assert.deepEqual(changes.at(-1),{x:0,y:0,width:500,height:600})
  changed()
  end()
  assert.equal(frames.size,0)
  assert.equal(changes.at(-1),null)
  assert.equal(disconnected,2)
  window.dispatchEvent(new Event('resize'))
  assert.equal(frames.size,0)
})
