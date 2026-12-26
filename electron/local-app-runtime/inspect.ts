import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, readFile, realpath, stat } from 'node:fs/promises'
import * as path from 'node:path'
import type {
  LocalAppDefinition,
  RuntimeServeOverride,
  RuntimeServeScript,
  RuntimeStaticDeclaration,
} from '../../src/components/types'
import { isRecord } from './defaults'
import {
  applyServeOverride,
  detectRuntimeServePlan,
  parseAgentOSStaticDeclaration,
  type RuntimeServePlan,
} from './static'

export type LocalAppInspectFailureCode =
  | 'invalid-root'
  | 'path-missing'
  | 'package-json-missing'
  | 'standalone-html'
  | 'package-json-invalid'
  | 'dev-script-missing'
  | 'static-declaration-invalid'

/** Everything one read of a Runtime directory establishes. */
export type RuntimeDirectoryFacts = {
  ok: true
  rootPath: string
  canonicalRoot: string
  name: string
  hasLockfile: boolean
  lockfilePath?: string
  lockDigest?: string
  nodeModulesPresent: boolean
  declaresDependencies?: boolean
  /** The only reliable signal that a temporary edit-time dev Runtime is supported. */
  hasDevScript: boolean
  hasBuildScript: boolean
  hasStartScript: boolean
  mode: 'development' | 'static'
  agentos?: RuntimeStaticDeclaration
  /** How this directory can be viewed today (`C-RSM-402`). */
  servePlan: RuntimeServePlan
}

export type LocalAppInspectResult =
  | RuntimeDirectoryFacts
  | {
      ok: false
      rootPath: string
      code: LocalAppInspectFailureCode
      message: string
    }

export async function canonicalizeLocalAppRoot(rootPath: string): Promise<string> {
  const trimmed = rootPath.trim()
  if (!trimmed) throw new Error('invalid-root')
  return realpath(trimmed)
}

export async function inspectLocalAppDirectory(
  rootPath: string,
  serveOverride?: RuntimeServeOverride,
): Promise<LocalAppInspectResult> {
  const requested = rootPath.trim()
  if (!requested) return { ok: false, rootPath, code: 'invalid-root', message: 'Runtime 目录为空' }
  try {
    const canonicalRoot = await canonicalizeLocalAppRoot(requested)
    const rootStat = await stat(canonicalRoot)
    if (!rootStat.isDirectory()) return { ok: false, rootPath, code: 'invalid-root', message: '目标不是文件夹' }
    const packagePath = path.join(canonicalRoot, 'package.json')
    let packageJson: unknown
    try {
      packageJson = JSON.parse(await readFile(packagePath, 'utf8')) as unknown
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'package-json-missing' : 'package-json-invalid'
      // 仅检查所选目录下的普通文件，不读网页、不跟随链接，也不据此授予运行权限。
      if (code === 'package-json-missing' && (await lstat(path.join(canonicalRoot, 'index.html')).catch(() => null))?.isFile()) {
        return { ok: false, rootPath, code: 'standalone-html', message: 'index.html found without package.json' }
      }
      return { ok: false, rootPath, code, message: code === 'package-json-missing' ? '缺少 package.json' : 'package.json 无法解析' }
    }
    const staticDeclaration = parseAgentOSStaticDeclaration(packageJson)
    if (!staticDeclaration.ok) return { ok: false, rootPath, code: staticDeclaration.code, message: staticDeclaration.message }
    const scripts = isRecord(packageJson) && isRecord(packageJson.scripts) ? packageJson.scripts : undefined
    const hasDevScript = Boolean(scripts && typeof scripts.dev === 'string' && scripts.dev.trim())
    const hasBuildScript = Boolean(scripts && typeof scripts.build === 'string' && scripts.build.trim())
    const hasStartScript = Boolean(scripts && typeof scripts.start === 'string' && scripts.start.trim())
    // `C-RSM-401`: how a Runtime is viewed comes from directory facts, not from
    // the project declaring itself. A missing dev script is only fatal when the
    // directory offers no other way to be served.
    const servePlan = applyServeOverride(
      await detectRuntimeServePlan({
        canonicalRoot,
        declaration: staticDeclaration.declaration,
        hasBuildScript,
        hasStartScript,
        hasDevScript,
      }),
      serveOverride,
      { hasBuildScript, hasStartScript, hasDevScript },
    )
    if (servePlan.kind === 'unsupported') {
      return { ok: false, rootPath, code: 'dev-script-missing', message: 'package.json 缺少可用的 dev、start 或 build 脚本' }
    }
    const lockfilePath = path.join(canonicalRoot, 'package-lock.json')
    const hasLockfile = existsSync(lockfilePath)
    const lockDigest = hasLockfile ? await digestFile(lockfilePath) : undefined
    return {
      ok: true,
      rootPath: requested,
      canonicalRoot,
      name: isRecord(packageJson) && typeof packageJson.name === 'string' && packageJson.name.trim()
        ? packageJson.name.trim()
        : path.basename(canonicalRoot),
      hasLockfile,
      lockfilePath: hasLockfile ? lockfilePath : undefined,
      lockDigest,
      nodeModulesPresent: existsSync(path.join(canonicalRoot, 'node_modules')),
      declaresDependencies: isRecord(packageJson) && ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].some(
        key => isRecord(packageJson[key]) && Object.keys(packageJson[key]).length > 0,
      ),
      hasDevScript,
      hasBuildScript,
      hasStartScript,
      // `mode` and `agentos` stay the shape every existing caller reads; they
      // are now derived from the serve plan instead of from the declaration
      // alone, so a detected artifact serves exactly like a declared one.
      mode: servePlan.kind === 'development' || servePlan.kind === 'production' ? 'development' : 'static',
      agentos: servePlan.kind === 'artifact' || servePlan.kind === 'buildable' ? servePlan.declaration : undefined,
      servePlan,
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'path-missing' : 'invalid-root'
    return { ok: false, rootPath, code, message: code === 'path-missing' ? 'Runtime 目录不存在' : 'Runtime 目录不可用' }
  }
}

