import { lstatSync, readdirSync, readFileSync, renameSync, writeFileSync, realpathSync } from 'node:fs'
import { readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { WorkspaceProject } from '../../src/components/types'
import type { ProjectAppChoice, ProjectPage } from '../../src/project-app/pages'
import { canonicalDirectory, digest } from './source'
import { checkManifest } from './source-manifest'

type Link = { owner: string; root: string; id: string }
type State = { links: Link[]; disabled: string[] }

function inspect(owner: string, root: string, external: boolean): ProjectPage {
  if (canonicalDirectory(root) !== root) throw Error('页面目录不能包含链接')
  const file = join(root, 'agentos.json')
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128 * 1024 || realpathSync.native(file) !== file)
    throw Error('页面清单无效')
  const { id, name, navigation, version, replaces } = checkManifest(readFileSync(file, 'utf8'))
  return {
    owner,
    root,
    external,
    id,
    name,
    version,
    navigation,
    replaces,
    disabled: false,
    key: 'page:' + digest([owner, id]),
  }
}

// A draft has no project ID yet. Inspect the same manifests without registering or starting pages.
export async function discoverProjectApps(folder: string): Promise<ProjectAppChoice[]> {
  const root = canonicalDirectory(folder)
  const apps: ProjectAppChoice[] = []
  const accept = (path: string) => {
    try {
      const { name } = inspect('', path, false)
      apps.push({ name, root: path })
    } catch { /* Invalid or missing manifests do not hide other apps. */ }
  }
  accept(root)
  const config = join(root, '.agentos')
  accept(config)
  const pages = join(config, 'pages')
  try {
    if (await realpath(pages) !== pages) return apps
    for (const entry of await readdir(pages, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) accept(join(pages, entry.name))
    }
  } catch (error) {
    if (!apps.length && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  return apps
}

/** Only manifests are read during discovery. Never run user code or install dependencies here. */
export class PageRegistry {
  private entries = new Map<string, ProjectPage>()
  private state: State
  constructor(
    private file: string,
    private projects: () => readonly WorkspaceProject[],
  ) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'))
      if (!Array.isArray(saved.links) || !Array.isArray(saved.disabled)) throw Error()
      this.state = saved
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw Error('页面注册记录损坏，未覆盖原文件')
      this.state = { links: [], disabled: [] }
    }
  }
  private save(state: State) {
    const tmp = this.file + '.' + randomUUID()
    writeFileSync(tmp, JSON.stringify(state), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, this.file)
    this.state = state
  }
  list() {
    const entries = new Map<string, ProjectPage>()
    const accept = (owner: string, root: string, link?: Link) => {
      try {
        const page = inspect(owner, root, !!link)
        if ((link && page.id !== link.id) || entries.has(page.key)) return
        page.disabled = this.state.disabled.includes(page.key)
        entries.set(page.key, page)
      } catch {
        /* A corrupt or offline page must not hide healthy siblings. */
      }
    }
    for (const project of this.projects()) {
      for (const link of this.state.links) if (link.owner === project.id) accept(project.id, link.root, link)
      const dir = join(project.path, '.agentos', 'pages')
      try {
        if (canonicalDirectory(dir) !== dir) continue
        for (const item of readdirSync(dir, { withFileTypes: true })) {
          if (item.isDirectory() && !item.name.startsWith('.')) accept(project.id, join(dir, item.name))
        }
      } catch {
        /* no pages */
      }
    }
    // Routing metadata only. Never inherit an old version grant or add another folder.
    for (const page of entries.values()) {
      const owner = this.projects().find((p) => p.id === page.owner)
      const paths = new Set(owner?.space?.folders.map((f) => f.path) ?? [owner?.path])
      page.previous = this.projects().flatMap((old) => {
        const home = old.space?.home
        if (
          !home?.enabled ||
          !page.replaces ||
          !Object.hasOwn(page.replaces, home.appId) ||
          !old.space?.folders.some((f) => paths.has(f.path))
        )
          return []
        return [{ projectId: old.id, appId: home.appId, item: page.replaces[home.appId] }]
      })
    }
    this.entries = entries
    return [...entries.values()]
  }
  add(owner: string, path: string) {
    if (!this.projects().some((p) => p.id === owner)) throw Error('项目已移除')
    const page = inspect(owner, canonicalDirectory(path), true)
    const existing = this.list().find((p) => p.key === page.key)
    if (existing && existing.root !== page.root) throw Error('已有同标识页面，请先解除原目录绑定')
    if (!existing)
      this.save({
        ...this.state,
        links: [
          ...this.state.links.filter((l) => l.owner !== owner || l.id !== page.id),
          { owner, root: page.root, id: page.id },
        ],
      })
    return this.list()
  }
  set(key: string, action: 'pages.enable' | 'pages.disable' | 'pages.remove') {
    const page = this.entries.get(key)
    if (!page || (action === 'pages.remove' && !page.external)) throw Error('页面不存在或属于项目目录')
    const disabled = this.state.disabled.filter((k) => k !== key)
    if (action === 'pages.disable') disabled.push(key)
    this.save({
      disabled,
      links: this.state.links.filter(
        (l) => action !== 'pages.remove' || l.owner !== page.owner || l.id !== page.id,
      ),
    })
    return this.list()
  }
  predecessors(key: string, replaces?: Record<string, string>) {
    const page = this.entries.get(key)
    if (!page || !replaces || !this.resolve(key)) return []
    return (page.previous ?? [])
      .flatMap((old) => {
        const project = this.projects().find((p) => p.id === old.projectId)
        if (
          !project?.space?.home?.enabled ||
          project.space.home.appId !== old.appId ||
          !Object.hasOwn(replaces, old.appId) ||
          replaces[old.appId] !== old.item
        )
          return []
        return [
          {
            key: digest([old.projectId, old.appId]),
            item: old.item,
            name: project.name,
            sources: project.space.folders
              .filter((f) => this.resolve(key)?.space?.folders.some((s) => s.path === f.path))
              .map((f) => f.id),
          },
        ]
      })
      .filter((p) => p.sources.length)
  }
  // 只合并同一项目自带的页面。手动链接的外部来源仍按各自版本确认。
  reviewKeys(key: string) {
    const pages = this.list()
    const page = this.entries.get(key)
    if (page?.external || page?.disabled) return []
    const owner = page?.owner ?? key
    const project = this.projects().find(p => p.id === owner)
    return [
      ...(project?.space?.home?.enabled ? [owner] : []),
      ...pages.filter(p => p.owner === owner && !p.external && !p.disabled).map(p => p.key),
    ]
  }
  info(key: string) {
    const owner = this.entries.get(key)?.owner ?? key
    return {
      owner,
      pages: [...this.entries.values()].filter((p) => p.owner === owner && !p.disabled).map((p) => p.id),
    }
  }
  get(key: string) {
    return this.entries.get(key)
  }
  resolve(key: string): WorkspaceProject | undefined {
    const page = this.entries.get(key)
    if (!page || page.disabled) return
    const owner = this.projects().find((p) => p.id === page.owner)
    if (!owner || (!page.external && join(owner.path, '.agentos', 'pages') !== join(page.root, '..'))) return
    const folders = owner.space?.folders ?? [{ id: owner.id, name: owner.name, path: owner.path }]
    return {
      ...owner,
      id: key,
      space: { folders, home: { enabled: true, root: page.root, appId: page.id }, navigation: page.navigation },
    }
  }
}
