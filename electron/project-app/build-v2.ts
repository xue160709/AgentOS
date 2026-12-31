import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { AppBuildStage, AppManifest } from '../../src/project-app/contract'
import { resolveCliExecutablePath } from '../agent-backends/cli-env'
import { buildAllowedRuntimeEnv, redactRuntimeLine } from '../local-app-runtime/child-process'
import { LOCAL_APP_RUNTIME_DEFAULTS } from '../local-app-runtime/defaults'
import { checkDirectory, copyTree, webBuildCache } from './build-cache'
import { checkFile, installDependencies, npmCli, validateLock } from './npm-install'

export type V2BuildOptions = {
  /** Fresh, disposable, authorized copy. Never pass a mutable project directory here. */
  directory: string
  cache: string
  runtime: string
  manifest: AppManifest
  signal: AbortSignal
  check: () => void
  /** Granted version and physical folder identities supplied by AppVersion. */
  webIdentity?: string
  progress?: (stage: AppBuildStage) => void
  offline?: boolean
}

type Prepared = { webRoot?: string; serverDir?: string }

function checkCurrent(options: V2BuildOptions) {
  options.signal.throwIfAborted()
  options.check()
}

function environment(executable: string) {
  const current = realpathSync.native(executable)
  const stat = statSync(current)
  return [current, stat.size, stat.mtimeMs]
}

function dependencyPlan(options: V2BuildOptions, directory: string) {
  checkCurrent(options)
  const node = resolveCliExecutablePath('node').path
  if (!node) throw Error('未找到系统 Node.js，请先安装 Node.js。')
  const cli = npmCli()
  const installScripts = options.manifest.installScripts === true
  const key = createHash('sha256')
    .update(JSON.stringify([process.platform, process.arch, environment(node), environment(cli), installScripts]))
    .update(readFileSync(join(directory,'package.json'))).update(readFileSync(join(directory,'package-lock.json'))).digest('hex')
  return { key, node, cli, installScripts }
}

async function dependencies(options: V2BuildOptions, directory: string, plan: ReturnType<typeof dependencyPlan>) {
  const { cache, signal, check, offline, progress } = options
  const { key, node, cli, installScripts } = plan
  const packages = join(directory, 'node_modules')
  const installed = join(cache,key)
  const modules = join(installed,'node_modules')
  const receipt = join(installed,'complete')
  await mkdir(cache, {recursive:true,mode:0o700})
  checkDirectory(cache)
  // npm lifecycle scripts can depend on the current source tree. Only ordinary,
  // script-free installs share an immutable copy scoped to this application.
  if (!installScripts && existsSync(installed)) {
    try {
      progress?.('dependencies')
      checkDirectory(installed)
      checkDirectory(modules)
      checkFile(receipt)
      if (await copyTree(modules, packages, signal) === await readFile(receipt, 'utf8')) return
    } catch {
      signal.throwIfAborted()
    }
    await rm(packages, {recursive:true,force:true})
    await rm(installed, {recursive:true,force:true})
  }
  progress?.('install')
  await installDependencies({directory, node, cli, cache:join(cache,'npm-cache'), offline, installScripts, signal, check})
  if (installScripts || !existsSync(packages)) return
  const staging = await mkdtemp(join(cache, '.install-'))
  try {
    const staged = join(staging,'node_modules')
    const digest = await copyTree(packages, staged, signal)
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
      const plan = install ? dependencyPlan(options, source) : undefined
      let cache: Awaited<ReturnType<typeof webBuildCache>> | undefined
      // 安装脚本可生成与机器和当次环境相关的文件，不能跳过。服务端也始终独立准备。
      if (client && options.webIdentity && !manifest.installScripts) {
        options.progress?.('restore')
        cache = await webBuildCache(options.cache, options.webIdentity, options.runtime,
          plan?.key ?? 'no-dependencies', options.signal).catch(() => undefined)
        const restored = await cache?.restore(directory).catch(() => undefined)
        checkCurrent(options)
        if (restored) {
          prepared.webRoot = restored
          continue
        }
      }
      if (plan) await dependencies(options, source, plan)
      stage = '构建'
      options.progress?.(client ? 'client' : 'server')
      const out = client ? await mkdtemp(join(directory, 'web-')) : source
      await compile(options,source,out,client)
      if (client) {
        // 缓存不可写不影响已完成的构建，取消或撤销授权仍然生效。
        await cache?.save(out, options.check).catch(() => undefined)
        checkCurrent(options)
        prepared.webRoot = out
      } else prepared.serverDir = out
    } catch (error) {
      if (options.signal.aborted) throw Error('构建已取消。')
      const reason = error instanceof Error ? redactRuntimeLine(error.message).slice(0, 500) : '请检查应用配置。'
      throw Error((client ? 'Web 前端' : 'Node.js 后端') + stage + '失败 · ' + reason)
    }
  }
  return prepared
}
