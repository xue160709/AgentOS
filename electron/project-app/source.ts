import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, realpathSync,
  renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import type { WorkspaceProject } from '../../src/components/types'
import { nativeFiles } from '../../src/project-app/collection-entries.mjs'
import { COLLECTION_ITEMS, collectionAppId, collectionLibraries, collectionPermissions } from '../../src/project-app/collection'
import type { AppManifest, ConfigureProject, ProjectSpace } from '../../src/project-app/contract'
import { checkManifest, validSourceName } from './source-manifest'
import { builderGuide, projectAppTypes, starterApp } from '../../src/project-app/catalog'

export type SourceSnapshot = { files: Record<string, string>; binary?: Record<string, string>; manifest: AppManifest; revision: string }
export type CompiledApp = { script: string; server?: string }
export const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')

export function canonicalDirectory(name: string) {
  if (!path.isAbsolute(name) || /[\x00-\x1f]/.test(name)) throw new Error('请选择本机的绝对目录路径')
  const root = realpathSync.native(name)
  if (!statSync(root).isDirectory()) throw new Error('所选路径不是文件夹')
  return root
}

export function folderAvailable(folder: string) {
  try { return canonicalDirectory(folder) === folder } catch { return false }
}

const MiB = 1024 * 1024
const ignoredDirectories = new Set(['node_modules', '.venv', 'venv', '__pycache__', '.cache', '.pytest_cache', '.mypy_cache'])
const asset = /\.(?:png|jpe?g|gif|webp|ico|avif|woff2?|ttf|otf|wasm)$/i
const script = /\.(?:[jt]sx?|[cm]js|[cm]ts|json)$/
const config = /^(?:tsconfig(?:\..+)?|jsconfig|npm-shrinkwrap|package(?:-lock)?)\.json$/i

function readBytes(file: string, limit: number) {
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) {
      throw new Error('只支持不大于 ' + limit / MiB + ' MB 的独立普通文件：' + path.basename(file))
    }
    // 即使源文件被同步程序替换或持续追加，也不能无限读取或把两个版本混成同一次授权。
    const bytes = Buffer.allocUnsafe(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, offset)
      if (!n) throw new Error('读取期间源码已变化，请重试')
      offset += n
    }
    const after = lstatSync(file)
    if (!after.isFile() || after.nlink !== 1 || stat.dev !== after.dev || stat.ino !== after.ino ||
      stat.size !== after.size || stat.ctimeMs !== after.ctimeMs || realpathSync.native(file) !== file) {
      throw new Error('源码被替换或通过链接引用，请检查后重试')
    }
    return bytes
  } finally { closeSync(fd) }
}

function validV2File(key: string, name: string, manifest: AppManifest) {
  if (!validSourceName(name)) return false
  if (key.startsWith('client/') && manifest.mode === 'native') return /^[\w.-]+\.tsx?$/.test(name)
  if (config.test(name)) return /^(?:client|server)\/package(?:-lock)?\.json$/.test(key)
  if (key.startsWith('services/')) return /\.(?:py|txt|json|csv|md)$/.test(name)
  return script.test(name) || asset.test(name) || /\.(?:css|svg|txt|csv|md)$/.test(name)
}

/** 发布和安装都从已校验的内存快照还原，绝不递归复制开发者的依赖目录或环境。 */
export function writeSnapshot(snapshot: SourceSnapshot, directory: string) {
  if (!path.isAbsolute(directory)) throw new Error('快照目录应为绝对路径')
  const ensure = (dir: string) => {
    if (folderAvailable(dir)) return
    if (lstatSync(dir, { throwIfNoEntry: false }) || path.dirname(dir) === dir) throw new Error('快照目标目录不能包含链接')
    ensure(path.dirname(dir))
    mkdirSync(dir, { mode: 0o700 })
  }
  ensure(directory)
  const write = (key: string, body: string | Buffer) => {
    const parts = key.split('/')
    if (key !== 'agentos.json' && (!['client','server','services'].includes(parts[0]) || parts.length < 2 ||
      !parts.every(name => snapshot.manifest.api === 1
        ? name !== '.' && name !== '..' && /^[\w.-]+$/.test(name)
        : validSourceName(name)))) throw new Error('无效的快照路径')
    const file = path.join(directory, ...parts)
    ensure(path.dirname(file))
    writeFileSync(file, body, { mode: 0o600, flag: 'wx' })
  }
  for (const [key, body] of Object.entries(snapshot.files)) write(key, body)
  for (const [key, body] of Object.entries(snapshot.binary ?? {})) write(key, Buffer.from(body, 'base64'))
}

