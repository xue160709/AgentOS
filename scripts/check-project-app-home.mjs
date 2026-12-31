// Standalone Chrome check. Build the real QuickJS worker, React guest and native host
// from the working tree. Only desktop IPC and the optional business-page kit are fixtures.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build, transform } from 'esbuild'

const chrome = process.env.CHROME_BIN || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome')
async function bundle(entry) {
  const result = await build({
    entryPoints: [entry], bundle: true, jsx: 'automatic', format: 'iife', target: 'chrome124',
    minify: true, write: false, define: { 'process.env.NODE_ENV': '"production"' },
  })
  return result.outputFiles[0].text
}

// The production compiler gives the guest a table of CommonJS factories.
async function application(tsx) {
  const { code } = await transform(tsx, { loader: 'tsx', jsx: 'automatic', format: 'cjs', target: 'es2022' })
  return "globalThis.startProjectApp({'client/App':function(require,module,exports){\n" + code + "\n}});"
}

const [guest, worker, regular, broken, crash] = await Promise.all([
  bundle('scripts/project-app/guest/index.js'),
  bundle('scripts/project-app/isolate/worker.js'),
  application(String.raw`
    import { useState, useEffect } from 'react'
    import { Page, Section, Stack, Button, Text, Badge, Input, Editor, Select, Calendar, Markdown, Modal, Table } from '@agentos/ui'
    import * as sdk from '@agentos/sdk'
    // This request intentionally precedes the first tree. It must not reach IPC until ready.
    const early = sdk.project.get()
    export default function App() {
      const [name, setName] = useState('Loading')
      const [text, setText] = useState('')
      const [note, setNote] = useState('')
      const [choice, setChoice] = useState('a')
      const [day, setDay] = useState('2026-12-24')
      const [modal, setModal] = useState(false)
      useEffect(() => {
        early.then(async info => {
          const globals = ['window','parent','document','self','postMessage','fetch','XMLHttpRequest','WebSocket',
            'Worker','navigator','indexedDB','localStorage','process','require','Buffer','desktop','electron']
          const exposed = globals.filter(key => typeof globalThis[key] !== 'undefined')
          let blocked = 0
          try { window.desktop } catch { blocked++ }
          try { await fetch('data:text/plain,local') } catch { blocked++ }
          try { require('node:fs') } catch { blocked++ }
          try { require('electron') } catch { blocked++ }
          const methods = Object.entries(sdk).filter(([k]) => k !== 'default').flatMap(([group, entries]) =>
            Object.keys(entries).map(key => group + '.' + key))
          await sdk.database.updateCell('primary', 'demo.db', 'section', 23, 'count', 2, 1)
          await sdk.storage.set('proof', { name: info.name, locale: info.locale, blocked, exposed, methods })
          setName(info.name)
        })
      }, [])
      return <Page title={name} actions={<Button label="Open modal" onClick={() => setModal(true)}>Open</Button>}>
        <Section title="真实页面"><Stack>
          <Input label="Name" value={text} onChange={next => { if (!next.endsWith('!')) setText(next) }}/>
          <Editor label="Notes" value={note} onChange={setNote}/>
          <Select label="Choice" value={choice} options={[{value:'a',label:'A'},{value:'b',label:'B'}]} onChange={setChoice}/>
          <Badge>{[text,note,choice,day].join('|')}</Badge>
          <Text>{'</script><img src=x>'}</Text>
          <Markdown text={'中文内容<img src="not-allowed">'}/>
          <Table columns={['日']} rows={[[<Text strong>{day}</Text>]]}/>
          <Calendar month="2026-12" value={day} counts={{'2026-12-21':3}} onChange={setDay}/>
          {modal && <Modal title="Sample" onClose={() => setModal(false)}><Text>{text}</Text></Modal>}
        </Stack></Section>
      </Page>
    }
  `),
  application("export default function Broken(){ throw Error('broken-render') }"),
  application(`
    import { Page, Button } from '@agentos/ui'
    export default function Crash() {
      return <Page title="Crash"><Button label="Crash" onClick={() => setTimeout(() => {throw Error('late-error')}, 5)}>Crash</Button></Page>
    }
  `),
])

