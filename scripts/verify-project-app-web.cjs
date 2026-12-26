// After a production build: node_modules/.bin/electron scripts/verify-project-app-web.cjs
// Optional PROJECT_APP_TEST_RESOURCES points to an offline --dir build. No network, models or user data.
// The imported project, approval choices and data are synthetic. The host, browser, SDK,
// local TypeScript build, child Node process, app storage and release switching are real.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { WebContentsView } = require('electron')
assert.ok(!process.env.PROJECT_APP_REOPEN && !process.argv.includes('--neon'), 'Only a fresh offline profile is allowed')
const { run } = require('./project-app/window.cjs')

// Electron 30 的 View 没有可见性 getter。记录真实 setVisible 成功后的值，保留原实现。
const shown = new WeakMap()
const setVisible = WebContentsView.prototype.setVisible
WebContentsView.prototype.setVisible = function (visible) {
  const result = setVisible.call(this, visible)
  shown.set(this, visible)
  return result
}

const name = '核查时间测试'
const manifest = { api: 2, mode: 'web', id: 'example.web-metrics', version: '1.0.0', name, permissions: ['node'] }
const backend = `import { reduction } from './math/reduction'
export default async function handle(method: string, input: unknown) {
  if (method !== 'reduction' || !Array.isArray(input) || input.length !== 2) throw new Error('Unexpected request')
  return { value: reduction(input[0], input[1]), pid: process.pid }
}`
const client = `import { project, server, storage } from '@agentos/sdk'
import { minutes } from './metrics/data'
import mark from './metrics/mark.svg'
import wasm from './metrics/empty.wasm'
import './screen.css'
const root = document.querySelector('#root')!
root.innerHTML = '<main><small>示例数据 · 第一版</small><h1>核查用时</h1><p id="project"></p><button disabled></button><output></output></main>'
const image = new Image()
image.alt = ''
image.src = mark
document.querySelector('h1')!.prepend(image)
const button = document.querySelector('button')!
const out = document.querySelector('output')!
button.textContent = minutes.join(' → ') + ' 分钟'
function failed(error: unknown) { out.textContent = String(error); out.dataset.error = 'true' }
async function load() {
  const info = await project.get()
  await image.decode()
  const bytes = new Uint8Array(await (await fetch(wasm)).arrayBuffer())
  if (image.naturalWidth !== 20 || bytes.join(',') !== '0,97,115,109,1,0,0,0') throw new Error('Resource mismatch')
  document.querySelector('#project')!.textContent = info.name
  out.textContent = await storage.get<string>('note') || '待核查'
  button.disabled = false
}
button.onclick = async () => {
  try {
    const result = await server.call<{value:number;pid:number}>('reduction', minutes)
    const note = '用时减少 ' + result.value + '%'
    await storage.set('note', note)
    out.dataset.pid = String(result.pid)
    out.textContent = note
  } catch (err) { failed(err) }
}
// 首次渲染紧接 SDK 请求，覆盖挂载就绪与首批调用的时序。
void load().catch(failed)`
let folder, source, entry
const read = file => fs.readFileSync(file, 'utf8')
const writeText = (file, data) => fs.writeFileSync(file, data)
const json = JSON.stringify

