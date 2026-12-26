import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire, isBuiltin } from 'node:module'
import { build } from 'esbuild'

// Bundle exactly the renderer-independent implementation and replace the entire Electron seam.
const code = (await build({
  entryPoints: [join(import.meta.dirname, 'index.ts')], platform: 'node', format: 'cjs',
  bundle: true, write: false, external: ['electron'],
})).outputFiles[0].text
const native = createRequire(import.meta.url)
const pixels = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAA'
const page = {
  title: '文章 <图表> / 文稿',
  html: `<article style="line-height: 1.6; font-size:15px; text-align:justify">
    <h1>标题 &amp; 作者</h1>
    <p style="margin-bottom:1.2em; padding: 0px 12px"><strong style="color:rgb(187, 27, 27)">正文</strong></p>
    <a href="https://example.com/read?one=1&amp;two=2">来源</a>
    <table><tr><th colspan="2">数值</th></tr></table>
    <img src="${pixels}" alt="流程图" style="display:block; max-width:100%">
    <script>neverCopy()</script><style>body{display:none}</style>
    <p onclick="injected()" style="background:url(https://example.com/track);color:teal;display:none;position:fixed">结尾</p>
    <img src="file:///invalid" srcset="https://example.com/tracker" onerror="fail()">
    <a href="java&#x73;cript:alert(1)">非法链接</a><a href="https://secret@example.com/">凭据</a>
    <iframe srcdoc="evil"></iframe><svg onload="bad()"><script>neverCopy()</script></svg>
    <base href="https://example.com"><input type="hidden"><meta http-equiv="refresh">
  </article>`,
}

function harness(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'writing-export-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const owner = { isDestroyed: () => false }
  const s = {
    destination: join(root,'report.pdf'), root, owner, live: true, accept: true,
    decisions: [], clipboard: [], opened: [], panels: [], windows: [], print: [], documents: [],
  }
  const network = new EventEmitter()
  network.setPermissionRequestHandler = fn => { s.permission = fn }
  network.setPermissionCheckHandler = fn => { s.allowed = fn }
  network.webRequest = { onBeforeRequest: fn => { s.rule = fn } }
  network.protocol = {
    handle(scheme, fn) { assert.equal(scheme,'agentos-print'); s.protocol = fn },
    unhandle(scheme) { assert.equal(scheme,'agentos-print'); s.protocol = undefined },
  }
  class Printer {
    constructor(config) {
      this.config = config
      this.closed = false
      this.webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler(fn) { s.popup = fn },
        getURL: () => this.url,
        printToPDF: async settings => {
          s.print.push(settings)
          return s.generate ? s.generate() : Buffer.from('%PDF-fixture')
        },
      })
      s.windows.push(this)
    }
    isDestroyed() { return this.closed }
    destroy() { this.closed = true }
    async loadURL(url) {
      this.url = url
      const testRequest = (resourceType, address) => {
        let cancelled
        s.rule({ resourceType, url:address }, result => { cancelled = result.cancel })
        return cancelled
      }
      assert.equal(testRequest('mainFrame',url),false)
      assert.equal(testRequest('subFrame',url),true)
      assert.equal(testRequest('mainFrame','https://example.com/'),true)
      assert.equal(testRequest('image',pixels),false)
      assert.equal(testRequest('image','file:///forbidden'),true)
      assert.equal(testRequest('image','data:image/svg+xml;utf8,<svg/>'),true)
      assert.equal(testRequest('xhr','https://example.com'),true)
      assert.equal(s.popup().action,'deny')
      assert.equal(s.allowed(),false)
      s.permission(null, 'clipboard-read', permission => assert.equal(permission,false))
      const reply = s.protocol({url, method:'GET'})
      assert.equal(reply.status,200)
      assert.match(reply.headers.get('Content-Security-Policy'),/script-src 'none'/)
      assert.equal(s.protocol({url,method:'POST'}).status,403)
      assert.equal(s.protocol({url:url + '/another',method:'GET'}).status,403)
      s.documents.push(await reply.text())
    }
  }
  const electron = {
    BrowserWindow: Printer,
    session: { fromPartition(partition, options) {
      assert.doesNotMatch(partition,/^persist:/)
      assert.equal(options.cache,false)
      return network
    } },
    clipboard:{write: value => s.clipboard.push(value)},
    dialog:{ async showSaveDialog(parent, settings) {
      assert.equal(parent,owner)
      s.panels.push(settings)
      return s.destination ? {canceled:false,filePath:s.destination} : {canceled:true}
    } },
    shell:{openExternal: async value => s.opened.push(value)},
  }
  const mod = { exports:{} }
  Function('module','exports','require',code)(mod,mod.exports,id => {
    if (id === 'electron') return electron
    assert.ok(isBuiltin(id), 'No unexpected module ' + id)
    return native(id)
  })
  const service = mod.exports.createPageExports({
    window: () => s.owner,
    check: () => { if (!s.live) throw new Error('inactive-scope') },
    confirm: async (title, detail) => {
      s.decisions.push({title,detail})
      return s.confirm ? s.confirm() : s.accept
    },
  })
  t.after(service.dispose)
  return Object.assign(s, service)
}

