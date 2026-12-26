import pins from './download-pins.json'
import dshLock from './dsh-lock.json'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { valid, satisfies } from 'semver'
import type { CliAgentBackendId as Id } from '../../src/claude-chat-types'
import type { ToolOrigin, ToolProblem } from '../../src/cli-tools'

export const sites = {
  'claude-code': [
    'https://code.claude.com/docs/en/setup',
    'https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md',
  ],
  codex: ['https://developers.openai.com/codex/cli/', 'https://github.com/openai/codex/releases'],
  'deepseek-harness': [
    'https://github.com/deepseek-ai/deepseek-harness',
    'https://github.com/deepseek-ai/deepseek-harness/releases',
  ],
  antigravity: [
    'https://antigravity.google/docs/getting-started/?tab=cli',
    'https://antigravity.google/docs/cli/changelog/',
  ],
} as const
export const npmPackages: Partial<Record<Id, string>> = {
  'claude-code': '@anthropic-ai/claude-code',
  codex: '@openai/codex',
  'deepseek-harness': '@deepseek-ai/dsh',
}
export type Artifact = { url: string; digest: string; algorithm: 'sha512' | 'sha256'; member?: string }
export type Release = {
  mirror?: boolean
  version: string
  artifact?: Artifact
  npm?: string
  engine?: string
}
export class ToolError extends Error {
  constructor(readonly problem: ToolProblem) {
    super(problem)
  }
}

const claude = 'https://downloads.claude.ai/claude-code-releases'
const agy = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests'
const timeout = 20000

export function releaseVersion(value: unknown) {
  if (typeof value !== 'string' || !valid(value) || value !== valid(value)) throw new ToolError('version')
  return value
}

// 只请求内建发行渠道。GitHub 二进制会转到专用 CDN，不允许任意跨域重定向或明文下载。
let transport: typeof fetch = (...args) => fetch(...args)
export function useCliTransport(request: typeof fetch) {
  transport = request
}
async function get(url: string, signal: AbortSignal) {
  let address = new URL(url)
  for (let count = 0; count < 4; count++) {
    const result = await transport(address, {
      signal,
      redirect: 'manual',
      headers: {
        'user-agent': 'AgentOS-CLI-Manager',
        ...(address.href.startsWith('https://api.github.com/repos/desktop/dugite-native/releases/assets/')
          ? { accept: 'application/octet-stream' } : {}),
      },
    }).catch(() => {
      throw new ToolError('network')
    })
    if (result.ok) return result
    await result.body?.cancel()
    const location = result.headers.get('location')
    if (result.status < 300 || result.status >= 400 || !location) throw new ToolError('network')
    const next = new URL(location, address)
    if (
      next.protocol !== 'https:' ||
      next.username ||
      next.password ||
      next.port ||
      (next.origin !== address.origin &&
        !(
          ['registry.npmmirror.com', 'npmmirror.com'].includes(address.hostname) &&
          next.hostname === 'cdn.npmmirror.com'
        ) &&
        !(['github.com', 'api.github.com'].includes(address.hostname) && next.hostname === 'release-assets.githubusercontent.com'))
    ) {
      throw new ToolError('integrity')
    }
    address = next
  }
  throw new ToolError('network')
}

async function metadata(url: string, signal: AbortSignal) {
  const response = await get(url, AbortSignal.any([signal, AbortSignal.timeout(timeout)]))
  if (!response.body || response.headers.get('content-type')?.includes('text/html'))
    throw new ToolError('network')
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw new ToolError('network')
      })
      if (done) return Buffer.concat(chunks).toString().trim()
      size += value.length
      if (size > 5 * 1024 * 1024) throw new ToolError('integrity')
      chunks.push(Buffer.from(value))
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

