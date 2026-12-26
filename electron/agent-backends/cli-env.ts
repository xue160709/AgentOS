/**
 * CLI 后端可执行文件环境与路径探测辅助（无任何 SDK 依赖）。
 * Executable PATH builder and binary auto-detection for CLI agent backends.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let sharedGitDir: string | undefined
let portableGit = false

export function setSharedGitDirectory(dir?: string, managed = false) {
  portableGit = managed
  sharedGitDir = dir
}

export type EnvRecord = Record<string, string | undefined>

function getCommonCliBinDirs(
  homeDir = os.homedir(),
  platform = process.platform,
  env: EnvRecord = process.env,
): string[] {
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homeDir, 'AppData', 'Roaming')
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local')
    return [
      path.join(appData, 'npm'),
      path.join(localAppData, 'pnpm'),
      path.join(localAppData, 'Volta', 'bin'),
      path.join(homeDir, '.bun', 'bin'),
      path.join(homeDir, 'scoop', 'shims'),
      path.join(localAppData, 'Programs'),
      path.join(homeDir, '.local', 'bin'),
      path.join(homeDir, '.cargo', 'bin'),
    ]
  }
  return [
    path.join(homeDir, '.local', 'bin'),
    path.join(homeDir, '.npm-global', 'bin'),
    path.join(homeDir, '.pnpm'),
    path.join(homeDir, 'Library', 'pnpm'),
    path.join(homeDir, '.local', 'share', 'pnpm'),
    path.join(homeDir, '.volta', 'bin'),
    path.join(homeDir, '.yarn', 'bin'),
    path.join(homeDir, '.asdf', 'shims'),
    '/home/linuxbrew/.linuxbrew/bin',
    path.join(homeDir, '.bun', 'bin'),
    path.join(homeDir, '.cargo', 'bin'),
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ]
}

/**
 * 扩展子进程 PATH（解决 macOS 从 Finder 启动 Electron 时丢失 ~/.local/bin、~/.npm-global/bin、/opt/homebrew/bin 的问题）。
 */
export function buildCliExecutableEnv(
  baseEnv: EnvRecord = process.env,
  options: { homeDir?: string; platform?: NodeJS.Platform; skipSharedGit?: boolean } = {},
): EnvRecord {
  const platform = options.platform ?? process.platform
  const homeDir = options.homeDir ?? os.homedir()
  const delimiter = platform === 'win32' ? ';' : ':'
  const currentPath = baseEnv.PATH || baseEnv.Path || ''
  const existing = currentPath
    .split(delimiter)
    .map((s) => s.trim())
    .filter(Boolean)
  const merged: string[] = []
  const seen = new Set<string>()
  const push = (dir: string) => {
    if (!dir || seen.has(dir)) return
    seen.add(dir)
    merged.push(dir)
  }

  for (const dir of existing) push(dir)
  if (baseEnv.PNPM_HOME) push(baseEnv.PNPM_HOME)
  for (const key of ['VOLTA_HOME', 'BUN_INSTALL', 'NPM_CONFIG_PREFIX', 'npm_config_prefix']) {
    const dir = baseEnv[key]
    if (dir) push(platform === 'win32' && key.toLowerCase().includes('prefix') ? dir : path.join(dir, 'bin'))
  }
  for (const dir of getCommonCliBinDirs(homeDir, platform, baseEnv)) push(dir)

  // 也扫描 ~/.nvm/versions/node/*/bin（若存在）
  if (platform !== 'win32') {
    for (const nvmRoot of [
      path.join(baseEnv.NVM_DIR || path.join(homeDir, '.nvm'), 'versions', 'node'),
      path.join(homeDir, '.asdf', 'installs', 'nodejs'),
      path.join(homeDir, '.local', 'share', 'mise', 'installs', 'node'),
    ]) {
      try {
        const entries = fs.readdirSync(nvmRoot)
        for (const entry of entries.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) {
          push(path.join(nvmRoot, entry, 'bin'))
        }
      } catch {
        // ignore missing nvm dir
      }
    }
  }

  // Keep Node and the other tools in their original order when the first Git already works.
  if (sharedGitDir && !options.skipSharedGit && platform === process.platform) {
    const git = platform === 'win32' ? 'git.exe' : 'git'
    const first = merged.findIndex(dir => isExecutableFile(path.join(dir, git)))
    if (first < 0) push(sharedGitDir)
    else if (merged[first] !== sharedGitDir) {
      const index = merged.indexOf(sharedGitDir)
      if (index >= 0) merged.splice(index, 1)
      merged.splice(first, 0, sharedGitDir)
    }
  }
  // Portable Unix builds use a build-time prefix, so resolve helpers and templates relative to the app.
  const gitRoot = portableGit && sharedGitDir && !options.skipSharedGit && platform === process.platform && platform !== 'win32'
    ? path.dirname(sharedGitDir) : undefined
  const nextPath = merged.join(delimiter)
  return {
    ...baseEnv,
    ...(gitRoot ? {
      GIT_EXEC_PATH: baseEnv.GIT_EXEC_PATH || path.join(gitRoot, 'libexec', 'git-core'),
      GIT_TEMPLATE_DIR: baseEnv.GIT_TEMPLATE_DIR || path.join(gitRoot, 'share', 'git-core', 'templates'),
    } : {}),
    PATH: nextPath,
    ...(platform === 'win32' ? { Path: nextPath } : {}),
  }
}

