import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { resolveCliExecutablePath } from '../agent-backends/cli-env'
import { RuntimeChildProcess } from '../local-app-runtime/child-process'
import { LOCAL_APP_RUNTIME_DEFAULTS } from '../local-app-runtime/defaults'

export function checkFile(file: string) {
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new Error('缺少可信运行文件，请重新构建应用。')
}

const packageName = /^(?:@[a-zA-Z0-9_.-]+\/)?[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/
const fields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']

// 安装命令、源、工作区边界由宿主决定，项目与锁文件仅提供版本和内容摘要。
export function validateLock(directory: string, options?: { legacy?: boolean }) {
  for (const name of ['.npmrc', 'empty.npmrc', 'empty-global.npmrc', 'npm-shrinkwrap.json']) {
    if (existsSync(join(directory, name))) throw new Error('安装目录存在额外的 npm 配置，请重新构建应用。')
  }
  const manifest = join(directory, 'package.json')
  const lockFile = join(directory, 'package-lock.json')
  if (!existsSync(manifest) && !existsSync(lockFile)) return false
  if (!existsSync(manifest) || !existsSync(lockFile)) throw new Error('请同时提供 package.json 和 package-lock.json。')
  checkFile(manifest)
  checkFile(lockFile)
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
  const lock = JSON.parse(readFileSync(lockFile, 'utf8'))
  if (pkg.workspaces || (!options?.legacy && pkg.overrides) || ![2, 3].includes(lock.lockfileVersion) || !lock.packages?.['']) {
    throw new Error('请使用独立的 npm 项目和第 2 或 3 版锁文件。')
  }
  for (const field of fields) {
    for (const [name, spec] of Object.entries(pkg[field] ?? {})) {
      if (!packageName.test(name) || typeof spec !== 'string' || /[:/\\]/.test(spec) || spec !== lock.packages[''][field]?.[name] ||
        (field === 'dependencies' && !lock.packages['node_modules/' + name])) {
        throw new Error('依赖清单与锁文件不符，请使用已锁定的 npm 版本。')
      }
    }
  }
  for (const [name, entry] of Object.entries<Record<string, unknown>>(lock.packages)) {
    if (!name) continue
    const url = typeof entry?.resolved === 'string' && URL.canParse(entry.resolved) ? new URL(entry.resolved) : null
    if (!name.startsWith('node_modules/') || !name.slice(13).split('/node_modules/').every(id => packageName.test(id)) ||
      name.includes('..') || entry?.link || url?.origin !== 'https://registry.npmjs.org' || url.username || url.password ||
      typeof entry.integrity !== 'string' || !/^sha(256|384|512)-[\w+/]+=*$/.test(entry.integrity)) {
      throw new Error('依赖须锁定到 npm 官方源的 HTTPS 包并包含完整性校验。')
    }
  }
  return true
}

export function npmCli() {
  const npm = resolveCliExecutablePath('npm').path
  if (!npm) throw new Error('未找到 npm，无法安装应用依赖。')
  const cli = process.platform === 'win32' && npm.toLowerCase().endsWith('.cmd')
    ? join(dirname(npm), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    : realpathSync(npm)
  checkFile(cli)
  return cli
}

type InstallOptions = {
  directory: string; cache: string; check: () => void; signal: AbortSignal; node: string; cli: string
  offline?: boolean; installScripts?: boolean
}
export async function installDependencies(options: InstallOptions) {
  const { directory, node, cli, signal, check, cache, installScripts } = options
  check()
  signal.throwIfAborted()
  // 仅从 npm 输出取得可公开的包名和错误代码，不转发安装脚本输出、凭据或下载地址。
  let code = '', dependency = ''
  const child = RuntimeChildProcess.run({
    executable: node,
    args: [cli, 'ci', installScripts === true ? '--ignore-scripts=false' : '--ignore-scripts',
      '--no-audit', '--no-fund', '--no-update-notifier', ...(installScripts === true ? [] : ['--no-bin-links']),
      '--omit=dev', options.offline ? '--offline' : '--prefer-offline',
      '--fetch-retries=1', '--registry=https://registry.npmjs.org'],
    cwd: directory,
    env: {
      PATH: [dirname(node), process.env.PATH].filter(Boolean).join(delimiter),
      npm_config_userconfig: join(directory, 'empty.npmrc'),
      npm_config_globalconfig: join(directory, 'empty-global.npmrc'),
      npm_config_cache: cache,
    },
    onLine: (_stream, chunk) => {
      code ||= chunk.match(/npm (?:error|ERR!) code ([A-Z0-9_]{2,32})\b/)?.[1] ?? ''
      dependency ||= chunk.match(/registry\.npmjs\.org\/((?:@[\w.-]+\/)?[\w.-]+)\/-\//)?.[1] ?? ''
    },
  })
  const result = await child.awaitExit({ timeoutMs: LOCAL_APP_RUNTIME_DEFAULTS.prepareTimeoutMs, signal })
  if (result.aborted) throw new Error('项目应用授权已失效或安装已取消。')
  check()
  if (result.timedOut) throw new Error('依赖安装超时。')
  if (result.code !== 0) {
    const details = [dependency.slice(0, 120), code].filter(Boolean).join(' · ')
    throw new Error('依赖安装失败' + (details ? '（' + details + '）' : '') + '，请检查 npm、网络和依赖锁是否一致。')
  }
}
