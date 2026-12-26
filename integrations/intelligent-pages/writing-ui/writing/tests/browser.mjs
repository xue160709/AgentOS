// Local-only smoke of native and opaque mounts. All service responses are synthetic.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const chrome = process.env.CHROME_BIN || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome')
const dir = await mkdtemp(join(tmpdir(),'agentos-writing-page-'))
const shots = process.argv.includes('--screenshots') ? await mkdtemp(join(tmpdir(),'agentos-writing-previews-')) : undefined
if (shots) console.log('Screenshots', shots)
const files = await build({
  entryPoints:[fileURLToPath(new URL('browser-fixture.tsx',import.meta.url))], bundle:true, format:'iife', jsx:'automatic',
  loader:{'.woff':'dataurl','.woff2':'dataurl','.ttf':'dataurl'}, target:'chrome124', minify:true,
  write:false, outfile:'writer.js', define:{'process.env.NODE_ENV':'"production"'},
})
const source = ext => files.outputFiles.find(file=>file.path.endsWith(ext)).contents
const nonce = 'YXBwLXRlc3QtaGFybmVzcw=='
const frame = `<!doctype html><html lang="zh"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:">
<style>${Buffer.from(source('.css')).toString('utf8').replace(/<\/style/gi,'<\\/style')}</style>
<div id="app"><div id="root" class="ip-root"></div></div>
<script nonce="${nonce}" src="data:text/javascript;charset=utf-8;base64,${Buffer.from(source('.js')).toString('base64')}"></script></html>`
const page = `<!doctype html><meta charset="utf-8"><title>starting</title><style>*{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style>
<iframe sandbox="allow-scripts"></iframe>
<script>
 const frame = document.querySelector('iframe')
 addEventListener('message', event => {
   if (event.source !== frame.contentWindow || document.title.startsWith('FAIL')) return
   const value=event.data
   if (value.done) document.title='PASS'
   if (value.failure) document.title='FAIL ' + document.title + ' ' + value.failure
   if (value.step) document.title='step ' + value.step
 })
 document.documentElement.style.colorScheme = location.hash.slice(1)
 frame.srcdoc=new TextDecoder().decode(Uint8Array.from(atob('${Buffer.from(frame).toString('base64')}'),c=>c.charCodeAt(0)))
</script>`
const nativePage = frame.replace('<html lang="zh">', `<html lang="zh"><title>starting</title>`).replace('<div id="app">', `
<script nonce="${nonce}">
 addEventListener('message',event=>{
   if(event.source!==window || document.title.startsWith('FAIL')) return
   const value=event.data
   if(value.done) document.title='PASS'
   if(value.failure) document.title='FAIL '+document.title+' '+value.failure
   if(value.step) document.title='step '+value.step
 })
 document.documentElement.style.colorScheme = location.hash.slice(1)
</script>
<div id="app">`)
await writeFile(join(dir,'frame.html'),page)
await writeFile(join(dir,'native.html'),nativePage)

// The sandbox may live in a separate process. Virtual time can expire while that process is starting.
async function check(width, locale, mode) {
  const browser = spawn(chrome, ['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--user-data-dir=' + join(dir,mode+'-'+locale), '--allow-file-access-from-files', '--window-size=' + width + ',810',
    ...(locale === 'dark' ? ['--force-dark-mode'] : []), '--remote-debugging-pipe','about:blank'],
    {stdio:['ignore','ignore','ignore','pipe','pipe']})
  let counter = 0, pending = ''
  const requests = new Map()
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
      const request = requests.get(message.id)
      if (!request) continue
      requests.delete(message.id)
      if (message.error) request.reject(Error(message.error.message))
      else request.resolve(message.result)
    }
  })
  browser.on('exit', () => { for (const { reject } of requests.values()) reject(Error('Browser closed')) })
  const timeout = setTimeout(() => browser.kill(), 43000)
  try {
    const {targetId} = await send('Target.createTarget', {url:'about:blank'})
    const {sessionId} = await send('Target.attachToTarget',{targetId,flatten:true})
    await send('Page.bringToFront', {}, sessionId)
    await send('Emulation.setDeviceMetricsOverride', {width,height:810,deviceScaleFactor:1,mobile:false}, sessionId)
    await send('Emulation.setEmulatedMedia',{media:'screen',features:[{name:'prefers-color-scheme',value:locale}]},sessionId)
    await send('Page.navigate', {url:pathToFileURL(join(dir,mode+'.html')).href + '#' + locale},sessionId)
    let result
    const captured = new Set()
    for (let i=0;i<405;i++) {
      await new Promise(ok=>setTimeout(ok,75))
      result = (await send('Runtime.evaluate',{expression:'document.title',returnByValue:true},sessionId)).result.value
      if (result?.startsWith('step activate ') && !captured.has(result)) {
        captured.add(result)
        const [x,y] = result.split(' ').slice(-2).map(Number)
        for (const type of ['mousePressed','mouseReleased'])
          await send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1},sessionId)
      }
      if (shots && ['step showcase','step feedback','step blocks','step compare'].includes(result) && !captured.has(result)) {
        captured.add(result)
        const {data} = await send('Page.captureScreenshot',{format:'png'},sessionId)
        await writeFile(join(shots,'writing-'+mode+'-'+locale+'-'+result.slice(5)+'.png'),Buffer.from(data,'base64'))
      }
      if (result === 'PASS' || result?.startsWith('FAIL')) break
    }
    if (shots && result !== 'PASS') {
      const {data} = await send('Page.captureScreenshot',{format:'png'},sessionId)
      await writeFile(join(shots,'writing-'+mode+'-'+locale+'-failed.png'),Buffer.from(data,'base64'))
    }
    assert.equal(result, 'PASS')
    console.log('WritingUI', mode, width, locale, 'PASS')
  } finally {
    clearTimeout(timeout)
    if (browser.exitCode === null && !browser.signalCode) {
      await new Promise(done => { browser.once('exit', done); browser.kill() })
    }
  }
}
try {
  for (const mode of ['native','frame']) {
    if (process.argv.includes('--frame-only') && mode !== 'frame') continue
    await check(1160, 'light',mode)
    await check(390, 'dark',mode)
  }
} finally {
  await rm(dir, {recursive:true, force:true, maxRetries:3})
}
