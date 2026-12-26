import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { AppManifest } from '../../src/project-app/contract'
import { resolveCliExecutablePath } from '../agent-backends/cli-env'
import { buildAllowedRuntimeEnv, redactRuntimeLine } from '../local-app-runtime/child-process'
import { LOCAL_APP_RUNTIME_DEFAULTS } from '../local-app-runtime/defaults'
import { checkFile, installDependencies, npmCli, validateLock } from './npm-install'

export type V2BuildOptions = {
  /** Fresh, disposable, authorized copy. Never pass a mutable project directory here. */
  directory: string
  cache: string
  runtime: string
  manifest: AppManifest
  signal: AbortSignal
  check: () => void
  offline?: boolean
}

type Prepared = { webRoot?: string; serverDir?: string }

function checkCurrent(options: V2BuildOptions) {
  options.signal.throwIfAborted()
  options.check()
}

function checkDirectory(directory: string) {
  if (!lstatSync(directory).isDirectory() || realpathSync.native(directory) !== directory) throw Error('构建目录无效或包含文件链接。')
}

// Validate the actual copy before using it, so an incomplete or modified cache
// never becomes the next application version. No directory links are followed.
async function treeDigest(root: string, options: V2BuildOptions) {
  const hash = createHash('sha256')
  async function visit(folder: string) {
    options.signal.throwIfAborted()
    const items = await readdir(folder, {withFileTypes:true})
    for (const item of items.sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const file = join(folder, item.name)
      hash.update(JSON.stringify(file.slice(root.length)))
      if (item.isDirectory()) await visit(file)
      else if (item.isFile()) hash.update(createHash('sha256').update(await readFile(file)).digest())
      else throw Error('未获准的依赖文件链接。')
    }
  }
  checkDirectory(root)
  await visit(root)
  return hash.digest('hex')
}

function environment(executable: string) {
  const current = realpathSync.native(executable)
  const stat = statSync(current)
  return [current, stat.size, stat.mtimeMs]
}

async function dependencies(options: V2BuildOptions, directory: string) {
  const { cache, signal, check, offline } = options
  checkCurrent(options)
  const node = resolveCliExecutablePath('node').path
  if (!node) throw Error('未找到系统 Node.js，请先安装 Node.js。')
  const cli = npmCli()
  const installScripts = options.manifest.installScripts === true
  const packages = join(directory, 'node_modules')
  const key = createHash('sha256')
    .update(JSON.stringify([process.platform, process.arch, environment(node), environment(cli), installScripts]))
    .update(readFileSync(join(directory,'package.json'))).update(readFileSync(join(directory,'package-lock.json'))).digest('hex')
  const installed = join(cache,key)
  const modules = join(installed,'node_modules')
  const receipt = join(installed,'complete')
  await mkdir(cache, {recursive:true,mode:0o700})
  checkDirectory(cache)
  // npm lifecycle scripts can depend on the current source tree. Only ordinary,
  // script-free installs share an immutable copy scoped to this application.
  if (!installScripts && existsSync(installed)) {
    try {
      checkDirectory(installed)
      checkDirectory(modules)
      checkFile(receipt)
      await cp(modules, packages, {recursive:true,force:false,errorOnExist:true,verbatimSymlinks:true})
      if ((await treeDigest(packages,options)) === (await readFile(receipt,'utf8'))) return
    } catch {
      signal.throwIfAborted()
    }
    await rm(packages, {recursive:true,force:true})
    await rm(installed, {recursive:true,force:true})
  }
  await installDependencies({directory, node, cli, cache:join(cache,'npm-cache'), offline, installScripts, signal, check})
  if (installScripts || !existsSync(packages)) return
  const staging = await mkdtemp(join(cache, '.install-'))
  try {
    const staged = join(staging,'node_modules')
    await cp(packages, staged, {recursive:true, force:false, errorOnExist:true, verbatimSymlinks:true})
    const digest = await treeDigest(staged,options)
    await writeFile(join(staging,'complete'), digest, {flag:'wx',mode:0o600})
    checkCurrent(options)
    // Concurrent open/publish may complete the same key. Neither replaces
    // an already published dependency tree.
    try { await rename(staging,installed) }
    catch (error) { if (!existsSync(receipt)) throw error }
  } finally {
    await rm(staging, {recursive:true,force:true})
  }
}

