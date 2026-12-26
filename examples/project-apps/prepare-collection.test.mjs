import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

test('collection generator emits exactly the registered native pages without data or extra grants', t => {
  const base = mkdtempSync(join(tmpdir(), 'native-pages-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const dir = join(base, 'projects')
  const generate = () => execFileSync(process.execPath, [join(import.meta.dirname, 'prepare-collection.mjs'), dir], {stdio:'pipe'})
  generate()
  const mod = {exports:{}}
  const bundle = buildSync({stdin:{contents:`
    export * from './src/project-app/collection'
    export * from './integrations/intelligent-pages/reader-ui/column-names'
  `,resolveDir:join(import.meta.dirname,'../..')}, platform:'node', bundle:true, write:false, format:'cjs'})
  Function('module', bundle.outputFiles[0].text)(mod)
  const {COLLECTION_ITEMS, collectionPermissions, collectionAppId, isColumnHome, columnName} = mod.exports
  assert.deepEqual(readdirSync(dir).sort(), COLLECTION_ITEMS.map(i=>i.slug).sort())
  assert.throws(generate, /already exists/)
  for (const {slug,name} of COLLECTION_ITEMS) {
    const root = join(dir,slug)
    assert.deepEqual(readdirSync(root),['.agentos'])
    const app = join(root,'.agentos')
    assert.deepEqual(readdirSync(app).sort(), ['agentos.json','client'])
    assert.deepEqual(readdirSync(join(app,'client')), ['App.tsx'])
    const manifest = JSON.parse(readFileSync(join(app,'agentos.json'),'utf8'))
    assert.equal(manifest.id, collectionAppId(slug))
    assert.equal(manifest.name, name)
    assert.deepEqual(manifest.permissions, collectionPermissions(slug))
    const code = readFileSync(join(app,'client','App.tsx'),'utf8')
    if (slug === 'writing') assert.match(code, /<Writing \/>/)
    else if (['reports','calendar'].includes(slug)) assert.ok(code.includes('<Reader page="'+slug+'" />'))
    else {
      const route = code.match(/initialUrl="([^"]+)"/)?.[1]
      assert.ok(route && isColumnHome(route), slug)
      assert.equal(columnName(route), name)
    }
  }
})