function checkMarkup(article) {
  assert.match(article, /<h1>标题 &amp; 作者<\/h1>/)
  assert.match(article, /font-size:15px/)
  assert.match(article, /<strong style="color:rgb\(187, 27, 27\)">正文<\/strong>/)
  assert.match(article, /<th colspan="2">数值<\/th>/)
  assert.match(article, /href="https:\/\/example.com\/read\?one=1&amp;two=2"/)
  assert.ok(article.includes(pixels))
  assert.doesNotMatch(article, /neverCopy|<script|<iframe|<svg|<base|<input|onclick=|srcset=|file:|javascript:|secret@|url\(|display:none|position:fixed|refresh/i)
}

test('copy preserves typography, embedded diagrams, tables and links only after a per-operation confirmation', async t => {
  const h = harness(t)
  const payload = { text:'标题与正文',html:page.html }
  h.accept = false
  await assert.rejects(h.call('copy',[payload]), /取消/)
  assert.deepEqual(h.clipboard, [])
  h.accept = true
  await h.call('copy',[payload])
  assert.equal(h.clipboard[0].text, payload.text)
  checkMarkup(h.clipboard[0].html)
  assert.match(h.decisions[1].detail,/标题与正文/)
  await h.call('copy',[{text:'plain\ntext',html:''}])
  assert.deepEqual(h.clipboard[1], {text:'plain\ntext'})
  assert.equal(h.decisions.length,3)
  h.confirm = () => { h.live = false; return true }
  await assert.rejects(h.call('copy',[payload]), /inactive-scope/)
  assert.equal(h.clipboard.length,2)
})

test('the reader can copy a plain Markdown block without passing an HTML field', async t => {
  const h = harness(t)
  const text = '# 笔记\n\n**原文**'
  await h.call('copy',[{ text }])
  assert.deepEqual(h.clipboard, [{ text }])
  assert.equal(h.decisions.length, 1)
  await assert.rejects(h.call('copy',[{ text, unsafe:true }]), /无效/)
})

test('desk exports Markdown source only to a new .md chosen in a native dialog', async t => {
  const h = harness(t)
  const output = join(h.root, 'chosen.md')
  const note = {
    title: '../摘录：书桌.MD',
    text: '# 书桌 📖\r\n\r\n> 引文  \r\n  - **要点**\n\n![图片](https://example.com/img.png)\n',
  }
  const save = () => h.call('exportMarkdown', [note])
  h.destination = null
  assert.equal(await save(), false)
  assert.equal(existsSync(output), false)
  h.destination = output
  assert.equal(await save(), true)
  assert.equal(h.panels.length, 2)
  assert.equal(h.panels[1].defaultPath, '摘录：书桌.md')
  assert.deepEqual(h.panels[1].filters, [{ name: 'Markdown', extensions: ['md'] }])
  assert.equal(readFileSync(output, 'utf8'), note.text)
  await assert.rejects(h.call('exportMarkdown', [{ ...note, text: 'replacement' }]), /已存在/)
  assert.equal(readFileSync(output, 'utf8'), note.text)
  assert.deepEqual(h.windows, [])
  assert.deepEqual(h.opened, [])
  assert.deepEqual(h.clipboard, [])
})

test('desk refuses unexpected export arguments, protected paths, file type changes and stale authorizations', async t => {
  const h = harness(t)
  const note = { title: '笔记', text: '书桌' }
  for (const bad of [{ ...note, path: join(h.root, 'chosen.md') }, { ...note, text: '  ' }, { ...note, text: 42 }]) {
    await assert.rejects(h.call('exportMarkdown', [bad]))
  }
  assert.equal(h.panels.length, 0)
  const save = () => h.call('exportMarkdown', [note])
  for (const target of ['note.pdf', 'note.md.html', '.md', 'note.md ', 'note.markdown']) {
    h.destination = join(h.root, target)
    await assert.rejects(save(), /\.md/)
    assert.equal(existsSync(h.destination), false)
  }
  h.destination = join(h.root, 'NeWAgEnToS', 'report.md')
  await assert.rejects(save(), /受保护/)
  if (process.platform !== 'win32') {
    const alias = join(h.root, 'alias')
    symlinkSync(h.root, alias, 'dir')
    h.destination = join(alias, 'report.md')
    await assert.rejects(save(), /链接/)
  }
  h.destination = join(h.root, 'report.md')
  const pending = save()
  h.live = false
  await assert.rejects(pending, /inactive-scope/)
  assert.equal(existsSync(h.destination), false)
})

test('external browser receives only the exact confirmed HTTP or HTTPS destination', async t => {
  const h = harness(t)
  for (const target of ['javascript:action()', 'file:///blocked', '//example.com', 'https:evil', 'https://u:p@example.com',
    'https://example.com\nbad', 'https://example.com\\@evil', 'agentos://x', 'mailto:someone', 123]) {
    await assert.rejects(h.call('openExternal',[target]))
  }
  assert.equal(h.decisions.length,0)
  h.accept = false
  await h.call('openExternal',['http://example.com'])
  assert.deepEqual(h.opened,[])
  h.accept = true
  await h.call('openExternal',['https://example.com/文章'])
  const approved = new URL('https://example.com/文章').href
  assert.equal(h.decisions[1].detail, approved)
  assert.deepEqual(h.opened,[approved])
  h.confirm = () => { h.owner = undefined; return true }
  await assert.rejects(h.call('openExternal',['https://example.com']),/已关闭/)
  assert.equal(h.opened.length,1)
})

test('PDF cancels before rendering, otherwise prints a private offline article and exclusively creates the chosen PDF', async t => {
  const h = harness(t)
  const output = h.destination
  h.destination = null
  assert.equal(await h.call('pdf',['doc',page]), false)
  assert.equal(h.windows.length,0)
  assert.equal(existsSync(output),false)
  h.destination = output
  assert.equal(await h.call('pdf',['doc',page]), true)
  assert.equal(h.panels.length,2)
  assert.doesNotMatch(h.panels[0].defaultPath,/[<>/\\]/)
  assert.equal(h.windows.length,1)
  const win = h.windows[0]
  assert.equal(win.config.show,false)
  assert.equal(win.closed,true)
  const prefs = win.config.webPreferences
  assert.equal(prefs.javascript,false)
  assert.equal(prefs.nodeIntegration,false)
  assert.equal(prefs.sandbox,true)
  assert.equal(prefs.contextIsolation,true)
  assert.equal(prefs.preload,undefined)
  assert.equal(h.print[0].pageSize,'A4')
  assert.equal(h.print[0].printBackground,true)
  checkMarkup(h.documents[0])
  assert.match(h.documents[0],/margin: 17mm/)
  assert.equal(h.protocol,undefined)
  assert.equal(h.rule,null)
  assert.equal(readFileSync(output,'utf8'),'%PDF-fixture')
  await assert.rejects(h.call('pdf',['doc',page]),/已存在/)
  assert.equal(h.windows.length,1)
})

test('PDF refuses a protected spelling, path tricks, renderer-selected filenames and symlink targets without opening them', async t => {
  const h = harness(t)
  for (const segment of ['newAgentOS','NEWAGENTOS','ＮｅｗＡｇｅｎｔＯＳ','New\u200bAgentOS']) {
    h.destination = join(h.root, segment, 'report.pdf')
    await assert.rejects(h.call('pdf',['doc',page]), /受保护/)
  }
  for (const destination of ['relative.pdf',join(h.root,'file.md'), h.root + '/sub/../report.pdf']) {
    h.destination = destination
    await assert.rejects(h.call('pdf',['doc',page]))
  }
  await assert.rejects(h.call('pdf',['doc',{ ...page, path:join(h.root,'bad.pdf') }]))
  if (process.platform !== 'win32') {
    const link = join(h.root,'alias')
    symlinkSync(h.root,link,'dir')
    h.destination = join(link,'report.pdf')
    await assert.rejects(h.call('pdf',['doc',page]),/链接/)
    h.destination = join(h.root,'redirect.pdf')
    symlinkSync(join(h.root,'absent.pdf'),h.destination)
    await assert.rejects(h.call('pdf',['doc',page]),/已存在/)
  }
  assert.equal(h.windows.length,0)
})

test('a name collision or replaced parent after the save dialog cannot redirect or overwrite the export', async t => {
  const h = harness(t)
  h.generate = () => {
    writeFileSync(h.destination,'kept')
    return Buffer.from('%PDF-new')
  }
  await assert.rejects(h.call('pdf',['doc',page]),/已存在/)
  assert.equal(readFileSync(h.destination,'utf8'),'kept')
  const folder = join(h.root,'target')
  mkdirSync(folder)
  h.destination = join(folder,'report.pdf')
  h.generate = () => {
    renameSync(folder,join(h.root,'moved'))
    mkdirSync(folder)
    return Buffer.from('%PDF-new')
  }
  await assert.rejects(h.call('pdf',['doc',page]),/真实文件夹/)
  assert.equal(existsSync(h.destination),false)
})

test('a failed or revoked PDF job never discloses the native destination or writes after revocation', async t => {
  const h = harness(t)
  h.destination = join(h.root, 'private-parent', 'report.pdf')
  await assert.rejects(h.call('pdf',['doc',page]), error => {
    assert.doesNotMatch(error.message, /private-parent|report\.pdf/)
    assert.match(error.message, /所选位置/)
    return true
  })
  assert.equal(h.windows.length,0)
  h.destination = join(h.root, 'report.pdf')
  h.generate = () => { h.live = false; return Buffer.from('%PDF-new') }
  await assert.rejects(h.call('pdf',['doc',page]), /inactive-scope/)
  assert.equal(existsSync(h.destination),false)
  assert.equal(h.windows[0].closed,true)
})

test('disposing the page aborts a pending export and prevents queued side effects', async t => {
  const h = harness(t)
  let printing
  const started = new Promise(resolve => { printing = resolve })
  h.generate = () => { printing(); return new Promise(() => {}) }
  const pending = h.call('pdf',['doc',page])
  await started
  await assert.rejects(h.call('copy',[{text:'noop',html:''}]),/先完成/)
  h.dispose()
  await assert.rejects(pending,/取消/)
  assert.equal(h.windows[0].closed,true)
  assert.equal(existsSync(h.destination),false)
  assert.equal(h.clipboard.length,0)
  await assert.rejects(h.call('openExternal',['https://example.com']),/已关闭/)
})

test('followers CSV exports exact blank templates or numeric local counts, never formulas or a private path', async t => {
  const h = harness(t)
  const data = '日期,平台,粉丝总数\n2026-01-01,xhs,0\n2026-01-02,xhs,13\n'
  const template = '日期,平台,粉丝总数\n,B站,\n,小红书,\n,抖音,\n,视频号,\n,公众号,\n,YouTube,\n'
  const save = (text, title='粉丝记录') => h.call('exportCsv',[{title,text}])
  for (const bad of ['=1+1','2026-02-30,xhs,1','2026-01-02,xhs,-1','2026-02-22,=a1,0','2026-01-01,xhs,9']) {
    await assert.rejects(save(data+bad),/格式无效/)
  }
  assert.equal(h.panels.length,0)
  h.destination = null
  assert.equal(await save(data),false)
  h.destination = join(h.root,'newAgentOS','never.csv')
  await assert.rejects(save(data),/受保护/)
  h.destination = join(h.root,'records.csv')
  assert.equal(await save(data),true)
  assert.equal(readFileSync(h.destination,'utf8'),'\ufeff'+data)
  await assert.rejects(save(data),/已存在/)
  h.destination = join(h.root,'template.csv')
  assert.equal(await save(template,'粉丝模板'),true)
  assert.equal(readFileSync(h.destination,'utf8'),'\ufeff'+template)
  assert.equal(h.panels.at(-1).defaultPath,'粉丝模板.csv')
})
