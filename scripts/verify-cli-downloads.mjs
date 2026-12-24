/** Opt-in. Fetch vendor releases into an empty temporary home; never touch real CLI installations. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildSync } from 'esbuild'
const ids = ['claude-code', 'codex', 'deepseek-harness', 'antigravity']
const npmUpdate = process.argv[2] === '--npm-update'
if (!['--mirror', '--metadata', '--download', '--npm-update'].includes(process.argv[2]))
  throw new Error('Choose --mirror, --metadata, --download or --npm-update')
if (npmUpdate && process.platform === 'win32') throw new Error('This npm fixture uses POSIX links')
const mod = { exports: {} }
const out = buildSync({
  stdin: {
    contents:
      "export * from './electron/cli-tools/installation';export * from './electron/cli-tools/releases'",
    resolveDir: process.cwd(),
  },
  platform: 'node',
  bundle: true,
  write: false,
  format: 'cjs',
  packages: 'external',
})
Function(
  'module',
  'exports',
  'require',
  out.outputFiles[0].text,
)(mod, mod.exports, createRequire(import.meta.url))
const { getRelease, installRelease, localVersion, locate, npmPackages } = mod.exports
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'agentos-install-')))
process.env.HOME = temp
process.env.USERPROFILE = temp
try {
  for (const id of ids.filter((id) => !process.argv[3] || process.argv.slice(3).includes(id))) {
    const signal = AbortSignal.timeout(2100000)
    try {
      if (npmUpdate && !['claude-code', 'codex'].includes(id)) continue
      const release =
        process.argv[2] === '--mirror'
          ? mod.exports.mirrorRelease(id, 'missing')
          : await getRelease(id, npmUpdate ? 'npm' : 'missing', signal)
      if (!release) continue
      console.log(id, 'published', release.version)
      if (process.argv[2] === '--metadata') continue
      const binary = {
        'claude-code': 'claude',
        codex: 'codex',
        'deepseek-harness': 'dsh',
        antigravity: 'agy',
      }[id]
      const bin = join(temp, '.local', 'bin', binary)
      if (npmUpdate) {
        const name = npmPackages[id],
          target = id === 'claude-code' ? 'bin/claude.exe' : 'bin/codex.js'
        const pkg = join(temp, '.local/lib/node_modules', name)
        mkdirSync(dirname(bin), { recursive: true })
        mkdirSync(join(pkg, 'bin'), { recursive: true })
        writeFileSync(
          join(pkg, 'package.json'),
          JSON.stringify({ name, version: '0.0.1', bin: { [binary]: target } }),
        )
        writeFileSync(join(pkg, target), '#!/bin/sh\necho 0.0.1\n', { mode: 0o700 })
        symlinkSync(join(pkg, target), bin)
      }
      const current = () => locate(id, bin, temp)
      const installation = current()
      assert.equal(installation.origin, npmUpdate ? 'npm' : 'missing')
      let path,
        previous = ''
      await installRelease({
        installation,
        release,
        signal,
        home: temp,
        current,
        commit: async (p) => {
          path = p
        },
        progress: (phase, n) => {
          const note = [phase, n === undefined ? '' : Math.floor(n / 25) * 25].join(' ')
          if (note !== previous) console.log(id, note)
          previous = note
        },
      })
      assert.ok(path.startsWith(temp + '/') && realpathSync(path).startsWith(temp + '/'))
      assert.equal(locate(id, path, temp).origin, npmUpdate ? 'npm' : 'managed')
      assert.equal(await localVersion(path, signal, temp), release.version)
      console.log(id, 'verified', release.version)
    } catch (e) {
      process.exitCode = 1
      console.error(id, e.problem ?? e.name ?? e.code)
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}
