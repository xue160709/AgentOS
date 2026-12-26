// Exercise the production dialog in isolation. Only the native directory picker and IPC are fakes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const dir = await mkdtemp(join(tmpdir(), 'agentos-project-settings-'))
const chrome = process.env.CHROME_BIN || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome')
const contents = `
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { I18nProvider, LOCALE_STORAGE_KEY } from './src/i18n/i18n'
import './src/theme/tokens.css'
import './src/styles/base.css'
import './src/styles/buttons.css'
import { ProjectSettingsDialog } from './src/components/ProjectSettingsDialog'
import { useThreadDirectoryMissing } from './src/components/chat/thread-directory'
import { threadChatStore } from './src/components/chat/thread-chat-state-store'

const root = createRoot(document.querySelector('#app'))
const narrow = location.hash === '#narrow'
localStorage.setItem(LOCALE_STORAGE_KEY, narrow ? 'en' : 'zh')
for (const sheet of document.styleSheets) for (const rule of sheet.cssRules) {
  if (rule instanceof CSSMediaRule && rule.conditionText.includes('prefers-color-scheme: dark'))
    rule.media.mediaText = narrow ? 'all' : 'not all'
}
const saved = [], calls = []
let closed = false
const primary = '/Users/example/Projects/课程制作'
const secondary = '/Volumes/Media/素材库'
const source = '/Users/example/Projects/项目应用'
const picks = [undefined, primary, primary, secondary, source]
let secondaryOnline = true
window.desktop = {
  pickProjectDirectory: async () => picks.shift(),
  validateProjectPaths: async ([path]) => ({ [path]: path === secondary && secondaryOnline }),
  projectApp: async command => { if(command.op==='pages.list')return {ok:true,value:[]}; calls.push(command); return {ok: true} },
}
const expect = (value, message) => { if (!value) throw Error(message) }
const get = name => document.querySelector('[data-testid="project-' + name + '"]')
const getCollection = name => document.querySelector('[data-testid="collection-' + name + '"]')
const tick = () => new Promise(resolve => setTimeout(resolve, 20))
const click = async name => { get(name).click(); await tick() }
const clickCollection = async name => { getCollection(name).click(); await tick() }
const choose = async value => {
  get('home').value = value
  get('home').dispatchEvent(new Event('change', { bubbles: true }))
  await tick()
}
let key = 0
const render = (props, strict = false) => {
  const tree = <I18nProvider>
    <ProjectSettingsDialog key={++key} canDevelop={true} onClose={() => closed=true}
      onSave={async (command, develop) => saved.push({command, develop})} {...props} />
  </I18nProvider>
  flushSync(() => root.render(strict ? <StrictMode>{tree}</StrictMode> : tree))
}
function ThreadInput({ id, linked }) {
  const project = { path: primary, pathMissing: true, space: {
    folders: linked ? [{ path: primary }, { path: secondary }] : [{ path: primary }],
  }}
  return <button disabled={useThreadDirectoryMissing(project, id)}>Send</button>
}
async function checkChatDirectory() {
  const select = async (id, linked = true) => {
    flushSync(() => root.render(<ThreadInput id={id} linked={linked} />))
    await tick()
  }
  const disabled = () => document.querySelector('#app button').disabled
  threadChatStore.set('old', { cwd: secondary, model: '', items: [] })
  await select('old')
  expect(!disabled(), 'online old chat blocked by missing primary')
  await select('new')
  expect(disabled(), 'new chat bypassed missing primary')
  await select(undefined)
  expect(disabled(), 'project home bypassed missing primary')
  await select('old', false)
  expect(disabled(), 'unlinked folder allowed')
  secondaryOnline = false
  await select('old')
  expect(disabled(), 'offline chat allowed')
  secondaryOnline = true
  window.dispatchEvent(new Event('focus'))
  await tick()
  expect(!disabled(), 'reconnected chat still blocked')
}
async function check() {
  await checkChatDirectory()
  render({})
  expect(get('settings').open && get('save').disabled, 'initial dialog')
  await click('folder-add')
  expect(!get('folder') && get('save').disabled, 'cancel must not apply a folder')
  await click('folder-add')
  expect(get('name').value === '课程制作' && !get('save').disabled, 'name defaults to primary')
  await click('folder-add')
  expect(document.querySelector('[role="alert"]') && document.querySelectorAll('li').length === 1, 'duplicate folder')
  await click('folder-add')
  await click('primary')
  const [nav, chat] = get('settings').querySelectorAll('.project-navigation-options input')
  expect(!nav.checked && chat.checked, 'regular defaults')
  nav.click()
  await tick()
  chat.click()
  await tick()
  await choose('create')
  expect(get('settings').textContent.includes('.agentos/pages/home') &&
    get('settings').textContent.includes(narrow ? 'reused' : '复用'), 'source fallback missing')
  await click('save')
  expect(saved.length === 1 && saved[0].develop && saved[0].command.paths[0] === secondary, 'new project command')
  expect(saved[0].command.showInNavigation === true && saved[0].command.allowNewChat === false, 'navigation flags')
  await choose('import')
  expect(get('save').disabled, 'source is mandatory')
  await click('source')
  await click('save')
  expect(saved[1].command.source === source && !saved[1].develop, 'import command')
  await click('unlink')
  await choose('default')
  await click('save')
  expect(saved[2].command.paths.length === 1 && !('source' in saved[2].command), 'stale import field')
  get('settings').dispatchEvent(new Event('cancel', {cancelable: true}))
  expect(closed && saved.length === 3, 'cancel submitted the form')
  const paths = narrow ? ['/Users/example/Notes', '/Volumes/External/ReportArchive/December'] : [primary, secondary]
  const editing = {project: {id:'p', name:narrow ? 'Writing desk' : '课程制作', path:paths[0], space: {
    folders: paths.map((path, index) => ({ path, id:String(index), name:path.split('/').pop() })),
    home: { enabled:true, root:paths[0]+'/.agentos', appId:'sample' },
  }}}
  render(editing)
  get('actions').open = true
  for (const op of ['update','rollback','stop','revoke']) {
    await click(op)
    if (op === 'update' || op === 'rollback') {
      const status = get('settings').querySelector('[role="status"]').textContent
      expect(status.includes(narrow ? 'once project home opens successfully' : '项目首页打开成功后'), op + ' activation timing')
      expect(status.includes(op === 'update' ? narrow ? 'Build ready' : '已构建' : narrow ? 'previous version' : '上一版'), op + ' readiness')
    }
  }
  expect(calls.length === 4 && calls.every(c => c.projectId === 'p') && saved.length === 3, 'lifecycle handling')
  await choose('detach')
  await click('save')
  expect(saved[3].command.home === 'detach' && saved[3].command.projectId === 'p', 'detach wrong project')
  await choose('use')
  const relocated = '/Volumes/Remounted/Documents'
  picks.push('/Volumes/Remounted/First', relocated, '/Users/example/Unrelated')
  await click('relocate')
  await click('relocate')
  await click('primary')
  await click('save')
  expect(saved[4].command.paths[1] === relocated &&
    JSON.stringify(saved[4].command.folderIds) === JSON.stringify([null,'0']), 'relocation lost identity after reorder')
  await click('unlink')
  await click('folder-add')
  await click('save')
  expect(saved[5].command.paths[1] === '/Users/example/Unrelated' &&
    !('folderIds' in saved[5].command), 'new folder inherited removed identity')

  render(editing)
  const dialog = get('settings')
  get('actions').open = true
  const fieldset = dialog.querySelector('fieldset')
  expect(innerWidth === (narrow ? 390 : 920), 'incorrect viewport width')
  const scroller = fieldset.parentElement
  const footer = dialog.querySelector('footer')
  expect(scroller.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top, 'footer overlap')
  scroller.scrollTop = scroller.scrollHeight
  const revoke = get('revoke').getBoundingClientRect()
  expect(revoke.height > 0 && revoke.bottom <= scroller.getBoundingClientRect().bottom, 'last control obscured')
  expect(fieldset.scrollWidth <= fieldset.clientWidth + 1, 'fieldset overflow')
  expect(dialog.scrollWidth <= dialog.clientWidth + 1, 'dialog overflow')
  expect(get('save').getBoundingClientRect().bottom <= window.innerHeight, 'footer outside window')
  expect(document.documentElement.scrollWidth <= innerWidth, 'workspace overflow')
  expect(getComputedStyle(document.documentElement).colorScheme.includes(narrow ? 'dark' : 'light'), 'theme mismatch')
  parent.postMessage('PASS', '*')
}
check().catch(error => parent.postMessage('FAIL ' + error.message, '*'))
`
await build({
  stdin: { contents, loader: 'tsx', resolveDir: process.cwd() },
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{}' }, jsx: 'automatic', logOverride: { 'duplicate-object-key': 'silent' },
  outfile: join(dir, 'dialog.js'), bundle: true,
})
const css = await readFile(join(dir, 'dialog.css'), 'utf8')
await writeFile(join(dir, 'dialog.html'), '<!doctype html><meta charset="utf-8"><style>' + css +
  '</style><div id="app"></div><script>window.onerror = msg => parent.postMessage("Error " + msg, "*")</script><script src="dialog.js"></script>')
for (const [mode, size] of [['narrow','390,600'], ['wide','920,760']]) {
  // Headless Chrome can clamp the top-level viewport independently of the PNG size.
  const [width, height] = size.split(',')
  await writeFile(join(dir, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Loading</title>' +
    '<style>body{margin:0}iframe{border:0;display:block}</style><script>onmessage = event => { if (event.source === frames[0]) document.title = event.data }</script>' +
    '<iframe width="' + width + '" height="' + height + '" src="dialog.html#' + mode + '"></iframe>')
  const file = join(dir, mode + '.png')
  const output = execFileSync(chrome, [
    '--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking', '--virtual-time-budget=5000',
    '--user-data-dir=' + join(dir, mode), '--window-size=' + size, '--screenshot=' + file, '--dump-dom',
    pathToFileURL(join(dir, 'index.html')).href + '#' + mode,
  ], { timeout: 30000, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] })
  console.log(file)
  assert.equal(output.match(/<title>(.*?)<\/title>/)?.[1], 'PASS')
}