// The guest can send arbitrary JSON, but the host owns the component and SDK allowlists.
const node = (type, props = {}) => ({ key: 1, type, props, children: [] })
const tree = (nodes, ack = 0) => 'send(' + JSON.stringify({ tree: nodes, ack }) + ')'
const scripts = {
  regular, broken, crash,
  protocol: `
    const rejected = []
    globalThis.deliver = data => {
      if (data.id > 5) return
      if (data.ok !== false || !data.message) throw Error('request not rejected')
      rejected.push(data.id)
      if (rejected.length === 5) send({ id: 6, method: 'storage.set', args: ['blocked', rejected] })
    }
    send({id: 1, method: 'reading.call', args: []})
    send({id: 2, method: 'writing.call', args: []})
    send({id: 3, method: 'desktop.open', args: []})
    send({id: 4, method: 'project.get', args: {}})
    send({id: 5, method: 'project.get', args: Array(9).fill(0)})
    send({id: 5, method: 'project.get', args: []})
    send({id: -1, method: 'project.get', args: []})
    send({id: '7', method: 'project.get', args: []})
    send({tree:[{key:1,type:'Page',props:{title:'Protocol'},children:[]}],ack:0})
  `,
  invalidMessage: 'send([])',
  unsupported: tree([node('iframe')]),
  invalidProps: tree([node('Text', { dangerouslySetInnerHTML: { __html: '<b>bad</b>' } })]),
  duplicateKeys: tree([node('Text'), node('Text')]),
  invalidHandler: tree([node('Button', { onClick: 'run' })]),
  futureAck: tree([node('Page')], 1),
  readerDenied: tree([node('Reader', { page: 'calendar' })]),
  invalidUrl: tree([node('Reader', { page: 'reports', initialUrl: '//outside.invalid' })]),
  reader: tree([node('Reader', { page: 'calendar', initialUrl: '/2026-12' })]),
  writing: tree([node('Writing', { initialUrl: '/draft' })]),
  // A malformed Table reaches React but cannot mount. The native error boundary must reject it.
  nativeError: tree([node('Table', { columns: [] })]),
}

