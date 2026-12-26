import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import check from './check-memory-binary.cjs'
import core from './userbank-core.cjs'

const cwd = fileURLToPath(new URL('../native/memory/', import.meta.url))
const release = !process.argv.includes('--debug')
core.prepare()
const args = ['build', '--locked', '--workspace', '--bins', '--target-dir', 'target']
if (release) args.push('--release')
const result = spawnSync('cargo', args, { cwd, stdio: 'inherit', shell: false })
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)
for (const name of ['userbank-memory', 'agentos-memory-desktop']) {
  check.checkMemoryBinary(
    resolve(cwd, 'target', release ? 'release' : 'debug', name + (process.platform === 'win32' ? '.exe' : '')),
    process.platform,
    process.arch,
  )
}
