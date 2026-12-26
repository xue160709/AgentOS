import { buildSync } from 'esbuild'
import { mkdtempSync, rmSync, realpathSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

export const root = path.resolve(import.meta.dirname, '../../..')
const require = createRequire(import.meta.url)
export function fixture(t, packagedResources, tempParent = tmpdir()) {
  const home = realpathSync(mkdtempSync(path.join(tempParent, 'agentos-memory-')))
  const dispose = () => rmSync(home, { recursive: true, force: true })
  t?.after(dispose)
  const bundle = path.join(home, 'service.cjs')
  buildSync({
    entryPoints: [path.join(root, 'electron/memory-service.ts')],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    target: 'node20',
  })
  const { MemoryService, memoryPaths } = require(bundle)
  const paths = memoryPaths(packagedResources || root, !!packagedResources, home)
  const project = path.join(home, "project it's local")
  const other = path.join(home, 'other')
  const extra = path.join(home, 'documentation')
  for (const p of [project, other, extra]) mkdirSync(p)
  const projects = [
    { root: project, name: 'Demo', id: 'A', additional: [extra] },
    { root: other, name: 'Demo', id: 'B', additional: [] },
  ]
  const revealed = []
  const service = new MemoryService(
    paths,
    () => projects,
    (p) => revealed.push(p),
  )
  const act = (op, input = {}) => service.action(op, input)
  const snap = () => act('memory_snapshot')
  const change = (op, n = {}, options = {}) =>
    act('memory_change', { scopeId: n.scopeId, change: { id: n.id, revision: n.revision, op, ...options } })
  const enable = (id = '', enabled = true) => act('memory_access', { id, enabled })
  const connect = (name, enabled = true) => act('memory_connect', { name, enabled })
  const env = {
    HOME: home,
    USERPROFILE: home,
    AGENTOS_MEMORY_HOME: paths.bank,
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TEMP: home,
    TMP: home,
    TMPDIR: home,
  }
  const cli = (args, data, cwd = project, ok = true, overrides = {}) => {
    const p = spawnSync(paths.cli, ['memory', ...args], {
      cwd,
      env: { ...env, ...overrides },
      timeout: 5000,
      input: JSON.stringify(data),
      encoding: 'utf8',
    })
    assert.equal(p.status, ok ? 0 : 1, String(p.error || p.stderr || p.stdout))
    return ok ? JSON.parse(p.stdout) : p.stderr
  }
  const read = (f) => readFileSync(path.join(home, f), 'utf8')
  const put = (f, s) => {
    const file = path.join(home, f)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, s)
  }
  return {
    home,
    paths,
    service,
    env,
    act,
    snap,
    change,
    enable,
    connect,
    project,
    other,
    extra,
    projects,
    cli,
    dispose,
    read,
    put,
    revealed,
  }
}