export function snapshotApp(root: string, expected?: string): SourceSnapshot {
  if (!folderAvailable(root)) throw new Error('应用源码目录不可用，请在项目设置中重新指定')
  const files: Record<string, string> = {}
  const binary: Record<string, string> = {}
  const manifestFile = path.join(root, 'agentos.json')
  if (realpathSync.native(manifestFile) !== manifestFile) throw new Error('应用源码不可通过链接引用')
  const manifestBytes = readBytes(manifestFile, 2 * MiB)
  files['agentos.json'] = manifestBytes.toString('utf8')
  const manifest = checkManifest(files['agentos.json'])
  if (expected && manifest.id !== expected) throw new Error('应用标识已改变，请重新导入并检查权限')
  const v2 = manifest.api === 2
  if (v2 && !Buffer.from(files['agentos.json']).equals(manifestBytes)) throw new Error('agentos.json 需要 UTF-8 编码')
  let bytes = manifestBytes.length, count = 1, folders = 0
  const add = (name: string) => {
    const file = path.join(root, name)
    if (realpathSync.native(file) !== file) throw new Error('应用源码不可通过链接引用')
    const isBinary = v2 && asset.test(name)
    const data = readBytes(file, isBinary ? 16 * MiB : v2 && name.endsWith('/package-lock.json') ? 8 * MiB : 2 * MiB)
    bytes += data.length
    count++
    if (v2 ? bytes > 32 * MiB || count > 2048 : bytes > 4 * MiB || count > 120) {
      throw new Error(v2 ? '项目应用超过 2048 个文件或 32 MB' : '项目应用超过 120 个文件或 4 MB')
    }
    if (isBinary) binary[name] = data.toString('base64')
    else {
      const body = data.toString('utf8')
      if (v2 && (!Buffer.from(body).equals(data) || body.includes('\0'))) throw new Error('请使用 UTF-8 文本：' + name)
      files[name] = body
    }
  }
  const walk = (dir: string) => {
    if (!folderAvailable(path.join(root, dir)) || dir.split('/').length > (v2 ? 16 : 8) ||
      (v2 && ++folders > 1024)) throw new Error('应用源码目录或层级无效')
    const entries = readdirSync(path.join(root, dir), { withFileTypes: true })
    if (entries.length > (v2 ? 2048 : 200)) throw new Error('应用目录文件过多')
    const names = new Set<string>()
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const key = dir + '/' + entry.name
      if (entry.name === '.DS_Store' || entry.name === 'node_modules') continue
      if (!v2) {
        if (entry.isDirectory() && dir !== 'server' && /^[\w-]+$/.test(entry.name)) walk(key)
        else if (entry.isFile() && (dir === 'server' ? /^(?:index\.ts|package(?:-lock)?\.json)$/ : /^[\w.-]+\.tsx?$/).test(entry.name)) add(key)
        else throw new Error('应用源码不支持该文件或链接 ' + key)
        continue
      }
      const name = entry.name.normalize('NFC').toLowerCase()
      if (entry.isDirectory() && ignoredDirectories.has(name)) continue
      if (names.has(name)) throw new Error('应用内有大小写或编码冲突的路径 ' + key)
      names.add(name)
      if (dir === 'services' && (!entry.isDirectory() || !manifest.services?.some(s => s.id === entry.name))) {
        throw new Error('应用包含未声明的服务 ' + key)
      }
      if (entry.isDirectory() && validSourceName(entry.name)) walk(key)
      else if (entry.isFile() && validV2File(key, entry.name, manifest)) add(key)
      else throw new Error('应用源码不支持该文件或链接 ' + key)
    }
  }
  walk('client')
  if (manifest.mode === 'web') {
    const entries = ['client/main.ts', 'client/main.tsx'].filter(name => name in files)
    if (entries.length !== 1 || !files[entries[0]].trim()) throw new Error('仅保留一个前端入口 client/main.ts 或 client/main.tsx')
  } else if (!files['client/App.tsx']) throw new Error('缺少前端入口 client/App.tsx')
  const beforeServer = count
  if (pathExistsNoFollow(path.join(root, 'server'))) walk('server')
  const hasServer = !!files['server/index.ts']?.trim()
  if (manifest.permissions.includes('node') !== hasServer || (!hasServer && count > beforeServer)) {
    throw new Error('Node 权限必须与 server/index.ts 同时声明')
  }
  for (const dir of ['client', 'server']) {
    const pkg = files[dir + '/package.json'], lock = files[dir + '/package-lock.json']
    if ((pkg !== undefined || lock !== undefined) && (!pkg?.trim() || !lock?.trim())) {
      throw new Error((dir === 'client' ? '前端' : '后端') + '必须同时提供依赖清单与锁文件')
    }
  }
  if (v2 && pathExistsNoFollow(path.join(root, 'services'))) walk('services')
  for (const service of manifest.services ?? []) {
    if (service.kind !== 'python') continue
    const base = 'services/' + service.id + '/'
    if (!files[base + service.entry]?.trim() || (service.requirements && !(base + service.requirements in files))) {
      throw new Error('请检查 Python 入口及依赖文件 ' + service.id)
    }
  }
  // 不给历史快照增加空字段，预编译阅读栏目和以前保存的授权继续使用原摘要。
  if (!Object.keys(binary).length) return { files, manifest, revision: digest(files) }
  return { files, binary, manifest, revision: digest([files, binary]) }
}

