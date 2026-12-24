/**
 * CLI 后端可执行文件环境与路径探测辅助（无任何 SDK 依赖）。
 * Executable PATH builder and binary auto-detection for CLI agent backends.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export type EnvRecord = Record<string, string | undefined>

function getCommonCliBinDirs(homeDir = os.homedir(), platform = process.platform): string[] {
  if (platform === 'win32') {
    const appData = process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming')
    const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local')
    return [
      path.join(appData, 'npm'),
      path.join(localAppData, 'Programs'),
      path.join(homeDir, '.local', 'bin'),
      path.join(homeDir, '.cargo', 'bin'),
    ]
  }
  return [
    path.join(homeDir, '.local', 'bin'),
    path.join(homeDir, '.npm-global', 'bin'),
    path.join(homeDir, '.pnpm'),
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
  options: { homeDir?: string; platform?: NodeJS.Platform } = {},
): EnvRecord {
  const platform = options.platform ?? process.platform
  const homeDir = options.homeDir ?? os.homedir()
  const delimiter = platform === 'win32' ? ';' : ':'
  const currentPath = baseEnv.PATH || baseEnv.Path || ''
  const existing = currentPath.split(delimiter).map((s) => s.trim()).filter(Boolean)
  const merged: string[] = []
  const seen = new Set<string>()
  const push = (dir: string) => {
    if (!dir || seen.has(dir)) return
    seen.add(dir)
    merged.push(dir)
  }

  for (const dir of existing) push(dir)
  for (const dir of getCommonCliBinDirs(homeDir, platform)) push(dir)

  // 也扫描 ~/.nvm/versions/node/*/bin（若存在）
  if (platform !== 'win32') {
    const nvmRoot = path.join(homeDir, '.nvm', 'versions', 'node')
    try {
      const entries = fs.readdirSync(nvmRoot)
      for (const entry of entries.sort().reverse()) {
        push(path.join(nvmRoot, entry, 'bin'))
      }
    } catch {
      // ignore missing nvm dir
    }
  }

  const nextPath = merged.join(delimiter)
  return {
    ...baseEnv,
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

  const env = buildCliExecutableEnv(options.env ?? process.env, {
    homeDir: options.homeDir,
    platform,
  })
  const delimiter = platform === 'win32' ? ';' : ':'
  const dirs = (env.PATH || '').split(delimiter).filter(Boolean)
  const candidates =
    platform === 'win32'
      ? [binaryName, `${binaryName}.cmd`, `${binaryName}.exe`, `${binaryName}.bat`]
      : [binaryName]

  for (const dir of dirs) {
    if (!(platform === 'win32' ? path.win32.isAbsolute(dir) : path.isAbsolute(dir))) continue
    if (/[/\\]app\.asar(?:\.unpacked)?[/\\]/i.test(dir)) continue
    for (const candidate of candidates) {
      const fullPath = path.join(dir, candidate)
      if (isExecutableFile(fullPath, platform)) {
        return { found: true, path: fullPath, source: 'detected' }
      }
    }
  }

  return { found: false, source: 'missing' }
}

/** npm 在 Windows 创建的 .cmd 不能传给无 shell 的 spawn。只解析已知包的固定入口。 */
export function cliInvocation(command: string, args: string[]) {
  const win = process.platform === 'win32'
  let actual = command
  if (win && command.toLowerCase().endsWith('.cmd')) {
    const entry: Record<string,string> = {
      'codex.cmd':'@openai/codex/bin/codex.js',
      'dsh.cmd':'@deepseek-ai/dsh/lib/bin.js',
      'claude.cmd':'@anthropic-ai/claude-code/bin/claude.exe',
    }
    const script = entry[path.basename(command).toLowerCase()]
    if (script) actual = path.join(path.dirname(command),'node_modules',script)
  }
  if (!win && path.basename(actual) !== 'dsh') return {command:actual,args}
  if (!path.isAbsolute(actual) || !fs.existsSync(actual)) return {command:actual,args}
  const real = fs.realpathSync(actual)
  const suffix = path.join('node_modules','@deepseek-ai','dsh','lib','bin.js')
  if (real.endsWith(path.sep + suffix)) {
    const prefix = path.resolve(real.slice(0,-suffix.length),win ? '.' : '..')
    const runtime = path.join(prefix,'runtime',win ? 'node.exe' : 'bin/node')
    if (isExecutableFile(runtime)) return {command: runtime,args:[real,...args]}
  }
  if (win && actual.endsWith('.js')) {
    const node = resolveCliExecutablePath('node')
    if (!node.path) throw new Error('请先安装 Node.js。')
    return {command: node.path, args:[real,...args]}
  }
  return {command:actual,args}
}
