// Check the public browse tree and local search documents before signing.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { prepareCatalog } from './prepare.mjs'

const { extractFile, listPackage, statFile } = createRequire(import.meta.url)('@electron/asar')
export async function verifyPackagedCatalog(archive) {
  const temp = mkdtempSync(join(tmpdir(), 'agentos-package-catalog-'))
  try {
    const verified = await prepareCatalog(temp)
    const expected = readdirSync(temp, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => join(entry.parentPath, entry.name).slice(temp.length + 1).replaceAll('\\', '/'))
      .sort()
    const packaged = listPackage(archive).map(path => path.replaceAll('\\', '/').replace(/^\//, ''))
    assert.ok(!packaged.some(path => /^(?:test-results\/|\.agents\/skills\/omniui\/|scripts\/omni\/)/.test(path)), 'Private development files in package')
    const files = packaged.filter(path => path === 'dist/llms.txt' || (path.startsWith('dist/interface/') && !statFile(archive, path).files))
    assert.deepEqual(files.sort(), expected.map(file => 'dist/' + file), 'Unexpected or missing packaged directory entries')
    for (const file of expected) {
      assert.ok(extractFile(archive, 'dist/' + file).equals(readFileSync(join(temp, file))), 'Stale package document: ' + file)
    }
    return { ...verified, files: files.length }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw Error('Pass the application Resources directory')
  console.log(JSON.stringify(await verifyPackagedCatalog(join(resolve(process.argv[2]), 'app.asar'))))
}