function artifact(url: string, digest: unknown, algorithm: Artifact['algorithm'], member?: string): Artifact {
  if (
    typeof digest !== 'string' ||
    !/^[a-f0-9]+$/i.test(digest) ||
    digest.length !== (algorithm === 'sha256' ? 64 : 128)
  ) {
    throw new ToolError('integrity')
  }
  return { url, digest: digest.toLowerCase(), algorithm, member }
}

export async function getRelease(
  id: Id,
  origin: ToolOrigin,
  signal: AbortSignal,
  platform = process.platform,
  arch = process.arch,
): Promise<Release> {
  const json = async (url: string) => JSON.parse(await metadata(url, signal))
  if (origin === 'brew') {
    const cask = id === 'claude-code' ? 'claude-code' : 'codex'
    return {
      version: releaseVersion((await json('https://formulae.brew.sh/api/cask/' + cask + '.json')).version),
    }
  }
  if (
    (['npm', 'pnpm', 'bun', 'yarn', 'volta'].includes(origin) && npmPackages[id]) ||
    id === 'deepseek-harness'
  ) {
    const npm = npmPackages[id]
    if (!npm) throw new ToolError('unsupported')
    const pkg = await json('https://registry.npmjs.org/' + npm.replace('/', '%2f') + '/latest')
    if (pkg.name !== npm) throw new ToolError('integrity')
    return { version: releaseVersion(pkg.version), npm, engine: pkg.engines?.node }
  }
  if (!['darwin', 'linux', 'win32'].includes(platform) || !['arm64', 'x64'].includes(arch))
    throw new ToolError('unsupported')
  if (id === 'claude-code') {
    const version = releaseVersion(await metadata(claude + '/latest', signal))
    const key = platform + '-' + arch
    const manifest = await json(claude + '/' + version + '/manifest.json')
    return {
      version,
      artifact: artifact(
        claude + '/' + version + '/' + key + '/claude' + (platform === 'win32' ? '.exe' : ''),
        manifest.platforms?.[key]?.checksum,
        'sha256',
      ),
    }
  }
  if (id === 'antigravity') {
    const key = (platform === 'win32' ? 'windows' : platform) + '_' + (arch === 'x64' ? 'amd64' : 'arm64')
    const info = await json(agy + '/' + key + '.json')
    const version = releaseVersion(info.version)
    const url = new URL(info.url)
    if (
      url.origin !== 'https://storage.googleapis.com' ||
      url.username ||
      url.password ||
      !url.pathname.startsWith('/antigravity-public/antigravity-cli/' + version + '-')
    )
      throw new ToolError('integrity')
    const member = url.pathname.endsWith('.tar.gz')
      ? 'antigravity'
      : url.pathname.endsWith('.zip')
        ? 'antigravity.exe'
        : undefined
    return { version, artifact: artifact(url.href, info.sha512, 'sha512', member) }
  }
  const release = await json('https://api.github.com/repos/openai/codex/releases/latest')
  const version = releaseVersion(String(release.tag_name).replace(/^rust-v/, ''))
  const target =
    platform === 'darwin' ? 'apple-darwin' : platform === 'linux' ? 'unknown-linux-musl' : 'pc-windows-msvc'
  const member = 'codex-' + (arch === 'arm64' ? 'aarch64' : 'x86_64') + '-' + target
  const file = member + (platform === 'win32' ? '.exe.zip' : '.tar.gz')
  const asset = release.assets?.find((a: { name: string }) => a.name === file)
  if (!asset) throw new ToolError('unsupported')
  return {
    version,
    artifact: artifact(
      'https://github.com/openai/codex/releases/download/rust-v' + version + '/' + file,
      asset.digest?.replace(/^sha256:/, ''),
      'sha256',
      member + (platform === 'win32' ? '.exe' : ''),
    ),
  }
}

