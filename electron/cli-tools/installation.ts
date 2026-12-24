import { execFile } from 'node:child_process'
import {
  chmodSync,
  openSync,
  readSync,
  closeSync,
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
import { prerelease, rcompare, satisfies, valid } from 'semver'
import type { CliAgentBackendId as Id } from '../../src/claude-chat-types'
import type { ToolAccount, ToolCopy, ToolOrigin, ToolPhase } from '../../src/cli-tools'
import { CLI_BACKEND_BINARY_NAMES as binaries } from '../agent-backend-settings'
import {
  buildCliExecutableEnv,
  cliInvocation,
  discoverExecutablePaths,
  recommendExecutable,
  resolveCliExecutablePath,
} from '../agent-backends/cli-env'
import {
  download,
  mirrorNode,
  pinnedDshLock,
  nodeRuntime,
  npmPackages,
  ToolError,
  type Release,
} from './releases'

const exec = promisify(execFile)
const windows = process.platform === 'win32'
export type Installation = {
  id: Id
  path?: string
  real?: string
  origin: ToolOrigin
  identity?: string
  packageRoot?: string
  managerEntry?: string
  manager?: string
  guideOnly?: boolean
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

// 默认安装路径本身不能证明文件归属。包装脚本或未知文件只提供指引。
function nativeBinary(path: string) {
  const fd = openSync(path, 'r')
  try {
    const magic = Buffer.alloc(4)
    if (readSync(fd, magic, 0, 4, 0) !== 4) return false
    if (windows) return magic.readUInt16BE() === 0x4d5a
    return process.platform === 'darwin'
      ? [0xcffaedfe, 0xfeedfacf, 0xcafebabe, 0xcafebabf].includes(magic.readUInt32BE())
      : magic.readUInt32BE() === 0x7f454c46
  } finally {
    closeSync(fd)
  }
}

export function recommendedCopy(rows: ToolCopy[]) {
  // 同等可用时优先正式版、独立安装，只有预览版时仍能推荐。
  const rank = (row: ToolCopy) => (prerelease(row.version!) ? 2 : 0) + (row.origin === 'app' ? 1 : 0)
  return rows
    .filter((row) => row.version && !row.incompatible)
    .sort((a, b) => rank(a) - rank(b) || rcompare(a.version!, b.version!))[0]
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
  if (real.includes('.app/Contents/')) return { ...base, origin: 'app', guideOnly: true }
  const pkg = npmPackages[id]
  if (pkg && windows && path.toLowerCase().endsWith('.cmd')) {
    try {
      const dir = join(dirname(path), 'node_modules', pkg)
      const info = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      const launch = cliInvocation(path, [])
      const target = id === 'claude-code' ? launch.command : launch.args[0]
      if (
        target &&
        info.name === pkg &&
        realpathSync(resolve(dir, info.bin[binaries[id]])) === realpathSync(target)
      )
        return { ...base, origin: 'npm', guideOnly: true }
    } catch {
      /* 仅识别已知启动器 */
    }
  }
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
    ((id === 'antigravity' && real === path && nativeBinary(path)) ||
      (id === 'claude-code' && real.startsWith(join(home, '.local', 'share', 'claude', 'versions') + sep)))
  ) {
    return { ...base, origin: 'native' }
  }
  // 仅有 shim 目录线索时给出渠道指引。能核实包名、入口与原管理器才允许原地更新。
  const location = path.split('\\').join('/')
  const origin =
    /\/(?:\.pnpm|pnpm)\/(?:bin\/)?[^/]+$/.test(location) || dirname(path) === env.PNPM_HOME
      ? 'pnpm'
      : /\/\.bun\/bin\//.test(location) || dirname(dirname(path)) === env.BUN_INSTALL
        ? 'bun'
        : /\/\.yarn\/bin\//.test(location)
          ? 'yarn'
          : /\/(?:\.volta|Volta)\/bin\//.test(location)
            ? 'volta'
            : undefined
  if (origin) {
    if (pkg && !windows && origin !== 'volta' && path.endsWith('/' + binaries[id])) {
      try {
        const manager = resolveCliExecutablePath(origin, '', { homeDir: home, env }).path
        // pnpm 也生成以 $basedir 为根的脚本。只接受固定全局目录中的已声明入口。
        let managerEntry = real
        if (origin === 'pnpm' && real === path && stat.size < 65536) {
          const script = readFileSync(path, 'utf8')
          const target = script.match(
            /\$basedir\/(global\/\d+\/node_modules\/@[\w-]+\/[\w-]+\/[\w.\/-]+)"/,
          )?.[1]
          if (!target || target.includes('..')) return { ...base, origin }
          managerEntry = realpathSync(join(dirname(path), target))
        }
        const index = managerEntry.lastIndexOf('/node_modules/' + pkg + '/')
        if (index < 0) return { ...base, origin }
        const packageDir = managerEntry.slice(0, index) + '/node_modules/' + pkg
        const info = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
        if (
          manager &&
          info.name === pkg &&
          resolve(packageDir, info.bin[binaries[id]]) === managerEntry &&
          (real !== path || managerEntry !== real)
        ) {
          const m = statSync(manager)
          const file = statSync(managerEntry)
          return {
            ...base,
            origin,
            manager,
            managerEntry,
            identity: [identity, manager, m.dev, m.ino, m.mtimeMs, managerEntry, file.ino, file.mtimeMs].join(
              '|',
            ),
          }
        }
      } catch {
        /* 无法确认包归属时保留渠道指引 */
      }
    }
    return { ...base, origin }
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
  const raw = (stdout.trim() || stderr.trim()).match(
    /(?:^|\s)v?(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?)(?=$|\s)/,
  )?.[1]
  if (!raw || !valid(raw)) throw new ToolError('version')
  return raw
}

// 探测不发模型请求。无法启动的候选保留在列表中供诊断。
export async function discoverCopies(
  id: Id,
  custom: string,
  signal: AbortSignal,
  home = homedir(),
  env = process.env,
) {
  const binary = binaries[id]
  const paths = discoverExecutablePaths(binary, { homeDir: home, env })
  const candidates = new Map<string, Installation>()
  for (const file of custom ? [custom, ...paths] : paths) {
    try {
      const copy = locate(id, file, home, env)
      if (!copy.real || !copy.path) continue
      const prior = candidates.get(copy.real)
      if (!prior || (prior.origin === 'manual' && copy.origin !== 'manual' && prior.path !== custom))
        candidates.set(copy.real, copy)
    } catch {
      /* 正在卸载的程序不影响其他候选 */
    }
  }
  const rows: ToolCopy[] = []
  const queue = [...candidates.values()]
  async function worker() {
    while (queue.length) {
      signal.throwIfAborted()
      const copy = queue.shift()!
      const path = copy.path!
      const row: ToolCopy = { path, origin: copy.origin }
      rows.push(row)
      try {
        row.version = await localVersion(path, signal, home)
        if (id === 'claude-code') {
          row.incompatible = true
          const launch = cliInvocation(path, ['--help'])
          const { stdout } = await exec(launch.command, launch.args, {
            signal,
            cwd: home,
            timeout: 8000,
            killSignal: 'SIGKILL',
            windowsHide: true,
            env: environment(home),
          })
          row.incompatible = !stdout.includes('--forward-subagent-text')
        }
        if (locate(id, path, home, env).identity !== copy.identity) row.version = undefined
      } catch {
        /* 无法验证的程序不参与推荐 */
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  signal.throwIfAborted()
  const best = recommendedCopy(rows)
  if (best) best.recommended = true
  recommendExecutable(binary, best?.path)
  return rows
}

export function accountEnvironment(home = homedir()) {
  const env = environment(home)
  for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME'])
    if (process.env[key]) env[key] = process.env[key]
  return env
}

// 只返回枚举。CLI 可能把邮箱、密钥片段或授权地址写到 stdout 或 stderr。
export function parseAccount(id: Id, code: number, stdout: string, stderr: string): ToolAccount {
  const output = (stdout + '\n' + stderr).trim()
  if (code !== 0 && code !== 1) return 'unknown'
  if (id === 'claude-code') {
    try {
      const info = JSON.parse(stdout)
      if (info.loggedIn === true && code === 0) {
        if (info.authMethod === 'oauth_token') return 'token'
        return /^(api[_-]?key|apiKeyHelper)$/i.test(info.authMethod) || info.apiKeySource
          ? 'apiKey'
          : 'signedIn'
      }
      if (
        info.loggedIn === false &&
        (!info.authMethod || info.authMethod === 'none') &&
        !info.error &&
        !stderr.trim()
      )
        return 'signedOut'
    } catch {
      /* 非结构化结果不能证明未登录 */
    }
    return 'unknown'
  }
  if (
    code === 1 &&
    /^(?:error: )?(?:session expired|credentials (?:have )?expired|refresh token (?:has )?expired)[.!]?$/im.test(
      output,
    )
  )
    return 'expired'
  if (id === 'codex') {
    if (code === 1 && /^Not logged in[.]?$/im.test(output)) return 'signedOut'
    if (code === 0 && /^Logged in using ChatGPT\b/im.test(output)) return 'chatgpt'
    if (code === 0 && /^Logged in using (?:an? )?API key\b/im.test(output)) return 'apiKey'
  }
  if (id === 'antigravity') {
    if (code === 0 && /^Signed in(?: as .+)?$/im.test(output)) return 'signedIn'
    if (code === 1 && /^(?:Error: )?not signed in(?:;.*)?$/im.test(output)) return 'signedOut'
  }
  return 'unknown'
}

export async function readAccount(
  installation: Installation,
  signal: AbortSignal,
  home = homedir(),
): Promise<ToolAccount> {
  const { id, path } = installation
  if (!path) return 'unknown'
  if (id === 'deepseek-harness') return 'configured'
  const run = (args: string[]) => {
    const launch = cliInvocation(path, args)
    const child = exec(launch.command, launch.args, {
      cwd: home,
      env: accountEnvironment(home),
      signal,
      timeout: 8000,
      windowsHide: true,
      killSignal: 'SIGKILL',
      maxBuffer: 128 * 1024,
    })
    child.child.stdin?.end()
    return child
  }
  try {
    if (id === 'antigravity') {
      const help = await run(['login', '--help'])
      if (!/--status\b/.test(help.stdout + help.stderr)) return 'unknown'
    }
    const args =
      id === 'codex'
        ? ['login', 'status']
        : id === 'claude-code'
          ? ['auth', 'status', '--json']
          : ['login', '--status']
    const result = await run(args).catch((error) => {
      if (error.code !== 1 || error.killed || error.signal) throw error
      return { code: 1, stdout: String(error.stdout ?? ''), stderr: String(error.stderr ?? '') }
    })
    return parseAccount(id, 'code' in result ? result.code : 0, result.stdout, result.stderr)
  } catch {
    return 'unknown'
  }
}

export async function login(installation: Installation, signal: AbortSignal, home = homedir()) {
  const { id, path } = installation
  if (!path || id === 'deepseek-harness') throw new ToolError('unsupported')
  const args = id === 'claude-code' ? ['auth', 'login'] : ['login']
  const launch = cliInvocation(path, args)
  // 浏览器登录由厂商 CLI 发起，原始输出（含临时登录地址）不回传给渲染进程。
  try {
    const env = accountEnvironment(home)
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
  existingGlobal: string | undefined,
  home: string,
  signal: AbortSignal,
  progress: Progress,
) {
  const env = environment(home)
  if (existingGlobal) env.PATH = dirname(existingGlobal) + ':' + env.PATH
  const engine = release.engine ?? '*'
  let node = resolveCliExecutablePath('node', '', { env, homeDir: home }).path
  let npm = resolveCliExecutablePath('npm', '', { env, homeDir: home }).path
  const compatible = async () => {
    if (!node || !npm || windows) return false
    try {
      return (
        satisfies(await localVersion(node, signal, home), engine) &&
        Boolean(await localVersion(npm, signal, home))
      )
    } catch {
      signal.throwIfAborted()
      return false
    }
  }
  if (!node || !npm || !(await compatible())) {
    // 外部 npm 包需要保持原环境，不擅自更换全局 Node。
    if (
      existingGlobal &&
      release.npm !== '@anthropic-ai/claude-code' &&
      (!node || !satisfies(await localVersion(node, signal, home).catch(() => ''), engine))
    )
      throw new ToolError('node')
    const runtime = release.mirror ? mirrorNode(engine) : await nodeRuntime(engine, signal)
    if (!runtime) throw new ToolError('node')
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
  const local = windows ? stage : join(stage, 'lib')
  if (release.mirror) {
    const lock = pinnedDshLock()
    mkdirSync(local, { recursive: true })
    writeFileSync(join(local, 'package.json'), JSON.stringify(lock.packages['']))
    writeFileSync(join(local, 'package-lock.json'), JSON.stringify(lock))
  }
  const args = [
    realpathSync(npm),
    ...(release.mirror
      ? ['ci', '--registry=https://registry.npmmirror.com', '--replace-registry-host=npmjs']
      : [
          'install',
          '--global',
          '--prefix',
          stage,
          '--registry=https://registry.npmjs.org',
          release.npm + '@' + release.version,
        ]),
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--no-update-notifier',
    '--fetch-retries=1',
  ]
  const options = {
    env: {
      ...env,
      npm_config_userconfig: join(stage, 'empty.npmrc'),
      npm_config_globalconfig: join(stage, 'empty-global.npmrc'),
    },
    cwd: release.mirror ? local : stage,
    signal,
    windowsHide: true,
    timeout: 600000,
    killSignal: 'SIGKILL' as const,
    maxBuffer: 4 * 1024 * 1024,
  }
  try {
    await exec(node, args, options)
    if (release.mirror && !windows) {
      mkdirSync(join(stage, 'bin'), { recursive: true })
      symlinkSync('../lib/node_modules/@deepseek-ai/dsh/lib/bin.js', join(stage, 'bin', 'dsh'))
    }
    if (release.npm === '@anthropic-ai/claude-code') {
      // 官方 npm 包仅在自身目录安装平台二进制。其余依赖继续禁用脚本。
      const pkg = join(stage, 'lib', 'node_modules', release.npm)
      await exec(node, [join(pkg, 'install.cjs')], { ...options, cwd: pkg })
    }
  } catch (error) {
    const detail = String((error as { stderr?: string }).stderr ?? '')
    if (/EINTEGRITY|integrity checksum/i.test(detail)) throw new ToolError('integrity')
    if (/E403|EAI_AGAIN|ECONN|ENOTFOUND|ETIMEDOUT|EHOST|ENET|E50\d|FETCH_ERROR|network/i.test(detail))
      throw new ToolError('network')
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
  if (origin === 'native' && id === 'antigravity') {
    if (!old.path || !nativeBinary(old.path)) throw new ToolError('unsupported')
    const help = await exec(old.path, ['--help'], {
      env: environment(home),
      cwd: home,
      signal,
      timeout: 8000,
      killSignal: 'SIGKILL',
    })
    const text = help.stdout + help.stderr
    if (!/Usage of agy:/i.test(text) || !/update\s+Update CLI/i.test(text) || !text.includes('--model'))
      throw new ToolError('unsupported')
  }
  if (old.guideOnly) throw new ToolError('unsupported')
  if (
    old.manager &&
    old.path &&
    old.real &&
    release.npm &&
    release.npm === npmPackages[id] &&
    ['bun', 'pnpm', 'yarn'].includes(origin)
  ) {
    const env = environment(home)
    if (origin === 'pnpm') env.PNPM_HOME = dirname(old.path)
    if (origin === 'bun') env.BUN_INSTALL = dirname(dirname(old.path))
    const check = async (args: string[]) =>
      (await exec(old.manager!, args, { env, cwd: home, signal, timeout: 8000 })).stdout.trim()
    const dir =
      origin === 'pnpm'
        ? await check(['root', '-g'])
        : origin === 'yarn'
          ? join(await check(['global', 'dir']), 'node_modules')
          : join(env.BUN_INSTALL!, 'install', 'global', 'node_modules')
    const bin =
      origin === 'pnpm'
        ? await check(['bin', '-g'])
        : origin === 'yarn'
          ? await check(['global', 'bin'])
          : join(env.BUN_INSTALL!, 'bin')
    if (
      realpathSync(bin) !== realpathSync(dirname(old.path)) ||
      !old.managerEntry?.startsWith(realpathSync(join(dir, release.npm)) + sep)
    )
      throw new ToolError('unsupported')
    if (current().identity !== old.identity) throw new ToolError('changed')
    signal.throwIfAborted()
    progress('installing')
    const args = origin === 'yarn' ? ['global', 'add'] : ['add', '-g']
    await exec(old.manager, [...args, release.npm + '@' + release.version, '--ignore-scripts'], {
      env,
      cwd: home,
      timeout: 600000,
    })
    progress('verifying')
    if ((await localVersion(old.path, signal, home)) !== release.version) throw new ToolError('version')
    await commit(old.path)
    return
  }
  if (['manual', 'bun', 'pnpm', 'yarn', 'volta'].includes(origin)) throw new ToolError('unsupported')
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
      await stagePackage(prefix, release, old.packageRoot ? old.path : undefined, home, signal, progress)
    } else if (release.artifact) {
      const artifact = release.artifact
      const file = join(stage, 'artifact.archive')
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
    if ((await localVersion(entry(prefix, id), signal, home)) !== release.version)
      throw new ToolError('version')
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