run(async ({ base, profile, write }) => {
  folder = join(fs.realpathSync.native(base), 'metrics')
  source = join(folder, '.agentos')
  entry = join(source, 'client', 'main.ts')
  write(join(profile, 'desktop-preferences.json'), {locale: 'zh'})
  for (const dir of ['client/metrics', 'server/math']) fs.mkdirSync(join(source, dir), {recursive: true})
  write(join(source, 'agentos.json'), manifest)
  writeText(entry, client)
  writeText(join(source, 'client/metrics/data.ts'), 'export const minutes = [40, 25]')
  writeText(join(source, 'client/metrics/mark.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><path fill="#1a6267" d="M1 6h7v13H1zM12 1h7v18h-7z"/></svg>')
  // A valid, empty WebAssembly module. Validate local resource transport without enabling code generation.
  fs.writeFileSync(join(source, 'client/metrics/empty.wasm'), Buffer.from([0,97,115,109,1,0,0,0]))
  writeText(join(source, 'client/screen.css'), `
    body { margin: 0; background: #f7f7f8; color: #23262b; font: 16px system-ui; }
    main { max-width: 460px; margin: 6vw auto; padding: 24px; border-radius: 16px; background: white; }
    img { margin-right: 8px; } small { color: #5b6870; } h1 { font-size: 24px; }
    button { padding: 12px 20px; background: #1a6267; color: white; font: inherit; cursor: pointer; border: 0; border-radius: 8px; }
    output { display: block; margin-top: 24px; font-weight: 600; }
  `)
  writeText(join(source, 'server/index.ts'), backend)
  writeText(join(source, 'server/math/reduction.ts'),
    'export const reduction = (a: number, b: number) => (a-b)*100/a')
}, async env => {
  const { main, js, by, wait, click, project, create, profile, output, decisions, dialogs, step, snap, write } = env
  const mount = by('project-app-web') + '[data-state=ready]'
  const settings = by('project-settings')
  const has = selector => js('!!document.querySelector(' + json(selector) + ')')
  const views = () => main.contentView.children.filter(v => v.webContents && !v.webContents.isDestroyed() &&
    v.webContents.getURL().startsWith('agentos-app://'))
  const visible = () => views().filter(v => shown.get(v) === true)
  const page = (view, code) => view.webContents.executeJavaScript(code, true)
  const proof = []
  const record = (check, fields = {}) => {
    step('Web', check)
    proof.push({check, ...fields})
    write(join(output, 'web.json'), {packaged: Boolean(process.env.PROJECT_APP_TEST_RESOURCES), proof})
  }
  const grant = () => {
    decisions.push(opts => opts.message.includes('允许此版本') && opts.detail.includes(source))
    // 只审批嵌入的测试程序，不给外部目录或其他 Node 代码授权。
    decisions.push(opts => opts.message.includes('完整 Node.js') && opts.detail.includes(source) &&
      opts.detail.includes('其他目录') && read(join(source, 'server/index.ts')) === backend)
  }
  async function ready(label, note) {
    await wait(async () => visible().length === 1 && await has(mount), 'visible Web view ' + label, 40000)
    const view = visible()[0]
    await wait(async () => {
      const state = await page(view, `(() => {
        const out = document.querySelector('output')
        return {error: out?.dataset.error, note: out?.textContent, label: document.querySelector('small')?.textContent,
          project: document.querySelector('#project')?.textContent, enabled: document.querySelector('button')?.disabled === false}
      })()`)
      assert.ok(!state.error, 'Initial SDK request failed: ' + state.note)
      return state.label === '示例数据 · ' + label && state.note === note && state.project === name && state.enabled
    }, 'first SDK calls, version and stored note')
    assert.equal(views().length, 1, 'old view must not survive a remount')
    return view
  }
  async function checkRect(view, label) {
    await wait(async () => {
      const rect = await js('document.querySelector(' + json(mount) + ')?.getBoundingClientRect().toJSON()')
      const actual = view.getBounds()
      return rect && rect.width > 100 && rect.height > 100 &&
        ['x','y','width','height'].every(key => Math.abs(rect[key] - actual[key]) <= 2)
    }, 'child matches host bounds ' + label)
    assert.ok(await page(view, 'document.documentElement.scrollWidth <= innerWidth + 1'))
    record(label, {bounds:view.getBounds()})
  }
  async function manage() {
    await project(name, by('project-menu'))
    await click(by('project-settings-open'))
    await wait(async () => await has(settings + '[open]') && !visible().length, 'settings must cover Web content')
    await click(by('project-actions') + ' summary')
  }
  async function closeSettings() {
    await click(settings + ' footer button[type=button]')
    await wait(async () => !await has(settings), 'close settings')
  }
  async function apply(action, expected = 'status') {
    await click(by('project-' + action))
    // 表单其他区域有模型探测状态，不能拿它当构建完成信号。
    const selector = settings + ' form > p[role=' + expected + ']'
    await wait(() => has(selector), action + ' ' + expected, 45000)
    const text = await js('document.querySelector(' + json(selector) + ').innerText.trim()')
    assert.ok(text, 'missing operation feedback')
    await closeSettings()
  }

  grant()
  await create(name, [folder], 'import', folder)
  const first = await ready('第一版', '待核查')
  const firstSession = first.webContents.session
  assert.notEqual(firstSession, main.webContents.session)
  assert.equal(firstSession.isPersistent(), false)
  assert.equal(first.webContents.getURL().includes(folder), false)
  assert.deepEqual(await page(first, `['process','require','desktop','runtimeChat','projectChat','claudeChat','botProfiles','agentMemory']
    .filter(key => typeof window[key] !== 'undefined')`), [])
  assert.equal(await page(first, 'getComputedStyle(document.querySelector("button")).backgroundColor'), 'rgb(26, 98, 103)')
  assert.equal(await page(first, 'document.querySelector("button").textContent'), '40 → 25 分钟')
  record('private browser session, CSS, SVG, WASM bytes and initial SDK calls')
  await checkRect(first, 'desktop')
  await click('button', code => page(first, code))
  await wait(async () => {
    const { error, textContent } = await page(first, '({error:document.querySelector("output").dataset.error,textContent:document.querySelector("output").textContent})')
    assert.ok(!error, 'Backend call failed: ' + textContent)
    return textContent === '用时减少 37.5%'
  }, 'Node response and persisted note')
  const pid = Number(await page(first, 'document.querySelector("output").dataset.pid'))
  assert.ok(Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid)
  await snap('01-web-result', first)
  main.setContentSize(895, 745)
  await wait(() => js('innerWidth < 1050'), 'narrow shell')
  await checkRect(first, 'narrow')
  await snap('02-web-narrow', first)
  main.setContentSize(1280, 840)
  await manage()
  await snap('03-web-settings')
  await closeSettings()
  await wait(() => visible().includes(first), 'same view restored after settings')
  assert.equal(await page(first, 'document.querySelector("output").dataset.pid'), String(pid))
  record('Node result, settings occlusion and state retention')

  const leave = async view => {
    const contents = view.webContents
    await project(name, by('project-new-chat'))
    await wait(async () => !views().length && contents.isDestroyed() &&
      await has('#chat-input') && !await has(mount), 'chat replaces Web view')
  }
  await leave(first)
  await wait(() => {
    try { process.kill(pid, 0); return false } catch (err) { return err.code === 'ESRCH' }
  }, 'idle Node process shut down')
  await project(name)
  const note = '用时减少 37.5%'
  const second = await ready('第一版', note)
  assert.notEqual(second.webContents.session, firstSession)
  record('unmount and remount with fresh browser partition and retained project data')

  const apps = join(profile, 'project-apps')
  const roots = fs.readdirSync(apps).filter(id => fs.existsSync(join(apps, id, 'state.json')))
  assert.equal(roots.length, 1)
  const state = () => JSON.parse(read(join(apps, roots[0], 'state.json')))
  const active = state().active
  assert.ok(active)
  // 无效清单在静态检查时停止，语法错误在构建时停止。二者都不替换正在使用的版本。
  write(join(source,'agentos.json'), {...manifest, mode: 'unknown'})
  const beforeInvalid = dialogs.length
  await manage()
  await apply('update', 'alert')
  assert.equal(dialogs.length, beforeInvalid)
  assert.equal(state().active, active)
  write(join(source,'agentos.json'), manifest)
  writeText(entry, 'const broken: =')
  await manage()
  grant()
  await apply('update', 'alert')
  assert.equal(state().active, active)
  assert.equal(state().staged, undefined)
  assert.equal(await ready('第一版', note), second)
  record('invalid manifest and build failure preserve the active release')

  // 真实启动超时，不注入失败事件。没有首屏内容的候选不得提交。
  writeText(entry, "document.title = '尚未完成首屏'; document.getElementById('root')!.innerHTML = '<div></div><p hidden>尚未完成</p>'")
  await manage()
  grant()
  await apply('update')
  await wait(() => has('.project-app-home__notice[role=alert]'), 'startup failure and recovery', 45000)
  assert.match(await js('document.querySelector(".project-app-home__notice").textContent'), /上一版/)
  await ready('第一版', note)
  assert.equal(state().active, active)
  assert.equal(state().staged, undefined)
  await snap('04-web-fallback')
  record('empty first render rolls back without losing the note')

  const next = client.replace('第一版', '第二版')
  writeText(entry, next)
  await manage()
  grant()
  await apply('update')
  const latest = await ready('第二版', note)
  assert.notEqual(state().active, active)
  assert.equal(state().previous, active)
  await snap('05-web-updated', latest)
  await manage()
  decisions.push(opts => opts.message.includes('只恢复应用代码') && opts.detail.includes('备份'))
  await apply('rollback')
  const restored = await ready('第一版', note)
  assert.equal(state().active, active)
  assert.equal(read(entry), next, 'restore must not overwrite unpublished local source')
  assert.ok(dialogs.every(d => d.allow))
  await leave(restored)
  record('explicit rollback retains storage and local source, final view closed')
})
