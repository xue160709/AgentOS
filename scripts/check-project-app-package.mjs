/**
 * Run after electron-builder --dir. Pass the app's Resources directory, containing app.asar.
 * Exercises the bundled native collection and six example projects. No project Node backend starts.
 */
import assert from 'node:assert/strict'
import { readFileSync, statSync, readdirSync, mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { on } from 'node:events'
import { createHash } from 'node:crypto'
import { nativeFiles, pages } from '../src/project-app/collection-entries.mjs'
import { tmpdir } from 'node:os'
import { seedReader } from '../examples/project-apps/reference-fixtures/index.mjs'
import { decodeStructured } from '../integrations/intelligent-pages/reader-service/structured-wire.mjs'
import { resolve, join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { Worker } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { projectAppTypes } from '../src/project-app/catalog.ts'
const { extractFile, listPackage } = createRequire(import.meta.url)('@electron/asar')
assert.equal(process.argv.length, 3, 'Pass the directory containing app.asar')
const resources = resolve(process.argv[2])
const asar = join(resources, 'app.asar')
const runtime = join(resources, 'project-app')
const main = extractFile(asar, 'dist-electron/main.js').toString('utf8')
assert.match(main, /resourcesPath,\s*['"]project-app['"]/)
assert.ok(!listPackage(asar).some(name=>name.replaceAll('\\','/').startsWith('/dist-electron/project-app/')), 'Duplicate compiler in app.asar')
assert.ok(!readdirSync(runtime).some(name=>/^(frame|reader|writing)\.(?:js|css)$/.test(name)), 'No obsolete page bundles')
for (const asset of ['LICENSE-project-runtime.txt','LICENSE-IntelligentOS-APP.txt','worker.js','guest.js','reader-worker.cjs','compiler.cjs','lib/typescript.cjs','lib/lib.dom.d.ts','lib/lib.es2022.d.ts',
  'lib/columns.json','types/@types/react/index.d.ts','types/@types/node/index.d.ts','types/csstype/index.d.ts','types/undici-types/index.d.ts']) {
  assert.ok(statSync(join(runtime,asset)).size > 0,asset)
}
async function compile(files) {
  const worker = new Worker(join(runtime,'compiler.cjs'),{
    workerData:{files,declarations:projectAppTypes},resourceLimits:{maxOldGenerationSizeMb:384}
  })
  try {
    return await new Promise((resolve,reject)=>{
      worker.once('error',reject)
      worker.once('message',resolve)
      worker.once('exit',code=>reject(new Error('No build output. Exit '+code)))
    })
  } finally { await worker.terminate() }
}
// Only the browser worker transport is simulated. Run the actual shipped
// QuickJS VM, bundled reconciler and the output of the packaged compiler.
const bridge = `
  import { parentPort } from 'node:worker_threads'
  globalThis.self = globalThis
  globalThis.location = new URL('file:///worker.js')
  globalThis.postMessage = message => parentPort.postMessage(message)
  globalThis.close = () => parentPort.close()
  ;${readFileSync(join(runtime,'worker.js'),'utf8')}
  parentPort.on('message', data => self.onmessage({ data }))
`
async function render(script) {
  const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(bridge)))
  try {
    const messages = on(worker,'message',{close:['exit'],signal:AbortSignal.timeout(15000)})
    worker.postMessage({init:readFileSync(join(runtime,'guest.js'),'utf8') + '\n;' + script})
    for await (const [message] of messages) {
      assert.equal(message.failed,undefined)
      if (message.tree) return message.tree[0]
      assert.equal(message.method,'storage.get')
      worker.postMessage({id:message.id,ok:true,value:null})
    }
    assert.fail('Project ended before first render')
  } finally { await worker.terminate() }
}
const columns = JSON.parse(readFileSync(join(runtime, 'lib/columns.json'), 'utf8'))
assert.deepEqual(Object.keys(columns).sort(), pages.map(p => p.slug).sort())
for (const { slug, initialUrl } of pages) {
  const { hash, script } = columns[slug]
  assert.equal(hash, createHash('sha256').update(JSON.stringify([nativeFiles(slug), script])).digest('hex'), slug)
  const tree = await render(script)
  assert.equal(tree.type, slug === 'writing' ? 'Writing' : 'Reader', slug)
  assert.equal(tree.props.initialUrl, initialUrl, slug)
  if (tree.type === 'Reader') assert.equal(tree.props.page, slug === 'calendar' ? 'calendar' : 'reports', slug)
}
console.log('Mounted', pages.length, 'precompiled native entries in QuickJS')
for (const slug of ['calendar','reports','writing','watering','pantry','quotes']) {
  const file = new URL('../examples/project-apps/'+slug+'/client/App.tsx',import.meta.url)
  const result = await compile({'client/App.tsx':readFileSync(file,'utf8'),'agentos.json':readFileSync(new URL('../agentos.json',file),'utf8')})
  assert.ifError(result.error)
  assert.ok(result.script.includes('globalThis.startProjectApp'))
  const root = await render(result.script)
  assert.equal(root.type, ({calendar:'Reader',reports:'Reader',writing:'Writing'})[slug] || 'Page')
  if (root.type==='Reader') assert.equal(root.props.page,slug)
  console.log('Compiled and mounted',slug,root.type)
}
const src = "import { Page } from '@agentos/ui'\nexport default function App(){ return <Page title='demo'/> }"
const withNode = await compile({'client/App.tsx':src,'server/index.ts':
  "import { join } from 'node:path'\nexport default function handler(name: string) { return join(process.cwd(),name) }"})
assert.ifError(withNode.error)
assert.match(withNode.server,/node:path/)
const bad = await compile({'client/App.tsx':src+'\nconst invalid: number = false'})
assert.match(bad.error,/TS2322/)
const tmp = realpathSync(mkdtempSync(join(tmpdir(),'packaged-agentos-reader-')))
try {
  const root = join(tmp,'library')
  seedReader(root)
  const script = realpathSync(join(runtime,'reader-worker.cjs'))
  const batch = [{method:'data.stats'}, {method:'research.judgment',args:['reading-resume',null,'B-2026-12-24-1']}]
  const child = spawnSync(process.execPath, ['--permission','--allow-fs-read='+root,'--allow-fs-read='+script,script], {
    cwd:tmp, env:{AGENTOS_READER_ROOT:root}, timeout:15000, encoding:'utf8',
    input:JSON.stringify({id:1,method:'readerQuery',args:[{batch}]})+'\n',
  })
  assert.equal(child.status,0,child.stderr)
  const reply = JSON.parse(child.stdout)
  assert.ok(reply.ok && reply.value.ok)
  const [stats,latest]=reply.value.wires.map(decodeStructured)
  assert.equal(stats.counts.report,149)
  assert.equal(latest.version,2)
} finally { rmSync(tmp,{recursive:true,force:true}) }
// Use only the packaged builder, not the repository's esbuild or an npm install.
// The SDK transport is local to the test. No GUI, server process or network is needed.
async function verifyApi2Package() {
  const lib = realpathSync(join(runtime, 'lib'))
  const binary = join(lib, process.platform === 'win32' ? 'esbuild.exe' : 'esbuild')
  for (const asset of [binary, ...['esbuild.cjs', 'LICENSE-esbuild.md', 'bundle-v2.cjs',
    'web/sdk.js', 'web/ui.js', 'web/ui.css'].map(name => join(lib, name))]) {
    assert.equal(realpathSync(asset), asset, 'Expected a packaged file: ' + asset)
    assert.ok(statSync(asset).isFile() && statSync(asset).size > 0, asset)
  }
  const read = file => readFileSync(file, 'utf8')
  assert.match(read(join(lib, 'web/ui.js')), /\bChatPanel\b/)
  assert.match(read(join(lib, 'web/ui.css')), /\.app-chat/)
  const version = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 10000 })
  assert.ifError(version.error)
  assert.equal(version.status, 0, version.stderr)
  assert.equal(version.stdout.trim(), createRequire(import.meta.url)(join(lib, 'esbuild.cjs')).version)
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'agentos-packaged-v2-')))
  async function bundle(name, files) {
    const source = join(root, name)
    for (const [key, body] of Object.entries(files)) {
      const file = join(source, key)
      mkdirSync(dirname(file), {recursive:true})
      writeFileSync(file, body)
    }
    const client = name === 'client'
    const out = client ? join(root, 'web') : source
    if (client) mkdirSync(out)
    const worker = new Worker(join(lib, 'bundle-v2.cjs'), {
      workerData: {source, out, client}, execArgv: [],
      env: { ESBUILD_BINARY_PATH: binary, ...(process.platform === 'win32' ? {SystemRoot: process.env.SystemRoot} : {}) },
    })
    try {
      const messages = on(worker, 'message', {close:['exit'], signal:AbortSignal.timeout(30000)})
      for await (const [reply] of messages) {
        assert.equal(reply.ok, true, name + ': ' + reply.message)
        return out
      }
      assert.fail('Packaged builder exited without output for ' + name)
    } finally { await worker.terminate() }
  }
  try {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="3"/></svg>'
    const wasm = Buffer.from([0,97,115,109,1,0,0,0])
    const web = await bundle('client', {
      'main.ts': 'import "./theme.css";import * as sdk from "@agentos/sdk";import {id} from "./src/id";' +
        'import wasm from "./empty.wasm";globalThis.demo={sdk,wasm,id};',
      'src/id.ts': 'export const id: string = "packaged-check"',
      'theme.css': '.package-check {background-image:url("./icon.svg")}',
      'icon.svg': svg, 'empty.wasm': wasm,
    })
    const html = read(join(web, 'index.html'))
    for (const tag of ['id="root"', 'src="/main.js"', 'href="/main.css"']) assert.ok(html.includes(tag), tag)
    const css = read(join(web, 'main.css'))
    assert.match(css, /\.package-check/)
    const icon = readdirSync(join(web, 'assets')).find(file => file.endsWith('.svg'))
    assert.ok(icon && css.includes('assets/' + icon))
    assert.equal(read(join(web, 'assets', icon)), svg)
    const calls = []
    const context = { fetch: async (url, init) => {
      calls.push([url, init.method, JSON.parse(init.body)])
      return {ok:true, json:async () => ({ok:true, value:42})}
    }}
    runInNewContext(read(join(web, 'main.js')), context, { timeout: 3000 })
    const {sdk, id, wasm: emitted} = context.demo
    assert.match(emitted, /^(?:\.\/)?assets\/[\w-]+\.wasm$/)
    assert.deepEqual(readFileSync(join(web, emitted)), wasm)
    assert.equal(sdk.reading, undefined)
    assert.equal(sdk.writing, undefined)
    assert.equal(await sdk.agent.get(id), 42)
    assert.deepEqual(calls, [['/sdk', 'POST', {method:'agent.get', args:['packaged-check']}]])
    console.log('API 2 Web compiled with packaged esbuild', version.stdout.trim(), 'and verified CSS, assets and SDK')
    for (const [type, extension] of [['module', 'mjs'], ['commonjs', 'cjs']]) {
      const directory = await bundle(type, {
        'package.json': JSON.stringify({type}),
        'index.ts': 'import {double} from "./lib/math";export default (_:string, n:number) => double(n)',
        'lib/math.ts': 'export const double = (n:number) => 2*n',
      })
      const file = join(directory, 'app-handler.' + extension)
      const module = type === 'module' ? await import(pathToFileURL(file).href) : createRequire(import.meta.url)(file)
      assert.equal(await module.default('test', 21), 42)
      console.log('API 2 offline multi-file handler verified:', type)
    }
  } finally { rmSync(root,{recursive:true,force:true}) }
}
await verifyApi2Package()
console.log('Packaged client, reader and server types verified. Invalid TypeScript rejected. PASS')
