// Development self-check after the production build, no installed profile:
// node scripts/verify-project-app-linked.cjs [path-to-built-checkout]
// Set LINKED_PROJECT_SCREENS=1 to retain only UI captures outside the throwaway profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, resolve, basename, dirname } = require('node:path')
const { pathToFileURL } = require('node:url')
const { tmpdir } = require('node:os')
const cp = require('node:child_process')
const { promisify } = require('node:util')
const { register, syncBuiltinESMExports } = require('node:module')
const root = fs.realpathSync.native(resolve(process.argv[2] || join(__dirname, '..')))

if (!process.versions.electron) {
  const base = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'linked-projects-')))
  const env = { PATH: process.env.PATH, HOME: base, USERPROFILE: base, TMPDIR: base, TEMP: base, TMP: base,
    LANG: 'zh_CN.UTF-8', XDG_CONFIG_HOME: base, XDG_CACHE_HOME: base, XDG_DATA_HOME: base }
  if (process.env.LINKED_PROJECT_SCREENS === '1') {
    env.PROJECT_APP_EVIDENCE = fs.mkdtempSync(join(tmpdir(), 'linked-ui-'))
    console.log('UI captures', env.PROJECT_APP_EVIDENCE)
  }
  try {
    for (const file of ['dist-electron/main.js','dist-electron/preload.mjs','dist/index.html','dist-electron/project-app/worker.js']) {
      assert.ok(fs.existsSync(join(root, file)), 'Missing production build: ' + file)
    }
    // The production entry loads .env files. Run a copy with no adjacent private configuration.
    const runtime = join(base, 'runtime')
    fs.mkdirSync(join(runtime, 'scripts/project-app'), { recursive: true })
    for (const name of ['dist-electron', 'dist', 'package.json', 'scripts/project-app/window.cjs']) {
      fs.cpSync(join(root, name), join(runtime, name), { recursive: true })
    }
    fs.symlinkSync(fs.realpathSync(join(root, 'node_modules')), join(runtime, 'node_modules'), 'junction')
    const examples = join(root, 'examples/project-apps')
    cp.execFileSync(process.execPath, [join(examples, 'prepare-collection.mjs'), join(base, 'projects')], { env })
    cp.execFileSync(process.execPath, ['--input-type=module', '-e',
      'import { seedReader } from ' + JSON.stringify(pathToFileURL(join(examples, 'reference-fixtures/index.mjs')).href) +
      '; seedReader(process.argv[1])', join(base,'source')], { env })
    const child = cp.spawnSync(require('electron'), [__filename, runtime, '--user-data-dir=' + join(base, 'chromium')], {
      cwd: runtime, env, stdio: 'inherit', windowsHide: true,
    })
    if (child.error) throw child.error
    if (child.signal) console.error('Electron terminated:', child.signal)
    process.exitCode = child.status ?? 1
  } finally { fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 }) }
  return
}

const { app, session, shell, dialog } = require('electron')
const base = dirname(root)
assert.equal(fs.realpathSync(process.env.HOME), base)
assert.ok(basename(base).startsWith('linked-projects-') && basename(root) === 'runtime')
app.setActivationPolicy?.('prohibited')
app.dock?.hide()
app.commandLine.appendSwitch('disable-background-networking')
register(pathToFileURL(join(__dirname, 'project-app/linked/loader.mjs')))
const unexpected = []
shell.openExternal = shell.openPath = async () => { unexpected.push('OS navigation'); return '' }
dialog.showSaveDialog = async () => { unexpected.push('OS save dialog'); return { canceled: true } }
app.on('browser-window-created', (_, win) => {
  if (win.isVisible()) { win.hide(); unexpected.push('visible window') }
})
// Non-project CLI discovery, downloads and external calls are not part of this test.
globalThis.fetch = async () => { throw Error('Network disabled for linked-project self-check') }
const missing = join(base, 'disabled-command')
const restrict = fn => (file, ...args) =>
  fn(file === process.execPath || /^node(?:\.exe)?$/.test(basename(file)) ? file : missing, ...args)
