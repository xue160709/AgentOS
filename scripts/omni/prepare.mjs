// Build, check the entire browsable tree and use the production reader to load
// the same index, vocabulary and every detail shipped beside the renderer.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createOmniDiscovery } from '../../electron/omni-discovery.mjs'
import { buildCatalog } from './catalog.mjs'

export async function prepareCatalog(root, check = false) {
  if (!check) buildCatalog(root)
  const catalog = buildCatalog(root, { check: true })
  const installed = await createOmniDiscovery(root).verify()
  for (const key of ['revision', 'declarations', 'details']) {
    if (installed[key] !== catalog[key]) throw Error('OmniUI installation mismatch: ' + key)
  }
  return installed
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const check = args[0] === '--check'
  if (check) args.shift()
  if (args.length !== 1 || !args[0] || args[0].startsWith('-')) throw Error('Expected [--check] <renderer root>')
  console.log(JSON.stringify(await prepareCatalog(args[0], check)))
}