const contents = String.raw`
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { I18nProvider, LOCALE_STORAGE_KEY } from './src/i18n/i18n'
import { ProjectAppHome } from './src/project-app/ProjectAppHome'
import { PROJECT_APP_METHODS } from './src/project-app/contract'
import './src/theme/tokens.css'
import './src/styles/buttons.css'

const locale = location.hash.slice(1)
document.documentElement.lang = locale
localStorage.setItem(LOCALE_STORAGE_KEY, locale)
const root = createRoot(document.querySelector('#root'))
const handlers = new Set(), logs = [], issued = [], errors = []
const calls = (op, session) => logs.filter(row => row.op === op && (!session || row.session === session))
const emit = payload => flushSync(() => handlers.forEach(handler => handler(payload)))
const find = selector => document.querySelector(selector)
const expect = (ok, reason) => { if (!ok) throw Error(reason) }
const same = (a,b,label) => expect(JSON.stringify(a) === JSON.stringify(b), label + ': ' + JSON.stringify(a))
const click = selector => flushSync(() => find(selector).click())
const pause = ms => new Promise(done => setTimeout(done, ms))
const wait = async (condition, why) => {
  const end = Date.now() + 8000
  do {
    if (condition()) return
    await pause(15)
  } while (Date.now() < end)
  throw Error(why + ' / ' + find('#root').textContent.slice(0,140))
}
const observer = new MutationObserver(records => {
  for (const record of records) for (const node of record.addedNodes) {
    if (node.nodeType === 1 && (node.matches('iframe,webview') || node.querySelector('iframe,webview'))) errors.push('embedded frame')
  }
})
observer.observe(find('#root'), { childList:true, subtree:true })
const draw = (id='A', folder='x', navigationId) => flushSync(() => root.render(
  <StrictMode><I18nProvider><ProjectAppHome navigationId={navigationId} project={{
    id, name:id, path:'/' + folder, space:{folders:[{id:folder,name:folder,path:'/'+folder}],home:{appId:'fixture',root:'/src',enabled:true}},
  }} onDevelop={() => logs.push({op:'develop'})} onSettings={() => logs.push({op:'settings'})}/>
  </I18nProvider></StrictMode>))
let deferred, opening, enabled = true, result
const failures = []
window.desktop = {
  onProjectAppNotice(handler) { handlers.add(handler); return () => handlers.delete(handler) },
  async projectApp(cmd) {
    logs.push(cmd)
    if (cmd.op === 'open') {
      const id = cmd.projectId
      if (cmd.resume) enabled = true
      if (!enabled) return {ok:true, value:{stopped:true}}
      if (id === 'denied') return {ok:false, message:'open-denied'}
      if (id === 'installing' && !calls('cancelRun').length)
        return await new Promise(done => opening = () => done({ok:false,message:'build-cancelled'}))
      const session = id + '-' + calls('open').length
      issued.push(session)
      const permissions = ['sqlite.write']
      if (['reader','invalidUrl','protocol'].includes(id)) permissions.push('reading')
      if (['writing','protocol'].includes(id)) permissions.push('writing')
      const mount = {
        session, manifest:{id:'fixture',api:1,version:'1.0.0',name:id,permissions},
        worker: WORKER, script: GUEST + '\n;' + (SCRIPTS[id] || SCRIPTS.regular), revision:session,
      }
      if (id === 'late') await new Promise(done => deferred = done)
      if (id === 'switching' && cmd.navigationId === 'today') await new Promise(done => opening = done)
      return {ok:true, mount}
    }
    if (cmd.op === 'cancelRun') opening()
    if (cmd.op === 'ready') {
      if (!find('.project-app-native[hidden]')?.firstElementChild) errors.push('ready before native mount')
      await pause(10)
      if (cmd.session.startsWith('refused-')) return {ok:false,message:'candidate-rejected'}
      logs.push({op:'confirmed',session:cmd.session})
    }
    if (cmd.op === 'call') {
      if (!calls('confirmed',cmd.session).length || calls('close',cmd.session).length) errors.push('unauthorized IPC')
      if (cmd.method === 'project.get') return {ok:true,value:{name:cmd.session,locale}}
      if (cmd.method === 'storage.set' && cmd.args[0] === 'proof') result = cmd.args[1]
    }
    if (cmd.op === 'failed') failures.push(cmd.session)
    return {ok:true}
  }
}

const shown = async id => {
  await wait(() => result?.name.startsWith(id+'-') && find('.project-app-native:not([hidden]) h1')?.textContent === result.name, 'open '+id)
  return result.name
}
const input = async (stage, selector) => {
  const element = find(selector)
  element.focus()
  document.title = stage
  await wait(() => window.completed === stage, 'Chrome input '+stage)
  expect(element === find(selector) && element === document.activeElement, 'field replaced or focus lost '+stage)
  return element
}
const expectFailure = async (id, phrase) => {
  draw(id)
  await wait(() => failures.at(-1)?.startsWith(id+'-') && find('[role=alert] button'), 'failure '+id)
  const session = failures.at(-1)
  const rejected = calls('failed',session)
  expect(rejected.length === 1 && (!phrase || rejected[0].message.includes(phrase)), id+' detail '+rejected[0]?.message)
  expect(!calls('ready',session).length && !calls('call',session).length, id+' accepted before validation')
  expect(!find('.project-app-native'),id+' left a live page')
}

try {
  draw()
  const first = await shown('A')
  expect(calls('open').length===1 && calls('ready').length===1 && handlers.size===1, 'duplicate StrictMode initialization')
  expect(result.name===first && result.locale===locale && result.exposed.length===0 && result.blocked===4,'QuickJS boundaries '+JSON.stringify(result))
  same(result.methods.sort(),Object.keys(PROJECT_APP_METHODS).filter(k=>!/^(reading|writing)\./.test(k)).sort(),'SDK registration')
  const initial = calls('call',first)
  same(initial.map(c=>c.method),['project.get','database.updateCell','storage.set'],'SDK calls')
  same(initial[1].args,['primary','demo.db','section',23,'count',2,1],'database arguments')
  const original = find('.project-app-native')
  expect(original.dataset.content==='controls' && original.querySelector('main h1') && !find('iframe,webview'),'native host')
  expect(original.clientWidth===find('#root').clientWidth && original.clientHeight===find('#root').clientHeight, 'native geometry')
  expect(getComputedStyle(original).fontFamily.includes('apple'), 'host font')
  expect(find('article').textContent.trim()==='中文内容' && !find('img') && original.textContent.includes('</script><img src=x>'),'text / Markdown isolation')
  const onDay = 'button[aria-label="2026-12-21 · 3"]'
  click(onDay)
  await wait(() => find(onDay).getAttribute('aria-pressed')==='true' && find('td strong')?.textContent==='2026-12-21','calendar event')
  const typed = 'abcdefghijklmnopqrstuvwxyz中文输入'
  const name = await input('TYPE','input[aria-label=Name]')
  await wait(() => name.value===typed && find('.badge').textContent===typed+'||a|2026-12-21','continuous typing')
  await input('REJECT','input[aria-label=Name]')
  await wait(() => name.value===typed,'rejected change not acknowledged')
  const note = await input('EDITOR','textarea[aria-label=Notes]')
  await wait(() => note.value==='第一行\n第二行' && find('.badge').textContent.includes(note.value),'multiline edit')
  const select = find('select')
  select.value='b'
  select.dispatchEvent(new Event('change',{bubbles:true}))
  await wait(() => find('.badge').textContent===typed+'|第一行\n第二行|b|2026-12-21','choice event')
  expect(!document.querySelector('.project-app-native main > header button'), 'native page heading has no toolbar')
  expect(!!document.querySelector('.project-app-native main > footer button[aria-label="Open modal"]'), 'secondary actions follow content')
  click('button[aria-label="Open modal"]')
  await wait(() => find('dialog[open]')?.textContent.includes(typed),'modal open')
  expect(find('dialog button').dataset.mmLabel===(locale==='zh'?'关闭':'Close'),'localized modal')
  click('dialog button')
  await wait(() => !find('dialog'),'modal close')
  expect(find('input')===name && name.value===typed,'modal lost field identity')
  emit({projectId:'B',changed:true})
  emit({projectId:'A',error:'warning'})
  expect(find('.project-app-native')===original && find('[role=alert]').textContent.includes('warning'),'nonblocking warning')
  click('[role=alert] button')
  expect(!find('[role=alert]'),'dismiss')
  emit({projectId:'A',changed:true})
  const second = await shown('A')
  expect(first!==second && find('.project-app-native')!==original && calls('close',first).length===1,'replace mount')
  enabled = false
  emit({projectId:'A',stopped:true})
  expect(!find('.project-app-native') && calls('close',second).length===1,'stop')
  draw('B')
  await wait(() => find('.btn-primary'),'persistent stop')
  expect(!calls('open').at(-1).resume,'implicit resume')
  click('.btn-primary')
  await shown('B')
  expect(calls('open').at(-1).resume,'explicit resume')
  draw('late')
  await wait(() => deferred,'pending open')
  const late=issued.at(-1)
  draw('C')
  deferred()
  const c1 = await shown('C')
  expect(calls('close',late).length===1 && !calls('ready',late).length,'late mount')
  draw('C','y')
  const c2 = await shown('C')
  expect(c1!==c2 && calls('close',c1).length===1,'folder rebind')

  draw('installing')
  await wait(() => opening, 'pending build')
  emit({projectId:'installing',startup:{stage:'install',jobId:'this-build'}})
  emit({projectId:'unrelated',startup:{stage:'client',jobId:'other-build'}})
  const cancel = '.project-app-home__status[role=status] button'
  await wait(() => find(cancel), 'long build cancellation')
  expect(find(cancel).textContent === (locale === 'en' ? 'Cancel build' : '取消构建'), 'localized cancel')
  click(cancel)
  await wait(() => find('[role=alert]')?.textContent.includes('build-cancelled'), 'cancelled build')
  same(calls('cancelRun'), [{op:'cancelRun',id:'this-build'}], 'specific build only')
  click('.btn-primary')
  await shown('installing')

  opening = undefined
  draw('switching','x','today')
  await wait(() => opening, 'slow first mount')
  const openingSession = issued.at(-1)
  draw('switching','x','reports')
  draw('switching','x','research')
  await pause(30)
  const switchRequests = () => calls('open').filter(c => c.projectId==='switching').map(c => c.navigationId)
  same(switchRequests(), ['today'], 'no parallel opens')
  const ticket = calls('open').at(-1).openingId
  same(calls('openingNavigate').map(c=>[c.openingId,c.navigationId]), [[ticket,'reports'],[ticket,'research']], 'update the pending request')
  opening()
  await shown('switching')
  same(switchRequests(), ['today','research'], 'latest requested column')
  expect(calls('close',openingSession).length===1 && !calls('ready',openingSession).length,'discard outdated column')

  draw('protocol')
  await wait(() => calls('call').some(c=>c.args[0]==='blocked'),'protocol rejection replies')
  const protocolCalls = calls('call',issued.at(-1))
  same(protocolCalls.map(c=>[c.method,...c.args]),[['storage.set','blocked',[1,2,3,4,5]]],'forged SDK messages')
  for (const id of ['invalidMessage','unsupported','invalidProps','duplicateKeys','invalidHandler',
    'futureAck','readerDenied','invalidUrl','nativeError']) await expectFailure(id)
  await expectFailure('reader')
  await expectFailure('writing')
  await expectFailure('broken','broken-render')
  click('.project-app-home__actions .btn-ghost')
  click('.project-app-home__actions button:last-child')
  expect(calls('develop').length===1 && calls('settings').length===1,'recovery actions')
  draw('crash')
  await wait(() => find('.project-app-native:not([hidden]) button[aria-label=Crash]'),'event crash fixture')
  const crashed=issued.at(-1)
  click('button[aria-label=Crash]')
  await wait(() => calls('failed',crashed).some(c=>c.message.includes('late-error')) && calls('close',crashed).length===1,'async failure')
  draw('denied')
  await wait(() => find('[role=alert]')?.textContent.includes('open-denied'),'open denial')
  expect(!find('.project-app-native'),'live page after denial')
  draw('refused')
  await wait(() => find('[role=alert]')?.textContent.includes('candidate-rejected'),'activation denial')
  expect(!calls('call',issued.at(-1)).length,'candidate issued calls before approval')
  draw('server')
  const server = await shown('server')
  emit({projectId:'server',failed:true,error:'process-stopped'})
  expect(!find('.project-app-native') && find('[role=alert]')?.textContent.includes('process-stopped'),'backend death')
  expect(document.querySelectorAll('[role=alert]').length===1,'duplicate error')
  click('.btn-primary')
  const restarted = await shown('server')
  expect(server!==restarted,'restart')
  emit({projectId:'server',changed:true,error:'previous-version'})
  const restored = await shown('server')
  expect(restored!==restarted && find('[role=alert]')?.textContent.includes('previous-version'),'rollback remount')
  root.unmount()
  await pause(25)
  observer.disconnect()
  expect(handlers.size===0 && !find('#root').childElementCount,'cleanup')
  same(calls('close').map(c=>c.session).sort(),issued.slice().sort(),'every session closed once')
  same(errors,[],'host invariants')
  window.report = { width:innerWidth, dark:matchMedia('(prefers-color-scheme: dark)').matches, mounts:issued.length,
    expectedFailures:failures.length, closed:calls('close').length, input:typed }
  document.title='PASS'
} catch (error) {
  document.title='FAIL '+error.message+' '+JSON.stringify(logs.slice(-7).map(c=>[c.op,c.session,c.method,c.message]))
}
`