export type RuntimeServeDecision = {
  mode: 'development' | 'static'
  serveScript?: RuntimeServeScript
  agentos?: RuntimeStaticDeclaration
}

/**
 * The single owner of "how should this directory be served today".
 *
 * Manager start, Supervisor mode detection and the build IPC all used to
 * re-derive this from a serve plan; the mapping now lives here so the same
 * facts can never produce two different answers on either side of the seam.
 * A forced script (an AI editing session, or a persisted user choice) wins;
 * otherwise the plan decides between the production server, the dev server and
 * a static artifact.
 */
export function runtimeServeDecision(facts: RuntimeDirectoryFacts, forcedScript?: RuntimeServeScript): RuntimeServeDecision {
  const serveScript = forcedScript
    ?? (facts.servePlan.kind === 'production' ? 'start'
      : facts.servePlan.kind === 'development' ? (!facts.hasDevScript && facts.hasStartScript ? 'start' : 'dev')
        : undefined)
  if (serveScript) return { mode: 'development', serveScript }
  return { mode: facts.mode, agentos: facts.agentos }
}

/** The definition to actually run, with the decision already applied. */
export function servedRuntimeDefinition(definition: LocalAppDefinition, facts: RuntimeDirectoryFacts): LocalAppDefinition {
  const decision = runtimeServeDecision(facts, definition.serveScript)
  const rebased = { ...definition, canonicalRoot: facts.canonicalRoot }
  return decision.serveScript
    ? { ...rebased, mode: 'development' as const, agentos: undefined, serveScript: decision.serveScript }
    : { ...rebased, mode: decision.mode, agentos: decision.agentos }
}

/**
 * One operation's view of the directories it touches.
 *
 * A single start used to read the same directory up to four times — realpath,
 * package.json, a full sha256 of package-lock.json and the serve-plan probes
 * on every pass. The pass is created per operation (never cached across
 * operations, so a start still sees the directory as it is now) and collapses
 * the repeats behind one interface.
 */
export class RuntimeInspectionPass {
  private readonly reads = new Map<string, Promise<LocalAppInspectResult>>()

  constructor(private readonly read: typeof inspectLocalAppDirectory = inspectLocalAppDirectory) {}

  inspect(rootPath: string, serveOverride?: RuntimeServeOverride): Promise<LocalAppInspectResult> {
    const key = `${rootPath} ${serveOverride ?? ''}`
    const existing = this.reads.get(key)
    if (existing) return existing
    const pending = this.read(rootPath, serveOverride)
    this.reads.set(key, pending)
    return pending
  }

  /** Read this definition's directory under the definition's own override. */
  inspectDefinition(definition: LocalAppDefinition): Promise<LocalAppInspectResult> {
    return this.inspect(definition.rootPath, definition.serveOverride)
  }
}

async function digestFile(filePath: string): Promise<string> {
  return createHash('sha256').update(await readFile(filePath)).digest('hex')
}