for (const method of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
  const original = cp[method]
  cp[method] = restrict(original)
  // The reader resolves the external Node version via promisify(execFile).
  if (original[promisify.custom]) cp[method][promisify.custom] = restrict(original[promisify.custom])
}
syncBuiltinESMExports()
const { run } = require(join(root, 'scripts/project-app/window.cjs'))
const library = join(base, 'source')
const writing = join(base, 'projects/writing')
const doc = '02 雨燕观察'
const marker = '只在隔离原稿中出现的标记'
const original = '# 雨燕观察\n\n' + marker + '。\n'
const file = join(writing, 'drafts', doc + '.md')
run(async ({ profile, write, home }) => {
  assert.equal(app.getPath('userData'), profile)
  assert.equal(app.getPath('sessionData'), profile)
  assert.equal(app.getPath('home'), home)
  assert.equal(dirname(fs.realpathSync(dirname(profile))), base)
  write(join(profile, 'desktop-preferences.json'), { locale: 'zh' })
  fs.mkdirSync(join(writing,'drafts'))
  fs.writeFileSync(file, original, { flag:'wx' })
  fs.writeFileSync(join(writing, 'drafts/01 对照稿.md'), '# 对照稿\n\n应保留上次位置的另一份稿件。\n', {flag:'wx'})
  // Fail closed if this Electron version cannot install the presentation shim.
  const probe = join(root, 'probe/dist-electron/main.js')
  fs.mkdirSync(dirname(probe), { recursive: true })
  fs.writeFileSync(probe, "export { BrowserWindow, Tray } from 'electron'")
  const wrappers = await import(pathToFileURL(probe).href)
  assert.notEqual(wrappers.BrowserWindow, require('electron').BrowserWindow)
  assert.notEqual(wrappers.Tray, require('electron').Tray)
  await app.whenReady()
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},
    (_, reply) => reply({ cancel: true }))
}, async env => {
  const { main, inPage, js, create, workspace, wait, step, allow, expectPage, click, fill, textClick,
    project, decisions, dialogs, frames } = env
  assert.equal(main.isVisible(), false)
  main.setContentSize(1400, 940)
  const mm = label => '[data-mm-label="' + label + '"]'
  const tap = label => click(mm(label), inPage)
  const input = (label, value) => fill(mm(label), value, inPage)
  const check = (expression, label) => wait(() => inPage(expression), label, 30000)
  const contains = (selector, text) => check('document.querySelector(' + JSON.stringify(selector) +
    ')?.innerText.includes(' + JSON.stringify(text) + ')', text)
  const active = async name => {
    await wait(() => js('document.querySelector(\'.app-project-select[aria-current=true] .app-project-name\')?.textContent===' + JSON.stringify(name)), 'active sidebar: ' + name)
    // In broker mode the shell owns selection; the desktop snapshot owns
    // membership and chats and must not be overwritten by that selection.
    const state = await workspace()
    assert.equal(state.projects.filter(p => p.name === name).length, 1)
    assert.equal(state.threads.length, 0)
    assert.equal(await js('document.querySelectorAll(".project-app-native:not([hidden])").length'), 1)
    assert.equal(await inPage('document.body.dataset.content'), name === '写作' ? 'writing' : 'reports')
    assert.equal(frames().length, 0)
  }
  const add = async (slug, marker) => {
    const folder = join(base, 'projects', slug)
    const {name, id} = JSON.parse(fs.readFileSync(join(folder, '.agentos/agentos.json'), 'utf8'))
    assert.equal(id, 'intelligent.' + slug)
    allow('允许此版本', folder)
    await create(name, [folder, library], 'import', folder)
    await expectPage(marker, 40000)
    await active(name)
  }
  const link = async (names, approve) => {
    const before = dialogs.length
    await tap('阅读工具')
    decisions.push(opts => {
      const valid = opts.message.includes('关联这些项目') && opts.detail.includes(library) &&
        opts.detail.includes('参与项目（' + names.length + '）') && names.every(name => opts.detail.includes(name))
      if (!valid) unexpected.push('incorrect sharing scope')
      return valid && approve
    })
    await textClick('关联资料与书桌')
    await wait(() => dialogs.length === before + 1, 'sharing dialog')
    assert.equal(dialogs.at(-1).allow, approve)
    await check('!!document.querySelector(".reader-actions-trigger:enabled") && !document.querySelector(".reader-wait")', 'collection reconnected')
    assert.deepEqual(unexpected, [])
  }
  const article = '[data-testid="writing-article"][contenteditable="true"]'
  const log = async () => {
    await tap('更多文章操作')
    await click('.wr-popup ' + mm('发布与反馈'), js)
    await expectPage('仅在本机登记实际发布')
  }
  const record = async (account, views, interactions) => {
    await input('发布账号', account)
    await input('阅读或播放', views)
    await input('互动量', interactions)
    await tap('登记已发布')
    await contains('.wr-dialog .wr-citation', account)
  }
  await add('writing', '资料库')
  await tap(doc)
  await contains(article, marker)
  await log()
  await record('样本甲', '85', '4')
  await record('样本乙', '40', '8')
  await click('.wr-dialog ' + mm('关闭'), inPage)
  await tap('01 对照稿')
  await contains(article, '应保留上次位置')
  step('Saved two local registrations on the same document')
  await add('followers', '粉丝看板')
  await expectPage('发布登记从本项目的书桌读取')
  const count = n => check('!!document.querySelector("#publication-log") && document.querySelectorAll("#publication-log [data-post]").length===' + n, n + ' publications')
  await count(0)
  await link(['写作', '粉丝看板'], false)
  await count(0)
  await link(['写作', '粉丝看板'], true)
  await expectPage('已关联项目可查看共享书桌')
  await count(2)
  const id = await inPage('[...document.querySelectorAll("#publication-log [data-post]")].find(p=>p.innerText.includes("样本甲"))?.dataset.post')
  assert.match(id, /^[\da-f-]{36}$/)
  step('Confirmed sharing; both private registrations reached the approved desk')
  // Establish the same visible selection via ordinary sidebar navigation.
  await project('写作')
  await expectPage('资料库', 30000)
  await active('写作')
  await project('粉丝看板')
  await count(2)
  await active('粉丝看板')
  await project('写作')
  await expectPage('资料库', 30000)
  await active('写作')
  await tap(doc)
  await contains(article, marker)
  await log()
  const target = '[...document.querySelectorAll(".wr-dialog .wr-citation")].find(p=>p.innerText.includes("样本甲"))'
  await check('!!' + target, 'migrated registration')
  await inPage(target + '.querySelector(\'[data-mm-label="查看发布反馈"]\').click()')
  await contains('.wr-result-grid', '4.71%')
  await tap('到粉丝页看反馈')
  await count(1)
  await active('粉丝看板')
  assert.equal(await inPage('document.querySelector("#publication-log [data-post]").dataset.post'), id)
  await contains('#publication-log', '样本甲')
  await tap('返回这次发布')
  await contains(article, marker)
  await contains('.wr-result-grid', '4.71%')
  await contains('.wr-dialog', '样本甲')
  await active('写作')
  step('Round trip returned to the original article and the selected feedback')
  await tap('返回发布记录')
  await click('.wr-dialog ' + mm('关闭'), inPage)
  await add('reports', '各栏最新')
  await link(['写作', '粉丝看板', '日报'], true)
  await tap('阅读工具')
  await expectPage('已关联 3 个项目')
  await project('粉丝看板')
  await expectPage('已关联项目可查看共享书桌', 30000)
  await count(2)
  assert.equal((await workspace()).projects.length, 3)
  assert.deepEqual(dialogs.map(d => d.allow), [true, true, false, true, true, true])
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  assert.deepEqual(unexpected, [])
  step('Third member required a new confirmation; prior publications were preserved')
  main.setContentSize(1100, 720)
  await require('./project-app/desk-checks.cjs')({
    ...env, add, active, tap, input, check, contains, article, file, doc, marker,
  })
  assert.deepEqual(unexpected, [])
})