export function isExecutableFile(filePath: string, platform = process.platform): boolean {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) return false
    if (platform === 'win32') return true
    fs.accessSync(filePath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * 按「用户自定义路径优先 → PATH 与常见目录自动探测」解析 CLI 可执行文件。
 */
export function resolveCliExecutablePath(
  binaryName: string,
  customPath?: string,
  options: { env?: EnvRecord; homeDir?: string; platform?: NodeJS.Platform } = {},
): { found: boolean; path?: string; source: 'custom' | 'detected' | 'missing' } {
  const platform = options.platform ?? process.platform
  const trimmedCustom = typeof customPath === 'string' ? customPath.trim() : ''
  if (trimmedCustom) {
    const expanded = trimmedCustom.startsWith('~/')
      ? path.join(options.homeDir ?? os.homedir(), trimmedCustom.slice(2))
      : trimmedCustom
    if (isExecutableFile(expanded, platform)) {
      return { found: true, path: path.resolve(expanded), source: 'custom' }
    }
    return { found: false, path: expanded, source: 'missing' }
  }

  const paths = discoverExecutablePaths(binaryName, options)
  const best = recommendations.get(binaryName)
  const selected =
    best && paths.includes(best.path) && fingerprint(best.path) === best.key ? best.path : paths[0]
  return selected ? { found: true, path: selected, source: 'detected' } : { found: false, source: 'missing' }
}

// 仅缓存当前进程已探测的推荐项。用户显式选择始终优先。
const recommendations = new Map<string, { path: string; key: string }>()
function fingerprint(file: string) {
  try {
    const stat = fs.statSync(file)
    return [stat.dev, stat.ino, stat.size, stat.mtimeMs].join(':')
  } catch {
    return ''
  }
}
export function recommendExecutable(binary: string, file?: string) {
  if (file) recommendations.set(binary, { path: file, key: fingerprint(file) })
  else recommendations.delete(binary)
}
export function discoverExecutablePaths(
  binaryName: string,
  options: { env?: EnvRecord; homeDir?: string; platform?: NodeJS.Platform } = {},
) {
  const platform = options.platform ?? process.platform
  const result: string[] = []
  const env = buildCliExecutableEnv(options.env ?? process.env, {
    homeDir: options.homeDir,
    platform,
  })
  const delimiter = platform === 'win32' ? ';' : ':'
  const dirs = (env.PATH || '').split(delimiter).filter(Boolean)
  const candidates =
    platform === 'win32' ? [binaryName + '.exe', binaryName + '.cmd', binaryName] : [binaryName]

  for (const dir of dirs) {
    if (!(platform === 'win32' ? path.win32.isAbsolute(dir) : path.isAbsolute(dir))) continue
    if (/[/\\]app\.asar(?:\.unpacked)?[/\\]/i.test(dir)) continue
    for (const candidate of candidates) {
      const fullPath = path.join(dir, candidate)
      if (isExecutableFile(fullPath, platform)) {
        // 不自动执行其他用户可以替换的候选。手动选择仍由用户决定。
        if (platform !== 'win32') {
          try {
            if (
              (fs.statSync(dir).mode |
                fs.statSync(fullPath).mode |
                fs.statSync(path.dirname(fs.realpathSync(fullPath))).mode) &
              0o002
            )
              continue
          } catch {
            continue
          }
        }
        result.push(fullPath)
      }
    }
  }

  // Windows 托管安装没有 ~/.local/bin 链接。清除手填路径后仍能找回。
  if (platform === 'win32') {
    const id = (
      { claude: 'claude-code', codex: 'codex', dsh: 'deepseek-harness', agy: 'antigravity' } as Record<
        string,
        string
      >
    )[binaryName]
    if (id) {
      const base = path.join(
        options.homeDir ?? os.homedir(),
        '.local',
        'share',
        'agentos',
        'cli',
        id,
        'current',
      )
      const program =
        binaryName === 'dsh'
          ? path.join(base, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
          : path.join(base, 'bin', binaryName + '.exe')
      if (isExecutableFile(program, platform)) result.push(program)
    }
  }
  return result
}

/** npm 在 Windows 创建的 .cmd 不能传给无 shell 的 spawn。只解析已知包的固定入口。 */
export function cliInvocation(command: string, args: string[]) {
  const win = process.platform === 'win32'
  let actual = command
  if (win && command.toLowerCase().endsWith('.cmd')) {
    const entry: Record<string, string> = {
      'codex.cmd': '@openai/codex/bin/codex.js',
      'dsh.cmd': '@deepseek-ai/dsh/lib/bin.js',
      'claude.cmd': '@anthropic-ai/claude-code/bin/claude.exe',
    }
    const script = entry[path.basename(command).toLowerCase()]
    if (script) actual = path.join(path.dirname(command), 'node_modules', script)
  }
  if (!win && path.basename(actual) !== 'dsh') return { command: actual, args }
  if (!path.isAbsolute(actual) || !fs.existsSync(actual)) return { command: actual, args }
  const real = fs.realpathSync(actual)
  const suffix = path.join('node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  if (real.endsWith(path.sep + suffix)) {
    const prefix = path.resolve(real.slice(0, -suffix.length), win ? '.' : '..')
    const runtime = path.join(prefix, 'runtime', win ? 'node.exe' : 'bin/node')
    if (isExecutableFile(runtime)) return { command: runtime, args: [real, ...args] }
  }
  if (win && actual.endsWith('.js')) {
    const node = resolveCliExecutablePath('node')
    if (!node.path) throw new Error('请先安装 Node.js。')
    return { command: node.path, args: [real, ...args] }
  }
  return { command: actual, args }
}