function createTemplate(primary: string, title: string) {
  const preferred = path.join(primary, '.agentos')
  const target = existsSync(preferred) && !existsSync(path.join(preferred, 'agentos.json')) ? path.join(primary, '.agentos-home') : preferred
  if (existsSync(target)) return target
  const temporary = path.join(primary, '.agentos-init-' + randomUUID())
  mkdirSync(temporary, { mode: 0o700 })
  try {
    const manifest: AppManifest = { id: 'app-' + randomUUID(), api: 1, name: title.slice(0,100), version: '1.0.0', permissions: [] }
    checkManifest(JSON.stringify(manifest))
    mkdirSync(path.join(temporary, 'client'))
    mkdirSync(path.join(temporary, '.agents/skills/agentos-app-builder'), { recursive: true })
    for (const [file, text] of Object.entries({
      'agentos.json': JSON.stringify(manifest, null, 2) + '\n', 'agentos.d.ts': projectAppTypes + '\n',
      '.agents/skills/agentos-app-builder/SKILL.md': builderGuide + '\n', 'client/App.tsx': starterApp + '\n',
    })) writeFileSync(path.join(temporary, file), text, { flag: 'wx' })
    if (existsSync(target)) throw new Error('应用目录已存在，请重新选择')
    renameSync(temporary, target)
  } catch (err) {
    rmSync(temporary, { recursive: true, force: true })
    throw err
  }
  return target
}

function pathExistsNoFollow(target: string) {
  try {
    lstatSync(target)
    return true
  } catch {
    return false
  }
}

function readLstat(target: string, missingMessage: string) {
  try {
    return lstatSync(target)
  } catch {
    throw new Error(missingMessage)
  }
}

