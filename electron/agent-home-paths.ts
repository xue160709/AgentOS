import { randomUUID } from 'node:crypto'
import { closeSync, openSync, fsyncSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import path from 'node:path'

export function resolveAgentHome(home = homedir(), configured = process.env.AGENTOS_HOME) {
  const target = configured?.trim() || path.join(home, '.agentos')
  if (!path.isAbsolute(target) || /[\0\r\n]/.test(target) || path.resolve(target) === path.parse(target).root ||
      path.resolve(target) === path.resolve(home)) throw Error('invalid-agentos-home')
  return path.resolve(target)
}

// Main 在加载任何存储前选定一次。测试与额外 Electron profile 不应打开日常使用的资料。
let selected: { root: string; legacy: string } | undefined
export function selectAgentHome(root: string, legacy: string) { selected = { root, legacy } }
export function agentHome() { return selected?.root ?? resolveAgentHome() }
export function protectedHomes() { return selected ? [selected.root, selected.legacy] : [agentHome()] }

// macOS 的临时目录常以 /var 保存，但 Electron 再打开时会给出 /private/var。
function comparable(file:string) {
  const absolute = path.resolve(file)
  return process.platform==='darwin' ? absolute.replace(/^\/(var|tmp|etc)(?=\/|$)/,'/private/$1') : absolute
}
export function relativeWithin(base:string, file:string) {
  const key = (p:string) => process.platform==='linux' ? p : p.normalize().toLowerCase()
  const from = comparable(base), to = comparable(file)
  const rel = path.relative(key(from),key(to))
  if (!rel) return ''
  if (rel==='..' || rel.startsWith('..'+path.sep) || path.isAbsolute(rel)) return
  // 保留原始大小写和 Unicode 排列。
  return to.split(path.sep).slice(-rel.split(path.sep).length).join(path.sep)
}
export function insidePath(base:string,file:string) { return relativeWithin(base,file)!==undefined }

export function startupHome(home:string, profile:string, appData:string, configured:string) {
  const root = resolveAgentHome(home,configured)
  const standard = root === resolveAgentHome(home,'')
  // 只重定向 userData 的临时/并行实例也要隔离。完整重定向的测试容器有自己的 home。
  if (!configured.trim() && relativeWithin(appData,path.dirname(profile))!=='' &&
      relativeWithin(path.dirname(profile),path.dirname(home))!=='') {
    return {root:path.resolve(profile)+'.agentos', importLegacy:true, isolateCache:false}
  }
  return {root, importLegacy:standard, isolateCache:!standard}
}

export function privateDirectory(dir: string) {
  if (!lstatSync(dir, {throwIfNoEntry:false})) mkdirSync(dir, {mode:0o700})
  if (!lstatSync(dir).isDirectory()) throw Error('unsafe-home-directory')
  return dir
}

export function verifySeparateRoot(root: string, legacy: string) {
  if (!path.isAbsolute(root) || path.resolve(root) === path.parse(root).root) throw Error('invalid-agentos-home')
  if (insidePath(root,legacy) || insidePath(legacy,root)) throw Error('overlapping-home')
  mkdirSync(root, {recursive:true, mode:0o700})
  privateDirectory(root)
  const a = realpathSync(root), b = lstatSync(legacy, {throwIfNoEntry:false}) ? realpathSync(legacy) : path.resolve(legacy)
  if (insidePath(a,b) || insidePath(b,a)) throw Error('overlapping-home')
}

export function writePrivateFile(file:string, text:string) {
  const tmp = path.join(path.dirname(file),'.write-'+randomUUID())
  const fd = openSync(tmp,'wx',0o600)
  try {
    try { writeFileSync(fd,text); fsyncSync(fd) } finally { closeSync(fd) }
    renameSync(tmp,file)
  } catch (err) { rmSync(tmp,{force:true}); throw err }
}
