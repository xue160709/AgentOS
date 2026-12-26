import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { WorkspaceProject } from '../../src/components/types'
import type { CompiledApp, SourceSnapshot } from './source'
import { validPageFolderGrants, type PageFolderGrants } from './folder-identity'
import { canonicalDirectory, digest, snapshotApp } from './source'

export type AppState = { linkedRoot?: string; origins?: Record<string, string>; active?: string; previous?: string; staged?: string; paused?: boolean; grants?: string[]; pageFolderGrants?: PageFolderGrants }
export function appBinding(project: WorkspaceProject) {
  const home = project.space?.home
  if (!home?.enabled || !project.space?.folders.length || project.path !== project.space.folders[0].path) throw new Error('项目应用未启用')
  return { projectId: project.id, ...home, folders: project.space.folders }
}

/** Sources belong to the user. Only host-owned copies and state live here. */
export class AppReleases {
  readonly root: string
  readonly data: string
  constructor(base: string, project: WorkspaceProject) {
    const { appId, projectId } = appBinding(project)
    mkdirSync(base, { recursive: true, mode: 0o700 })
    this.root = path.join(canonicalDirectory(base), digest([projectId, appId]))
    this.data = path.join(this.root, 'data')
    mkdirSync(this.data, { recursive: true, mode: 0o700 })
  }
  read(): AppState {
    const file = path.join(this.root, 'state.json')
    if (!existsSync(file)) return {}
    const state: AppState = JSON.parse(readFileSync(file, 'utf8'))
    if (!state || typeof state !== 'object' || Array.isArray(state) ||
        (state.grants && !Array.isArray(state.grants)) ||
        (state.pageFolderGrants !== undefined && !validPageFolderGrants(state.pageFolderGrants)) ||
        [state.active, state.previous, state.staged, ...(state.grants ?? [])].some(rev => rev !== undefined &&
          (typeof rev !== 'string' || !/^[a-f0-9]{64}$/.test(rev)))) throw new Error('本地版本记录损坏，请检查项目应用数据')
    return state
  }
  write(state: AppState) {
    const tmp = path.join(this.root, randomUUID() + '.tmp')
    writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flag: 'wx' })
    renameSync(tmp, path.join(this.root, 'state.json'))
  }
  private location(revision: string) {
    if (!/^[a-f0-9]{64}$/.test(revision)) throw new Error('版本标识无效')
    return path.join(this.root, 'releases', revision)
  }
  cache(snapshot: SourceSnapshot) {
    const target = this.location(snapshot.revision)
    if (!existsSync(target)) {
      const temp = path.join(this.root, 'releases', 'building-' + randomUUID())
      mkdirSync(temp, { recursive: true, mode: 0o700 })
      for (const [file, text] of Object.entries(snapshot.files)) {
        const dest = path.join(temp, file)
        mkdirSync(path.dirname(dest), { recursive: true })
        writeFileSync(dest, text, { flag: 'wx' })
      }
      renameSync(temp, target)
    }
    this.get(snapshot.revision, snapshot.manifest.id)
  }
  get(revision: string, appId: string) {
    const release = snapshotApp(this.location(revision), appId)
    if (release.revision !== revision) throw new Error('已安装版本完整性检查失败，请重新导入')
    return release
  }
  // Node code and dependencies run in a disposable copy. They never mutate the source used for trust decisions.
  server(snapshot: SourceSnapshot, compiled: CompiledApp) {
    if (!compiled.server) throw new Error('后端构建缺失')
    const dir = path.join(this.root, 'process', randomUUID())
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    for (const file of ['package.json','package-lock.json']) {
      if (snapshot.files['server/' + file]) writeFileSync(path.join(dir, file), snapshot.files['server/' + file], { flag: 'wx' })
    }
    writeFileSync(path.join(dir, 'index.cjs'), compiled.server, { flag: 'wx' })
    return dir
  }
  backup(revision: string) {
    const dir = path.join(this.root, 'backups', Date.now() + '-' + revision.slice(0, 12))
    mkdirSync(path.dirname(dir), { recursive: true, mode: 0o700 })
    cpSync(this.data, dir, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true })
    return dir
  }
}