function prepareCollectionSpace(command: ConfigureProject, old?: WorkspaceProject): ProjectSpace {
  if (command.projectId !== undefined || old !== undefined || command.folderIds !== undefined) {
    throw new Error('合集导入仅支持新增项目')
  }
  if (command.home !== 'import' || !command.source) {
    throw new Error('合集导入必须使用导入应用模式')
  }
  const item = COLLECTION_ITEMS.find((entry) => entry.name === command.name)
  if (!item) throw new Error(`合集项目名称无效：${command.name}`)
  const expectedPathCount = 1 + collectionLibraries(item).length
  if (command.paths.length !== expectedPathCount) {
    throw new Error(`合集导入必须提供精确 ${expectedPathCount} 个目录`)
  }

  const collectionRoot = canonicalDirectory(command.collectionRoot!)
  if (pathExistsNoFollow(path.join(collectionRoot, 'agentos.json'))) {
    throw new Error('合集根目录不允许存在 agentos.json')
  }

  const expectedSlugDir = path.join(collectionRoot, item.slug)
  const slugStat = readLstat(expectedSlugDir, `合集子目录不存在：${item.slug}`)
  if (slugStat.isSymbolicLink() || !slugStat.isDirectory() || realpathSync.native(expectedSlugDir) !== expectedSlugDir) {
    throw new Error(`合集子目录不可通过软链越界：${item.slug}`)
  }
  if (pathExistsNoFollow(path.join(expectedSlugDir, 'agentos.json'))) {
    throw new Error(`合集子目录根不允许伪造 agentos.json：${item.slug}`)
  }

  const primaryPath = canonicalDirectory(command.paths[0])
  const resolvedPrimary = path.resolve(command.paths[0])
  if (
    primaryPath !== expectedSlugDir ||
    canonicalDirectory(path.dirname(resolvedPrimary)) !== collectionRoot ||
    path.basename(resolvedPrimary) !== item.slug ||
    lstatSync(resolvedPrimary).isSymbolicLink()
  ) {
    throw new Error(`合集应用目录与预期子目录不一致：${item.slug}`)
  }

  const sourcePath = canonicalDirectory(command.source)
  const resolvedSource = path.resolve(command.source)
  if (
    sourcePath !== expectedSlugDir ||
    canonicalDirectory(path.dirname(resolvedSource)) !== collectionRoot ||
    path.basename(resolvedSource) !== item.slug ||
    lstatSync(resolvedSource).isSymbolicLink()
  ) {
    throw new Error(`合集应用来源目录与预期子目录不一致：${item.slug}`)
  }

  const seenPaths = new Set<string>([primaryPath])
  const libraryPaths = command.paths.slice(1).map((rawPath) => {
    const libraryPath = canonicalDirectory(rawPath)
    if (seenPaths.has(libraryPath)) {
      throw new Error('已添加同一文件夹 ' + libraryPath)
    }
    seenPaths.add(libraryPath)
    return libraryPath
  })

  const appRoot = path.join(expectedSlugDir, '.agentos')
  const appStat = readLstat(appRoot, `合集项目缺少 .agentos 应用目录：${item.slug}`)
  if (appStat.isSymbolicLink() || !appStat.isDirectory() || realpathSync.native(appRoot) !== appRoot) {
    throw new Error(`合集项目 .agentos 应用目录不可通过软链越界：${item.slug}`)
  }

  const expectedAppId = collectionAppId(item.slug)
  const source = snapshotApp(appRoot, expectedAppId)
  if (source.manifest.id !== expectedAppId) {
    throw new Error(`合集应用标识不符合预期：${source.manifest.id}`)
  }
  if (source.manifest.name !== item.name) {
    throw new Error(`合集应用名称不符合预期：${source.manifest.name}`)
  }
  const expectedPermissions = collectionPermissions(item.slug)
  if (
    source.manifest.permissions.length !== expectedPermissions.length ||
    !expectedPermissions.every((permission) => source.manifest.permissions.includes(permission))
  ) {
    throw new Error(`合集应用权限不符合预期：${source.manifest.permissions.join(', ')}`)
  }

  const folders = [primaryPath, ...libraryPaths].map((folder) => ({
    id: randomUUID(),
    path: folder,
    name: path.basename(folder) || folder,
  }))
  return { folders, home: { root: appRoot, appId: source.manifest.id, enabled: true } }
}

export function prepareProjectSpace(command: ConfigureProject, old?: WorkspaceProject): ProjectSpace {
  const space = prepareBinding(command, old)
  const show = command.showInNavigation ?? old?.space?.showInNavigation
  const chat = command.allowNewChat ?? old?.space?.allowNewChat
  if (show !== undefined) space.showInNavigation = show
  if (chat !== undefined) space.allowNewChat = chat
  if (space.home && command.home !== 'import' && command.home !== 'create' && old?.space?.navigation) space.navigation = old.space.navigation
  return space
}

