import { execFile } from 'node:child_process'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { satisfies, valid } from 'semver'
import type { CliAgentBackendId as Id } from '../../src/claude-chat-types'
import type { ToolOrigin, ToolPhase } from '../../src/cli-tools'
import { CLI_BACKEND_BINARY_NAMES as binaries } from '../agent-backend-settings'
import { buildCliExecutableEnv, cliInvocation, resolveCliExecutablePath } from '../agent-backends/cli-env'
import { download, nodeRuntime, npmPackages, ToolError, type Release } from './releases'

const exec = promisify(execFile)
const windows = process.platform === 'win32'
export type Installation = {
  id: Id
  path?: string
  real?: string
  origin: ToolOrigin
  identity?: string
  packageRoot?: string
}
type Progress = (phase: ToolPhase, percent?: number) => void
function root(home: string, id: Id) {
  return join(home, '.local', 'share', 'agentos', 'cli', id)
}
function fileName(id: Id) {
  return binaries[id] + (windows ? '.exe' : '')
}
function entry(prefix: string, id: Id) {
  if (windows && id === 'deepseek-harness')
    return join(prefix, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  return join(prefix, 'bin', fileName(id))
}

// 检测、复核、聊天共用同一路径优先级。手填路径失效时保留故障，禁止覆盖其他安装。
export function locate(id: Id, custom: string, home = homedir(), env = process.env): Installation {
  const found = resolveCliExecutablePath(binaries[id], custom, { homeDir: home, env })
  const managed = join(root(home, id), 'current')
  const path = found.found ? found.path : undefined
  if (!path) return { id, origin: 'missing' }
  const real = realpathSync(path)
  const stat = statSync(real)
  const identity = [path, real, stat.dev, stat.ino, stat.mtimeMs, stat.size].join('|')
  const base = { id, path, real, identity }
  if (real.startsWith(managed + sep) && realpathSync(entry(managed, id)) === real)
    return { ...base, origin: 'managed' }
  const pkg = npmPackages[id]
  if (pkg && !windows) {
    const prefix = dirname(dirname(path))
    const packageRoot = join(prefix, 'lib', 'node_modules', pkg)
    if (
      real.startsWith(packageRoot + sep) &&
      path === join(prefix, 'bin', binaries[id]) &&
      lstatSync(path).isSymbolicLink()
    ) {
      try {
        const info = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'))
        if (info.name === pkg && resolve(packageRoot, info.bin[binaries[id]]) === real)
          return { ...base, origin: 'npm', packageRoot }
      } catch {
        /* 来源不明时只提供官方指引。 */
      }
    }
  }
  if (
    (id === 'claude-code' || id === 'codex') &&
    /^\/(opt\/homebrew|usr\/local)\/Caskroom\//.test(real) &&
    real.includes('/Caskroom/' + (id === 'codex' ? 'codex' : 'claude-code') + '/')
  )
    return { ...base, origin: 'brew' }
  if (
    path === join(home, '.local', 'bin', fileName(id)) &&
    ((id === 'antigravity' && real === path) ||
      (id === 'claude-code' && real.startsWith(join(home, '.local', 'share', 'claude', 'versions') + sep)))
  ) {
    return { ...base, origin: 'native' }
  }
  return { ...base, origin: 'manual' }
}

// 管理命令不继承模型、项目、npm 脚本注入或其他凭据。登录只使用用户本机账户环境。
function environment(home: string) {
  const vars: Record<string, string | undefined> = { HOME: home, USERPROFILE: home, DISABLE_AUTOUPDATER: '1' }
  for (const key of [
    'PATH',
    'Path',
    'USER',
    'LOGNAME',
    'LANG',
    'TMPDIR',
    'TEMP',
    'TMP',
    'SystemRoot',
    'APPDATA',
    'LOCALAPPDATA',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'http_proxy',
    'https_proxy',
    'no_proxy',
    'SSL_CERT_FILE',
    'NODE_EXTRA_CA_CERTS',
  ]) {
    if (process.env[key]) vars[key] = process.env[key]
  }
  return buildCliExecutableEnv(vars, { homeDir: home }) as NodeJS.ProcessEnv
}

export async function localVersion(path: string, signal: AbortSignal, home = homedir()) {
  const launch = cliInvocation(path, ['--version'])
  const { stdout, stderr } = await exec(launch.command, launch.args, {
    signal,
    cwd: home,
    timeout: 8000,
    killSignal: 'SIGKILL',
    windowsHide: true,
    env: environment(home),
    maxBuffer: 256 * 1024,
  })
  const raw = (stdout.trim() || stderr.trim()).match(/(?:^|\s)v?(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?)(?=$|\s)/)?.[1]
  if (!raw || !valid(raw)) throw new ToolError('version')
  return raw
}

export async function login(installation: Installation, signal: AbortSignal, home = homedir()) {
  const { id, path } = installation
  if (!path || id === 'deepseek-harness') throw new ToolError('unsupported')
  const args = id === 'claude-code' ? ['auth', 'login'] : ['login']
  const launch = cliInvocation(path, args)
  // 浏览器登录由厂商 CLI 发起，原始输出（含临时登录地址）不回传给渲染进程。
  try {
    const env = environment(home)
    for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME'])
      if (process.env[key]) env[key] = process.env[key]
    const child = exec(launch.command, launch.args, {
      cwd: home,
      env,
      signal,
      windowsHide: true,
      timeout: 180000,
      killSignal: 'SIGKILL',
    })
    child.child.stdin?.end()
    await child
  } catch {
    throw new ToolError('login')
  }
}

function unpack(file: string, destination: string, signal: AbortSignal, member?: string) {
  const tar = windows ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar'
  return exec(tar, ['-xf', file, '-C', destination, ...(member ? [member] : [])], {
    cwd: destination,
    windowsHide: true,
    signal,
    timeout: 90000,
    killSignal: 'SIGKILL',
    env: environment(homedir()),
  })
}

async function stagePackage(
  stage: string,
  release: Release,
  existingGlobal: boolean,
  home: string,
  signal: AbortSignal,
  progress: Progress,
) {
  const env = environment(home)
  const engine = release.engine ?? '*'
  let node = resolveCliExecutablePath('node', '', { env, homeDir: home }).path
  let npm = resolveCliExecutablePath('npm', '', { env, homeDir: home }).path
  if (!node || !npm || !satisfies(await localVersion(node, signal, home), engine) || windows) {
    // 外部 npm 包需要保持原环境，不擅自更换全局 Node。
    if (existingGlobal) throw new ToolError('node')
    const runtime = await nodeRuntime(engine, signal)
    const file = join(stage, 'node.archive')
    await download(runtime.archive, file, signal, (n) => progress('downloading', n))
    await unpack(file, stage, signal)
    rmSync(file)
    renameSync(join(stage, runtime.folder), join(stage, 'runtime'))
    const bin = join(stage, 'runtime', windows ? '' : 'bin')
    env.PATH = bin + (windows ? ';' : ':') + env.PATH
    node = join(bin, windows ? 'node.exe' : 'node')
    npm = join(stage, 'runtime', windows ? '' : 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
  }
  progress('installing')
  // 固定包名、版本和隔离目录，忽略依赖的生命周期脚本，保留原 npm 安装直到复核成功。
  const args = [
    realpathSync(npm),
    'install',
    '--global',
    '--prefix',
    stage,
    '--registry=https://registry.npmjs.org',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--no-update-notifier',
    '--fetch-retries=1',
    release.npm + '@' + release.version,
  ]
  const options = {
    env: { ...env, npm_config_userconfig: join(stage, 'empty.npmrc') },
    cwd: stage,
    signal,
    windowsHide: true,
    timeout: 600000,
    killSignal: 'SIGKILL' as const,
    maxBuffer: 4 * 1024 * 1024,
  }
  try {
    await exec(node, args, options)
    if (release.npm === '@anthropic-ai/claude-code') {
      // 官方 npm 包仅在自身目录安装平台二进制。其余依赖继续禁用脚本。
      const pkg = join(stage, 'lib', 'node_modules', release.npm)
      await exec(node, [join(pkg, 'install.cjs')], { ...options, cwd: pkg })
    }
  } catch {
    throw new ToolError('failed')
  }
}

type InstallOptions = {
  installation: Installation
  release: Release
  home?: string
  signal: AbortSignal
  progress: Progress
  current(): Installation
  commit(path: string): Promise<void>
}

/** 在同卷私有目录准备，先验证再切换。旧目录保留到最终路径与设置均成功。 */
export async function installRelease(options: InstallOptions) {
  const { installation: old, release, home = homedir(), signal, progress, current, commit } = options
  const { id, origin } = old
  if (origin === 'manual') throw new ToolError('unsupported')
  if (origin === 'brew' && old.path) {
    const brew = old.real?.startsWith('/opt/homebrew/') ? '/opt/homebrew/bin/brew' : '/usr/local/bin/brew'
    if (current().identity !== old.identity) throw new ToolError('changed')
    progress('installing')
    // 由原 Homebrew 管理 cask 的下载校验、备份及失败回退。事务启动后不强杀。
    await exec(brew, ['upgrade', '--cask', id === 'codex' ? 'codex' : 'claude-code'], {
      env: { ...environment(home), HOMEBREW_NO_INSTALL_CLEANUP: '1' },
      cwd: home,
      timeout: 600000,
    })
    progress('verifying')
    if ((await localVersion(old.path, signal, home)) !== release.version) throw new ToolError('version')
    await commit(old.path)
    return
  }
  const base = old.packageRoot ? dirname(old.packageRoot) : root(home, id)
  mkdirSync(base, { recursive: true, mode: 0o700 })
  const stage = mkdtempSync(join(base, '.stage-'))
  const nativeClaude = origin === 'native' && id === 'claude-code'
  const nativeAgy = origin === 'native' && id === 'antigravity'
  const target = nativeClaude
    ? join(dirname(old.real!), release.version)
    : nativeAgy
      ? old.path!
      : (old.packageRoot ?? join(base, 'current'))
  const backup = join(stage, 'previous')
  const dest = old.path ?? (windows ? entry(target, id) : join(home, '.local', 'bin', fileName(id)))
  let moved = false,
    replaced = false,
    linked = false,
    savedLink = false,
    preserve = false
  try {
    const prefix = join(stage, 'next')
    mkdirSync(prefix, { mode: 0o700 })
    if (release.npm) {
      if (release.npm !== npmPackages[id]) throw new ToolError('integrity')
      await stagePackage(prefix, release, Boolean(old.packageRoot), home, signal, progress)
    } else if (release.artifact) {
      const artifact = release.artifact
      const file = join(stage, 'package')
      await download(artifact, file, signal, (n) => progress('downloading', n))
      progress('installing')
      const executable = entry(prefix, id)
      mkdirSync(dirname(executable), { recursive: true })
      if (artifact.member) {
        await unpack(file, stage, signal, artifact.member)
        renameSync(join(stage, artifact.member), executable)
      } else renameSync(file, executable)
      if (!lstatSync(executable).isFile()) throw new ToolError('integrity')
      chmodSync(executable, 0o755)
    } else throw new ToolError('unsupported')
    progress('verifying')
    const next =
      nativeClaude || nativeAgy
        ? entry(prefix, id)
        : old.packageRoot
          ? join(prefix, 'lib', 'node_modules', release.npm!)
          : prefix
    if (
      old.packageRoot &&
      relative(old.packageRoot, old.real!) !== relative(next, realpathSync(entry(prefix, id)))
    ) {
      throw new ToolError('unsupported')
    }
    if ((await localVersion(entry(prefix, id), signal, home)) !== release.version) throw new ToolError('version')
    signal.throwIfAborted()
    const now = current()
    if (now.identity !== old.identity || now.origin !== old.origin) throw new ToolError('changed')
    if (!old.path && !windows) mkdirSync(dirname(dest), { recursive: true, mode: 0o755 })
    // 仅可修复我们自己安装的残留目录。手动删除入口或程序后，重新安装不会覆盖其他用户文件。
    const marker = '.agentos-cli'
    if (!old.path || origin === 'managed') writeFileSync(join(prefix, marker), id, { mode: 0o600 })
    let repair = false
    if (!old.path && lstatSync(target, { throwIfNoEntry: false })?.isDirectory()) {
      try {
        repair = readFileSync(join(target, marker), 'utf8') === id
      } catch {
        /* 未知目录保留 */
      }
    }
    const reuseLink =
      !windows &&
      repair &&
      lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink() &&
      readlinkSync(dest) === entry(target, id)
    if (lstatSync(target, { throwIfNoEntry: false })) {
      if (origin !== 'managed' && origin !== 'npm' && !nativeAgy && !repair) throw new ToolError('changed')
      renameSync(target, backup)
      moved = true
    }
    renameSync(next, target)
    replaced = true
    if (nativeClaude || (!old.path && !windows && !reuseLink)) {
      // 原生 Claude 保留 versions 目录和版本链接，agy 仍为原位置的独立文件。
      if (nativeClaude) {
        renameSync(dest, join(stage, 'native'))
        savedLink = true
      }
      symlinkSync(nativeClaude ? target : entry(target, id), dest)
      linked = true
    }
    if ((await localVersion(dest, signal, home)) !== release.version) throw new ToolError('version')
    signal.throwIfAborted()
    await commit(dest)
  } catch (error) {
    try {
      if (linked) rmSync(dest)
      if (replaced) renameSync(target, join(stage, 'rejected'))
      if (savedLink) renameSync(join(stage, 'native'), dest)
      if (moved) renameSync(backup, target)
    } catch {
      preserve = true
    }
    throw error
  } finally {
    if (!preserve) {
      try {
        rmSync(stage, { recursive: true, force: true })
      } catch {
        /* 已提交版本不因清理失败而被误报失败 */
      }
    }
  }
}