async function compileHost(dir) {
  await build({
    jsx:'automatic', stdin:{ contents, resolveDir:process.cwd(), loader:'tsx' },
    bundle:true, format:'esm', outfile:join(dir,'app.js'), target:'chrome124',
    define:{
      'process.env.NODE_ENV':'"development"', 'import.meta.env':'{}',
      GUEST:JSON.stringify(guest), WORKER:JSON.stringify(worker), SCRIPTS:JSON.stringify(scripts),
    },
    logOverride: { 'duplicate-object-key':'silent' },
  })
  await writeFile(join(dir,'index.html'), '<!doctype html><meta charset="utf-8"><title>loading</title>' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'self\' \'unsafe-inline\'; script-src \'self\' \'wasm-unsafe-eval\'; worker-src blob:; connect-src data:; font-src data:">' +
    '<link rel="stylesheet" href="app.css"><style>body{margin:0}#root{height:480px;width:100%;display:flex}</style>' +
    '<div id="root"></div><script type="module" src="app.js"></script>')
}

// Use Chrome input events. Reassigning .value would bypass the browser's selection,
// focus, composition and the controlled input's pending edits.
async function type(stage, command) {
  if (stage === 'TYPE') {
    const events = []
    for (const key of 'abcdefghijklmnopqrstuvwxyz') {
      const code = 'Key'+key.toUpperCase()
      events.push(command('Input.dispatchKeyEvent',{type:'keyDown',key,code,text:key}))
      events.push(command('Input.dispatchKeyEvent',{type:'keyUp',key,code}))
    }
    await Promise.all(events)
    await command('Input.imeSetComposition',{ text:'zhongwen',selectionStart:8,selectionEnd:8 })
    await command('Input.insertText',{ text:'中文输入' })
  } else if (stage === 'REJECT') {
    await command('Input.insertText',{text:'!'})
  } else {
    await command('Input.insertText',{text:'第一行\n第二行'})
  }
  await command('Runtime.evaluate',{expression:'window.completed='+JSON.stringify(stage)})
}
async function check(width, locale) {
  const browser = spawn(chrome, ['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--user-data-dir=' + join(dir,locale), '--allow-file-access-from-files', '--window-size=' + width + ',560',
    ...(locale === 'en' ? ['--force-dark-mode'] : []), '--remote-debugging-pipe','about:blank'],
    {stdio:['ignore','ignore','ignore','pipe','pipe']})
  let counter = 0, pending = ''
  const requests = new Map(), exceptions = []
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++counter
    requests.set(id, {resolve, reject})
    browser.stdio[3].write(JSON.stringify({id,method,params,sessionId}) + '\0')
  })
  browser.stdio[4].setEncoding('utf8')
  browser.stdio[4].on('data', chunk => {
    const lines = (pending + chunk).split('\0')
    pending = lines.pop()
    for (const line of lines) {
      const message = JSON.parse(line)
      if (message.method==='Runtime.exceptionThrown') {
        const problem=message.params.exceptionDetails
        exceptions.push(problem.exception?.description || problem.text)
      }
      const request = requests.get(message.id)
      if (!request) continue
      requests.delete(message.id)
      if (message.error) request.reject(Error(message.error.message))
      else request.resolve(message.result)
    }
  })
  browser.on('exit', () => { for (const { reject } of requests.values()) reject(Error('Browser closed')) })
  const timeout = setTimeout(() => browser.kill(), 50000)
  try {
    const {targetId} = await send('Target.createTarget', {url:'about:blank'})
    const {sessionId} = await send('Target.attachToTarget',{targetId,flatten:true})
    await send('Runtime.enable',{},sessionId)
    await send('Emulation.setDeviceMetricsOverride',{width,height:560,deviceScaleFactor:1,mobile:false},sessionId)
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:locale==='en'?'dark':'light'}]},sessionId)
    await send('Page.navigate', {url:pathToFileURL(join(dir,'index.html')).href + '#' + locale},sessionId)
    const command = (method,params={}) => send(method,params,sessionId)
    const steps = new Set()
    let result = ''
    for (let i=0;i<720;i++) {
      await new Promise(ok=>setTimeout(ok,55))
      result = (await command('Runtime.evaluate',{expression:'document.title',returnByValue:true})).result.value
      if (!result || result==='loading') continue
      if (['TYPE','REJECT','EDITOR'].includes(result)) {
        if (!steps.has(result)) {
          steps.add(result)
          await type(result,command)
        }
        continue
      }
      break
    }
    assert.equal(result, 'PASS')
    assert.deepEqual([...steps],['TYPE','REJECT','EDITOR'])
    const report = (await command('Runtime.evaluate',{expression:'window.report',returnByValue:true})).result.value
    assert.equal(report.width, width)
    assert.equal(report.dark, locale==='en')
    assert.deepEqual(exceptions, [], 'Unhandled browser exceptions')
    console.log('ProjectAppHome native / QuickJS', locale, 'PASS', report)
  } finally {
    clearTimeout(timeout)
    if (browser.exitCode === null && !browser.signalCode) {
      await new Promise(done => { browser.once('exit', done); browser.kill() })
    }
  }
}
const dir = await mkdtemp(join(tmpdir(), 'agentos-project-native-'))
try {
  await compileHost(dir)
  await check(390, 'zh')
  await check(850, 'en')
} finally {
  await rm(dir, {recursive:true, force:true, maxRetries:3})
}