async function compile(options: V2BuildOptions, source: string, out: string, client: boolean) {
  const lib = join(options.runtime, 'lib')
  const binary = join(lib, process.platform === 'win32' ? 'esbuild.exe' : 'esbuild')
  checkFile(binary)
  checkCurrent(options)
  checkDirectory(source)
  await new Promise<void>((resolve, reject) => {
    const worker = new Worker(join(lib, 'bundle-v2.cjs'), {
      workerData:{source, out, client}, execArgv:[],
      resourceLimits:{maxOldGenerationSizeMb:384},
      env:{...buildAllowedRuntimeEnv(), ESBUILD_BINARY_PATH:binary},
    })
    let settled = false
    const finish = (message?: string) => {
      if (settled) return
      settled = true
      options.signal.removeEventListener('abort', cancel)
      clearTimeout(timer)
      if (message) {
        void worker.terminate()
        reject(Error(message))
      } else resolve()
    }
    const timer = setTimeout(() => finish('构建超时。'), LOCAL_APP_RUNTIME_DEFAULTS.buildTimeoutMs)
    const cancel = () => finish('构建已取消。')
    options.signal.addEventListener('abort', cancel, {once:true})
    worker.once('message', result => finish(result?.ok === true ? undefined : redactRuntimeLine(result?.message || '构建失败。').slice(0, 400)))
    worker.once('error', () => finish('应用构建器不可用，请检查安装。'))
    worker.once('exit', () => finish('应用构建器已退出。'))
  })
  checkCurrent(options)
}

/** Called only after the application and its extra permissions are approved.
 * Installs and emits files only in the host's disposable build and app cache. */
export async function buildV2(options: V2BuildOptions): Promise<Prepared> {
  checkCurrent(options)
  const { directory, manifest } = options
  if (manifest.api !== 2 || (manifest.mode !== 'web' && manifest.mode !== 'native')) throw Error('应用构建模式无效。')
  checkDirectory(directory)
  const prepared: Prepared = {}
  const parts = [
    ...(manifest.mode === 'web' ? ['client'] : []),
    ...(manifest.permissions.includes('node') ? ['server'] : []),
  ].map(name => {
    const source = join(directory, name)
    checkDirectory(source)
    if (existsSync(join(source,'node_modules'))) throw Error('需要全新的构建目录。')
    const client = name === 'client'
    if (client) {
      const entries = ['main.ts','main.tsx'].filter(file => existsSync(join(source,file)))
      if (entries.length !== 1) throw Error('请指定唯一的 client/main.ts 或 client/main.tsx。')
      checkFile(join(source,entries[0]))
    } else {
      checkFile(join(source,'index.ts'))
      if (['app-handler.cjs','app-handler.mjs'].some(file => existsSync(join(source,file)))) throw Error('请勿使用保留的后端构建文件名。')
    }
    return { source, client, install: validateLock(source) }
  })
  for (const {source,client,install} of parts) {
    let stage = '依赖安装'
    try {
      if (install) await dependencies(options,source)
      stage = '构建'
      const out = client ? await mkdtemp(join(directory, 'web-')) : source
      await compile(options,source,out,client)
      if (client) prepared.webRoot = out
      else prepared.serverDir = out
    } catch (error) {
      const reason = error instanceof Error ? redactRuntimeLine(error.message).slice(0, 500) : '请检查应用配置。'
      throw Error((client ? 'Web 前端' : 'Node.js 后端') + stage + '失败 · ' + reason)
    }
  }
  return prepared
}
