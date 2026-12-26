/**
 * Run after electron-builder --dir. Pass the app's Resources directory, containing app.asar.
 * Exercises the bundled native collection and six example projects. No project Node backend starts.
 */
import assert from 'node:assert/strict'
import { readFileSync, statSync, readdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { on } from 'node:events'
import { createHash } from 'node:crypto'
import { nativeFiles, pages } from '../src/project-app/collection-entries.mjs'
import { tmpdir } from 'node:os'
import { seedReader } from '../examples/project-apps/reference-fixtures/index.mjs'
import { decodeStructured } from '../integrations/intelligent-pages/reader-service/structured-wire.mjs'
import { resolve, join } from 'node:path'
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
console.log('Packaged client, reader and server types verified. Invalid TypeScript rejected. PASS')
