// Compile only reviewed declarations. The official generator owns llms.txt,
// the human-readable tree, the full local index, details and vocabulary.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from '../../.agents/skills/omniui/scripts/build.mjs'
import { checkOutput } from '../../.agents/skills/omniui/scripts/scan.mjs'
import { navigationRoutes } from '../../src/multimodal/catalog-routes.mjs'
import { publicDeclarations } from './catalog-data.mjs'
export { catalogFeatures } from './catalog-data.mjs'

const sources = ['actions.ts', 'catalog-routes.mjs'].map(name =>
  fileURLToPath(new URL('../../src/multimodal/' + name, import.meta.url)))
const vocabularyPath = fileURLToPath(new URL('./catalog-vocabulary.json', import.meta.url))

export function catalogConfig() {
  const vocabulary = JSON.parse(readFileSync(vocabularyPath, 'utf8'))
  const destinations = new Set(navigationRoutes.map(route => route.id))
  for (const rule of vocabulary) {
    if (!destinations.has(rule.target) || rule.reviewed !== true ||
        Object.keys(rule).some(key => !['from', 'to', 'target', 'reviewed'].includes(key))) {
      throw Error('Only reviewed navigation terms may be published')
    }
  }
  return { sources, public: publicDeclarations(), vocabulary, entry: '/interface/index.md' }
}

function contents(directory) {
  const names = []
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    if (item.isSymbolicLink()) throw Error('unsafe output link')
    if (item.isDirectory()) {
      for (const child of contents(join(directory, item.name))) names.push(item.name + '/' + child)
    } else if (item.isFile()) names.push(item.name)
    else throw Error('Unsupported file type in public interface directory')
  }
  return names
}

// No inferred labels or bindings, no paths, and no private scan files. A clean
// projection is checked before the actual output pointer is allowed to change.
function inspectProjection(root) {
  const files = ['llms.txt', ...contents(join(root, 'interface')).map(name => 'interface/' + name)]
  for (const name of files) {
    const data = readFileSync(join(root, name), 'utf8')
    if (/(?:[a-z]:[\\/]|file:\/\/|https?:\/\/|\/(?:Users|Volumes|private|tmp|etc|var|opt)\/|\.tsx?\b|\.m?js\b|\b(?:aliases|params|executor|binding|sourceHash|voucher|authorization|api[_-]?key|password|token|secret|cookie|threadId|projectId|accountId|sessionId|requestId|turnId)\b|<Live\b|<Item\b|<Delta\b)/i.test(data)) {
      throw Error('Unexpected private material in ' + name)
    }
  }
  return files
}

export function buildCatalog(output, { check = false } = {}) {
  const root = resolve(output)
  checkOutput(root)
  const work = mkdtempSync(join(tmpdir(), 'agentos-catalog-'))
  try {
    const input = join(work, 'interface.json')
    const stage = join(work, 'preview')
    const config = catalogConfig()
    writeFileSync(input, JSON.stringify(config), { mode: 0o600 })
    const preview = build(input, stage)
    if (preview.pending.length) throw Error('Unverified declarations: ' + preview.pending.map(row => row.id).join(', '))
    const documents = inspectProjection(stage)
    // This app has no hand-authored llms.txt section. Never publish an
    // unrelated or edited root file from a shared build directory.
    const entry = join(root, 'llms.txt')
    if (checkOutput(entry) && readFileSync(entry, 'utf8') !== readFileSync(join(stage, 'llms.txt'), 'utf8')) {
      throw Error('Unmanaged llms.txt in public root')
    }
    // The authoritative generator can retire older owned revisions. Reject
    // foreign files before writing anything into an existing installation.
    const target = join(root, 'interface')
    const allowed = new Set(documents)
    if (checkOutput(target)) {
      for (const name of contents(target)) {
        if (allowed.has('interface/' + name)) continue
        if (!name.endsWith('.md') || !readFileSync(join(target, name), 'utf8')
          .startsWith('<!-- generated interface v1 -->\n<!-- owner /interface/index.md -->\n')) {
          throw Error('Unmanaged file in public interface directory')
        }
      }
    }
    const result = build(input, root, { check })
    if (result.revision !== preview.revision || result.pending.length) throw Error('Catalog changed during generation')
    for (const name of contents(target)) {
      if (!allowed.has('interface/' + name)) throw Error('Unmanaged file in public interface directory')
    }
    return {
      revision: result.revision, declarations: config.public.length,
      details: config.public.filter(row => row.detailRows).length, vocabulary: config.vocabulary.length,
      files: documents.length, changed: result.changed.length, removed: result.removed.length,
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const check = args[0] === '--check'
  if (check) args.shift()
  if (args.length !== 1 || !args[0] || args[0].startsWith('-')) {
    throw Error('Usage: node scripts/omni/catalog.mjs [--check] <output-root>')
  }
  console.log(JSON.stringify(buildCatalog(args[0], { check })))
}
