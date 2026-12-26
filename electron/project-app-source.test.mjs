import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'agentos-sources-')))
after(() => rmSync(temp, { recursive:true, force:true }))
const moduleFile = join(temp, 'source.mjs')
await build({
  stdin: { contents: "export * from './electron/project-app/source';export * from './electron/project-app/releases'", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', outfile: moduleFile,
})
const { AppReleases, snapshotApp, writeSnapshot } = await import(pathToFileURL(moduleFile).href)
const web = { api: 2, mode: 'web', id: 'example.chart', name: '本地核查', version: '1.0.0', permissions: [] }

function make(extra = {}, files = { 'client/main.tsx': 'export {}' }) {
  const root = mkdtempSync(join(temp,'临时应用-'))
  const put = (key, text) => {
    mkdirSync(dirname(join(root, key)), {recursive: true})
    writeFileSync(join(root, key), text)
  }
  const manifest = { ...web, ...extra }
  const save = value => put('agentos.json', JSON.stringify(value))
  save(manifest)
  for (const [file,text] of Object.entries(files)) put(file,text)
  const project = { id:'test', path:root, space:{ folders:[{ id:'main',path:root,name:'test' }], home:{enabled:true,root,appId:manifest.id} } }
  return { root, put, save, read: () => snapshotApp(root), store: new AppReleases(join(root,'profile'),project) }
}

test('api:1 preserves historical source digests, limits and the original permissions only', () => {
  const manifest = { ...web, api:1, mode:undefined, permissions:['tasks'] }
  const body = 'export default function App() { return null }'
  const f = make(manifest,{'client/App.tsx': body})
  const original = {'agentos.json':JSON.stringify(manifest),'client/App.tsx':body}
  const snapshot = f.read()
  assert.equal(snapshot.revision, createHash('sha256').update(JSON.stringify(original)).digest('hex'))
  assert.equal(snapshot.binary, undefined)
  assert.equal(snapshot.manifest.mode, undefined)
  f.save({...manifest, permissions:['agent']})
  assert.throws(f.read)
  f.save(manifest)
  f.put('client/style.css', '')
  assert.throws(f.read, /不支持/)
})

test('api:2 native retains the original client entry and may bind SDK + multi-file backend', () => {
  const f = make({mode:'native', permissions:['agent','history','node','group','tools']}, {
    'client/App.tsx':'export default function App() { return null }', 'client/part.ts':'export {}',
    'server/index.ts':'import "./data/model"', 'server/data/model.ts':'export const n=32',
  })
  assert.equal(f.read().manifest.mode, 'native')
  f.put('client/package.json','{}')
  f.put('client/package-lock.json','{}')
  assert.throws(f.read)
})

test('AC-APP-004/005 web snapshots preserve binary bytes; cache, models and user data are separate', () => {
  const assets = { 'client/media/chart.PNG':Buffer.from([0, 24, 136, 255]), 'client/media/图标.woff2':Buffer.from([254, 9, 8]),
    'client/calc.wasm':Buffer.from([0,97,115,109,1,0,0,0]) }
  const f = make({permissions:['node','agent'], origins:['https://example.org'],installScripts:true},{
    'client/main.ts':'import "./style.css"', 'client/style.css':'body { margin: 0 }',
    'client/charts/src/data.ts':'export const x=32', 'client/package.json':'{}','client/package-lock.json':'{}',
    'server/index.ts':'export default () => "ok"', 'server/lib/tools.cjs':'exports.a=1', ...assets,
    'client/node_modules/lib/index.js':'ignore', 'server/node_modules/lib/index.js':'ignore', 'models/model.bin':'ignore',
    'data/user.db':'ignore', '.venv/pyvenv.cfg':'ignore', 'dist/main.js':'ignore',
  })
  const snap = f.read()
  assert.equal(Object.keys(snap.files).length, 8)
  assert.equal(snap.manifest.installScripts, true)
  assert.deepEqual(snap.manifest.origins,['https://example.org'])
  assert.equal(snap.files['client/style.css'],'body { margin: 0 }')
  for (const [name,bytes] of Object.entries(assets)) assert.equal(snap.binary[name],bytes.toString('base64'))
  f.store.cache(snap)
  assert.deepEqual(f.store.get(snap.revision,web.id),snap)
  const copy = join(temp,'restored')
  writeSnapshot(snap,copy)
  for (const [name,bytes] of Object.entries(assets)) assert.deepEqual(readFileSync(join(copy,name)),bytes)
  assert.deepEqual(snapshotApp(copy),snap)
  f.put('client/calc.wasm', Buffer.from([255,0]))
  assert.notEqual(f.read().revision,snap.revision)
  writeFileSync(join(f.store.root,'releases',snap.revision,'client/calc.wasm'),Buffer.from([1]))
  assert.throws(() => f.store.get(snap.revision,web.id), /完整性/)
  assert.equal(f.store.read().active,undefined)
})

test('AC-APP-004 multiple service sources are included, manifests use canonical paths', () => {
  const services = [
    {id:'ocr',kind:'python',entry:'src/read.py',requirements:'requirements.txt',port:3010,health:'/live',args:['--fast']},
    {id:'extract',kind:'cli',entry:'ffmpeg',args:['-version']},
    {id:'tool',kind:'http',url:'http://127.0.0.1:4120/api',health:'/health'},
    {id:'tool6',kind:'http',url:'http://[::1]:4120/'},
    {id:'localhost',kind:'http',url:'http://localhost:5001'},
  ]
  const f = make({services,permissions:['services','agent']},{
    'client/main.ts':'export {}', 'services/ocr/src/read.py':'print(1)', 'services/ocr/requirements.txt':'example==1.2',
    'services/ocr/.venv/runtime/bin/python':'ignore', 'services/ocr/src/__pycache__/read.pyc':'ignore',
  })
  assert.deepEqual(f.read().manifest.services,services)
  assert.deepEqual(Object.keys(f.read().files).sort(),['agentos.json','client/main.ts','services/ocr/requirements.txt','services/ocr/src/read.py'])
  f.store.cache(f.read())
  assert.deepEqual(f.store.get(f.read().revision,web.id),f.read())
  f.put('services/unknown/calc.py','print(0)')
  assert.throws(f.read)
})

test('AC-APP-006 api:2 requires explicit, consistent entry point, mode and paired manifests', () => {
  for (const extra of [{api:3},{mode:undefined},{mode:'Web'},{permissions:['history']},{permissions:['group']},
    {permissions:['tools']},{permissions:['services']},{permissions:['writing']},{permissions:['reading']},
    {permissions:['node']},{permissions:['unknown']},{permissions:['agent','agent']},{installScripts:'yes'},
    {permissions:['agent','services']},{services:[{id:'tool',kind:'cli',entry:'convert'}]}]) {
    assert.throws(make(extra).read, undefined, JSON.stringify(extra))
  }
  for (const files of [{},{'client/main.tsx':'export {}','client/main.ts':'export {}'},
    {'client/main.ts':'import "foo"', 'client/package.json':'{}'},
    {'client/main.ts':'import "foo"', 'client/package-lock.json':'{}'},
    {'client/main.ts':'export {}','server/graph.wasm':Buffer.from([0,1])},
    {'client/main.ts':'export {}','server/index.ts':'export {}'}]) assert.throws(make({},files).read)
})

test('AC-APP-007/008 only exact HTTPS origins are accepted', () => {
  const f=make()
  for (const origins of [['http://example.org'],['https://example.org/path'],['https://x@example.org'],
    ['https://*.example.org'],['https://example.org;style-src'],['https://example.org,other'],['https://example.org?query'],['https://example.org#'],['https://example.org','https://example.org'],
    'https://example.org',[null],[0],['https://example.org\n']]) {
    f.save({...web,origins})
    assert.throws(f.read,undefined,JSON.stringify(origins))
  }
  assert.throws(make({mode:'native',origins:['https://example.org']},{'client/App.tsx':'export {}'}).read)
})

test('AC-APP-029/030 invalid executable paths, services, host names and ports are rejected', () => {
  const permissions=['agent','services']
  const py={id:'ocr',kind:'python',entry:'main.py'}, http={id:'tool',kind:'http',url:'http://127.0.0.1:4000'}
  const f=make()
  for(const services of [[null],[{...py}],[{id:'tool',kind:'cli',entry:'../convert'}],
    [{...http,id:'../bad'}],[{...http,health:'//other'}],[{...http,health:'/\\other'}],
    [{...http,url:'http://example.org:4000'}],[{...http,url:'http://localhost:4000/?x=1'}],
    [{...http,url:'http://x@localhost:4000'}],[{...http,url:'http://127.1:4000'}],
    [http,http],[{...http,port:1010}],[{id:'x',kind:'cli',entry:'convert',port:1023}],
    [{id:'x',kind:'cli',entry:'convert',args:[1]}]]) {
    f.save({...web,permissions,services})
    assert.throws(f.read,undefined,JSON.stringify(services))
  }
  f.put('services/ocr/main.py','print(1)')
  for (const entry of ['../main.py','/main.py','./main.py','../ocr/main.py','..\\ocr/main.py','main.py\0']) {
    f.save({...web,permissions,services:[{...py,entry}]})
    assert.throws(f.read)
  }
  f.save({...web,permissions,services:[{...py,requirements:'absent.txt'}]})
  assert.throws(f.read)
})

test('AC-APP-004/005 rejects build configs, links, invalid text and oversized files', () => {
  for (const name of ['client/.npmrc','server/.npmrc','client/tsconfig.json','client/jsconfig.json',
    'client/.env','client/npm-shrinkwrap.json','client/a.html','client/CON.ts','client/a\\b.ts','client/.links/code.ts']) {
    const f=make()
    f.put(name, 'export {}')
    assert.throws(f.read,undefined,name)
  }
  for (const data of [Buffer.from([0xde,0xff]),Buffer.alloc(3*1024*1024, 97)]) {
    const f=make()
    f.put('client/code.ts',data)
    assert.throws(f.read)
  }
  const f=make()
  symlinkSync(join(f.root,'client/main.tsx'),join(f.root,'client/alias.ts'))
  assert.throws(f.read)
  const h=make()
  linkSync(join(h.root,'client/main.tsx'),join(h.root,'client/alias.ts'))
  assert.throws(h.read)
  const s=make()
  symlinkSync(join(s.root,'client'),join(s.root,'server'),'dir')
  assert.throws(s.read)
})

test('writeSnapshot rejects escaped paths, existing files and linked parent directories', () => {
  const f=make(), snap=f.read()
  const output=join(f.root,'restored')
  const extra=join(f.root,'extra')
  mkdirSync(extra)
  for(const file of ['../escape.ts','client/../escape.ts','client\\..\\escape.ts','client/./escape.ts','/tmp/escape.ts']) {
    assert.throws(() => writeSnapshot({...snap, files:{[file]:'escape'}},output))
  }
  assert.equal(existsSync(join(f.root,'escape.ts')),false)
  mkdirSync(output,{recursive:true})
  symlinkSync(extra,join(output,'client'),'dir')
  assert.throws(() => writeSnapshot(snap,output))
  assert.equal(existsSync(join(extra,'main.tsx')),false)
  assert.throws(() => writeSnapshot(snap,f.root))
  assert.equal(f.read().revision,snap.revision)
})

test('AC-APP-004 api:2 permits larger projects with explicit file and folder limits', () => {
  const f = make()
  for (let i=0; i<130; i++) f.put('client/series/' + i + '.ts', 'export {}')
  assert.equal(Object.keys(f.read().files).length,132)
  f.put('client/' + 'deep/'.repeat(16) + 'index.ts','export {}')
  assert.throws(f.read,/层级/)
})

test('AC-APP-005 a failed cache write never publishes an incomplete version', () => {
  const f=make()
  const original=f.read()
  f.store.cache(original)
  f.store.write({ active:original.revision })
  f.put('client/second.ts','export {}')
  const candidate=f.read()
  candidate.files['../invalid.ts']='not allowed'
  assert.throws(() => f.store.cache(candidate),/快照路径/)
  assert.equal(f.store.read().active,original.revision)
  assert.equal(existsSync(join(f.store.root,'releases',candidate.revision)),false)
  f.store.cache(f.read())
  assert.equal(f.store.get(candidate.revision,web.id).files['client/second.ts'],'export {}')
})

test('api:1 limits server snapshots to the historical entry and package files', () => {
  const f = make({api:1, mode:undefined, permissions:['node']}, {
    'client/App.tsx':'export default function App(){return null}', 'server/index.ts':'export {}',
  })
  assert.ok(f.read().files['server/index.ts'])
  f.put('server/README.md','not an entry')
  assert.throws(f.read,/不支持/)
})
