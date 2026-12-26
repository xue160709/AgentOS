import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { GitState } from '../../src/cli-tools'
import { buildCliExecutableEnv, isExecutableFile } from '../agent-backends/cli-env'
import { download, ToolError } from './releases'
// GitHub Desktop dugite-native v2.56.1-1, .tar.gz assets pinned by ID and SHA-256.
import pins from './git-pins.json'

const run = promisify(execFile)
const windows = process.platform === 'win32'
const binary = windows ? 'git.exe' : 'git'
const managedPath = (root: string) => join(root, windows ? 'cmd' : 'bin', binary)

async function probe(path: string, signal: AbortSignal, managed: boolean): Promise<GitState | undefined> {
  if (!isExecutableFile(path)) return
  const options = { signal, timeout: 4000, windowsHide: true, maxBuffer: 16384 }
  try {
    // Avoid launching Apple's developer tools installation dialog from a background check.
    if (process.platform === 'darwin' && path === '/usr/bin/git')
      await run('/usr/bin/xcode-select', ['-p'], options)
    const { stdout } = await run(path, ['--version'], options)
    const version = /^git version (\d+\.\d+(?:\.\d+)?)/.exec(stdout)?.[1]
    if (!version) return
    const [major, minor] = version.split('.').map(Number)
    if (major > 2 || (major === 2 && minor >= 5)) return { path, version, managed, phase: 'idle' }
  } catch {
    signal.throwIfAborted()
  }
}

export async function inspectGit(data: string, signal: AbortSignal,
  search = buildCliExecutableEnv(process.env, { skipSharedGit: true }).PATH ?? ''): Promise<GitState> {
  const dirs = new Set(search.split(delimiter))
  if (windows) {
    for (const base of [process.env.ProgramFiles, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')])
      if (base) dirs.add(join(base, 'Git', 'cmd'))
  }
  for (const dir of dirs) {
    signal.throwIfAborted()
    if (!isAbsolute(dir)) continue
    const found = await probe(join(dir, binary), signal, false)
    if (found) return found
  }
  return await probe(managedPath(join(data, 'shared-git')), signal, true) ?? { phase: 'idle' }
}

export async function installGit(data: string, signal: AbortSignal, publish: (state: GitState) => void) {
  const pin = pins[(process.platform + '-' + process.arch) as keyof typeof pins]
  if (!pin) throw new ToolError('unsupported')
  const target = join(data, 'shared-git')
  await mkdir(data, { recursive: true })
  const temp = await mkdtemp(join(data, '.git-install-'))
  const archive = join(temp, 'git.tar.gz')
  const stage = join(temp, 'stage')
  try {
    publish({ phase: 'downloading' })
    await download({ ...pin, algorithm: 'sha256' }, archive, signal,
      percent => publish({ phase: 'downloading', percent }))
    publish({ phase: 'installing' })
    await mkdir(stage)
    const tar = windows ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar'
    await run(tar, ['-xzf', archive, '-C', stage], { signal, timeout: 120000, windowsHide: true })
    publish({ phase: 'verifying' })
    const found = await probe(managedPath(stage), signal, true)
    if (found?.version !== '2.56.1') throw new ToolError('version')
    signal.throwIfAborted()
    const backup = temp + '-previous'
    let moved = false
    try {
      await rename(target, backup)
      moved = true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    try {
      await rename(stage, target)
    } catch (error) {
      if (moved) await rename(backup, target)
      throw error
    }
    if (moved) await rm(backup, { recursive: true, force: true }).catch(() => {})
    return { ...found, path: managedPath(target) }
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}