// 用户没有兼容 Node 时，DSH 在独立目录使用官方 LTS，不替换系统 Node。
export async function nodeRuntime(engine: string, signal: AbortSignal) {
  const index: { version: string; lts: unknown }[] = JSON.parse(
    await metadata('https://nodejs.org/dist/index.json', signal),
  )
  const entry = index.find((item) => item.lts && satisfies(item.version, engine))
  if (!entry) throw new ToolError('node')
  const version = 'v' + releaseVersion(entry.version.slice(1))
  const folder =
    'node-' + version + '-' + (process.platform === 'win32' ? 'win' : process.platform) + '-' + process.arch
  const file = folder + (process.platform === 'win32' ? '.zip' : '.tar.gz')
  const base = 'https://nodejs.org/dist/' + version + '/'
  const digest = (await metadata(base + 'SHASUMS256.txt', signal))
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .find((parts) => parts[1] === file)?.[0]
  return { folder, archive: artifact(base + file, digest, 'sha256') }
}

export async function download(
  item: Artifact,
  file: string,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  const response = await get(item.url, AbortSignal.any([signal, AbortSignal.timeout(1800000)]))
  if (!response.body || response.headers.get('content-type')?.includes('text/html'))
    throw new ToolError('network')
  const length = Number(response.headers.get('content-length'))
  const digest = createHash(item.algorithm)
  const reader = response.body.getReader()
  async function* data() {
    let bytes = 0,
      previous = -1
    try {
      for (;;) {
        const { value, done } = await reader.read().catch(() => {
          throw new ToolError('network')
        })
        if (done) return
        bytes += value.length
        if (bytes > 1024 ** 3) throw new ToolError('integrity')
        digest.update(value)
        const percent = Math.min(99, Math.floor((bytes / length) * 100))
        if (length > 0 && percent > previous) {
          previous = percent
          progress(percent)
        }
        yield value
      }
    } finally {
      await reader.cancel().catch(() => undefined)
    }
  }
  await pipeline(data(), createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal })
  if (digest.digest('hex') !== item.digest) throw new ToolError('integrity')
  progress(100)
}

// 镜像只传输文件。版本与完整性来自构建时冻结的官方摘要，不能从 IPC 指定。
export function mirrorRelease(
  id: Id,
  origin: ToolOrigin,
  platform = process.platform,
  arch = process.arch,
): Release | undefined {
  if (!['missing', 'managed'].includes(origin) || id === 'antigravity') return
  if (id === 'deepseek-harness') {
    const pkg = dshLock.packages['node_modules/@deepseek-ai/dsh']
    if (!mirrorNode(pkg.engines.node, platform, arch)) return
    return { version: pkg.version, mirror: true, npm: npmPackages[id], engine: pkg.engines.node }
  }
  const pin = pins.binaries[[id, platform, arch].join('-') as keyof typeof pins.binaries]
  if (!pin) return
  const target =
    platform === 'darwin' ? 'apple-darwin' : platform === 'linux' ? 'unknown-linux-musl' : 'pc-windows-msvc'
  const member =
    id === 'claude-code'
      ? 'claude'
      : 'vendor/' + (arch === 'arm64' ? 'aarch64' : 'x86_64') + '-' + target + '/bin/codex'
  return {
    version: pin.version,
    mirror: true,
    artifact: artifact(
      'https://registry.npmmirror.com' + pin.path,
      pin.digest,
      'sha512',
      'package/' + member + (platform === 'win32' ? '.exe' : ''),
    ),
  }
}
export function mirrorNode(engine: string, platform = process.platform, arch = process.arch) {
  const suffix =
    '-' + (platform === 'win32' ? 'win' : platform) + '-' + arch + (platform === 'win32' ? '.zip' : '.tar.gz')
  for (const [file, hash] of Object.entries(pins.node)) {
    const version = file.split('-')[1]
    if (file.endsWith(suffix) && satisfies(version, engine))
      return {
        folder: file.replace(/\.(zip|tar\.gz)$/, ''),
        archive: artifact('https://npmmirror.com/mirrors/node/' + version + '/' + file, hash, 'sha256'),
      }
  }
}
export function pinnedDshLock() {
  return dshLock
}
