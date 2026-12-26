import { readerDatabases } from '../reader-service/extra-sources.mjs'
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, realpathSync, rm, writeFileSync,
  type BigIntStats,
} from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

// Only the databases understood by the bundled reader. In particular, the
// renderer never supplies a file name to this code.
const agentPaths = ['worldOS/library/library.sqlite', 'learningOS/personal/weread/阅读站.sqlite']
const busy = '资料正在更新，请稍后重新读取。'
const unsafe = '无法安全读取当前数据库。'
export class SnapshotChanged extends Error {
  constructor() { super(busy) }
}
type Image = { path: string; key: string; stamp: number[] }
type Pair = { relative: string; db: Image; wal: Image }
type Plan = { key: string; pairs: Pair[]; agent: boolean; requested?: readonly number[] }
export type Snapshot = { key: string; directory?: string; dispose: () => void }
const fingerprint = (s: BigIntStats) => [s.dev, s.ino, s.size, s.ctimeNs, s.mtimeNs, s.nlink].join(':')

function inspect(file: string): Image | undefined {
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return
  if (!stat.isFile() || stat.nlink !== 1 || realpathSync.native(file).normalize() !== file.normalize()) throw new Error(unsafe)
  const precise = lstatSync(file, { bigint: true })
  if (!precise.isFile() || precise.nlink !== 1n || Number(precise.size) !== stat.size) throw new SnapshotChanged()
  // The worker compares the plain Stats tuple; the host additionally checks
  // the exact inode and nanoseconds, which JS numbers cannot always represent.
  return { path: file, key: fingerprint(precise), stamp: [stat.dev, stat.ino, stat.size, stat.ctimeMs, stat.mtimeMs] }
}

export function walPlan(root: string, agent = false, requested?: readonly number[]): Plan {
  const names = readerDatabases.flatMap((name, index) => {
    if (requested && !requested.includes(index)) return []
    if (basename(root) === 'daily-reports') return []
    if (basename(root) === 'runs') return name === 'runs/schedule/run-stats.sqlite' ? ['schedule/run-stats.sqlite'] : []
    if (agent && !agentPaths.includes(name)) return []
    // The legacy default plan excludes the large annotation DB. The worker
    // requests its numeric ID only if a handler actually opens it.
    if (!agent && !requested && name === 'worldOS/library/library.sqlite') return []
    return [name]
  })
  const pairs: Pair[] = []
  try {
    for (const relative of names) {
      let dir = root
      const parts = relative.split('/')
      const file = parts.pop()!
      if (parts.some(part => {
        dir = join(dir, part)
        return !lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()
      })) continue
      const path = join(dir, file)
      const wal = inspect(path + '-wal')
      if (!wal || !wal.stamp[2]) continue
      const db = inspect(path)
      if (!db) throw new SnapshotChanged()
      pairs.push({ relative, db, wal })
    }
  } catch (error) {
    if (error instanceof SnapshotChanged || (error as NodeJS.ErrnoException).code === 'ENOENT') throw new SnapshotChanged()
    throw new Error(unsafe)
  }
  const key = JSON.stringify(pairs.map(({ relative, db, wal }) => [relative, db.key, wal.key, db.stamp, wal.stamp]))
  return { key, pairs, agent, requested }
}

async function clone(image: Image, dest: string, check: () => void) {
  check()
  const fd = openSync(image.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const validate = () => {
      check()
      if (fingerprint(fstatSync(fd, { bigint: true })) !== image.key || inspect(image.path)?.key !== image.key) {
        throw new SnapshotChanged()
      }
    }
    validate()
    // FICLONE (without FORCE) requests copy-on-write and falls back to a
    // regular copy when the OS/filesystem cannot share extents.
    await copyFile(image.path, dest, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL)
    validate()
    if (inspect(dest)?.stamp[2] !== image.stamp[2]) throw new SnapshotChanged()
  } finally { closeSync(fd) }
}

export async function captureWal(root: string, plan: Plan, appDirectory: () => string, check: () => void): Promise<Snapshot> {
  if (!plan.pairs.length) return { key: plan.key, dispose() {} }
  check()
  const parent = appDirectory()
  const directory = mkdtempSync(join(parent, 'reader-wal-'))
  const dispose = () => rm(directory, { recursive: true, force: true, maxRetries: 3 }, () => {})
  const sources: Record<string, number[][]> = {}
  try {
    for (const { relative, db, wal } of plan.pairs) {
      check()
      if (appDirectory() !== parent || realpathSync.native(directory) !== directory) throw new Error(unsafe)
      const dest = join(directory, relative)
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 })
      await clone(db, dest, check)
      await clone(wal, dest + '-wal', check)
      sources[relative] = [db.stamp, wal.stamp]
    }
    check()
    if (walPlan(root, plan.agent, plan.requested).key !== plan.key) throw new SnapshotChanged()
    writeFileSync(join(directory, 'source.json'), JSON.stringify(sources), { flag: 'wx', mode: 0o600 })
    return { key: plan.key, directory, dispose }
  } catch (error) {
    dispose()
    check()
    if (error instanceof SnapshotChanged || (error as NodeJS.ErrnoException).code === 'ENOENT') throw new SnapshotChanged()
    throw new Error('无法创建本地只读副本，请检查应用存储空间。')
  }
}