function prepareBinding(command: ConfigureProject, old?: WorkspaceProject): ProjectSpace {
  if (command.collectionRoot !== undefined) return prepareCollectionSpace(command, old)
  if (command.projectId && old?.id !== command.projectId) throw new Error('项目不存在')
  const previous = old?.space
  if (command.folderIds !== undefined && (!command.projectId || !Array.isArray(command.folderIds) ||
    command.folderIds.length !== command.paths.length)) throw new Error('重新定位的文件夹列表无效')
  // A pre-space project has only one implicit root. Its own project ID can identify that
  // root during first-time relocation, but the persisted folder gets a fresh UUID.
  const originals = previous?.folders ?? (old ? [{ id: old.id, path: old.path }] : [])
  const used = new Set<string>()
  const paths = new Set<string>()
  const folders = command.paths.map((input, index) => {
    let folder: string
    try { folder = canonicalDirectory(input) } catch {
      if (!index || !previous?.folders.some(f => f.path === input)) throw new Error('文件夹不可用，请重新选择 ' + input)
      folder = input
    }
    if (paths.has(folder)) throw new Error('已添加同一文件夹 ' + folder)
    paths.add(folder)
    const existing = originals.find(f => f.path === folder)
    const requested = command.folderIds?.[index]
    const original = requested == null ? existing : originals.find(f => f.id === requested)
    if (requested != null && !original) throw new Error('重新定位的文件夹不属于当前项目')
    if (existing && original?.id !== existing.id) throw new Error('此路径已属于项目中的另一个文件夹')
    if (original) {
      if (used.has(original.id)) throw new Error('不能把同一个文件夹关联到两个位置')
      used.add(original.id)
    }
    return { id: previous && original ? original.id : randomUUID(), path: folder, name: path.basename(folder) || folder }
  })
  if (!folders.length) throw new Error('至少保留一个文件夹')
  if (command.home === 'detach') return { folders }
  const home = previous?.home
  if (command.home === 'default') return { folders, home: home && { ...home, enabled: false } }
  if (command.home === 'use') {
    if (!home) throw new Error('项目尚未绑定应用')
    return { folders, home: { ...home, enabled: true } }
  }
  let root = command.home === 'create' ? createTemplate(folders[0].path, command.name) : canonicalDirectory(command.source!)
  if (!existsSync(path.join(root,'agentos.json')) && existsSync(path.join(root,'.agentos','agentos.json'))) root = path.join(root,'.agentos')
  const source = snapshotApp(root)
  return { folders, home: { root, appId: source.manifest.id, enabled: true }, ...(source.manifest.navigation && { navigation: source.manifest.navigation }) }
}

// 只信任随包生成的栏目表。完整两文件内容（含清单、权限、空白）决定版本键，
// 用户改动即回到普通编译器。旧包或开发中暂缺产物时也走原流程。
export function bundledApps(runtime: string) {
  const apps = new Map<string, CompiledApp>()
  try {
    const entries = JSON.parse(readBytes(path.join(runtime, 'lib', 'columns.json'), 2 * MiB).toString('utf8'))
    for (const { slug } of COLLECTION_ITEMS) {
      const row = entries?.[slug]
      const files = nativeFiles(slug)
      if (typeof row?.script === 'string' && row.hash === digest([files, row.script]))
        apps.set(digest(files), { script: row.script })
    }
  } catch { /* 缺少或无法解析的产物不可用。 */ }
  return apps
}

export function compileApp(runtime: string, snapshot: SourceSnapshot): Promise<CompiledApp> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(runtime, 'compiler.cjs'), {
      workerData: { files: snapshot.files, declarations: projectAppTypes },
      resourceLimits: { maxOldGenerationSizeMb: 384 },
    })
    const timeout = setTimeout(() => { reject(new Error('应用编译超时')); void worker.terminate() }, 30_000)
    worker.once('error', reject)
    worker.once('message', (result: CompiledApp & { error?: string }) => {
      if (result.error) reject(new Error(result.error))
      else resolve(result)
    })
    worker.once('exit', () => { clearTimeout(timeout); reject(new Error('编译器已退出')) })
  })
}
