import { nativeEntry } from '../../src/project-app/collection-entries.mjs'
import { commonKey, seedDesk, sharedPreference } from './collection-records'
import { marker } from './reader-host/grants'
import { lstatSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { WorkspaceProject } from '../../src/components/types'
import { COLLECTION_ITEMS, collectionAppId, collectionLibraries, collectionPermissions, type CollectionLibrary } from '../../src/project-app/collection'
import type { PageHostContext } from '../../electron/project-app/engine'
import { AppData } from '../../electron/project-app/data'
import { pageFoldersGranted } from '../../electron/project-app/folder-identity'
import { appBinding, AppReleases } from '../../electron/project-app/releases'
import { digest, folderAvailable, type SourceSnapshot } from '../../electron/project-app/source'

type Options = Pick<PageHostContext, 'projectId' | 'check' | 'confirm' | 'folders'> & {
  base: string
  projects: () => readonly WorkspaceProject[]
}
type Folder = Options['folders'][number]
type Role = 'reader' | 'atlas' | 'knowledge' | 'site'
const roles: Record<CollectionLibrary, Role> = { agent: 'reader', hci: 'atlas', knowledge: 'knowledge' }

// 只接受随应用提供的整页入口。自定义代码即使声明相同 ID 也不能加入共享范围。
export function bundledColumn(snapshot: SourceSnapshot) {
  const { manifest, files } = snapshot
  const item = COLLECTION_ITEMS.find(row => collectionAppId(row.slug) === manifest.id)
  if (!item || manifest.name !== item.name || Object.keys(files).length !== 2) return
  const expected = collectionPermissions(item.slug)
  if (expected.length !== manifest.permissions.length || !expected.every(p => manifest.permissions.includes(p))) return
  const code = nativeEntry(item.slug).trim()
  if (files['client/App.tsx']?.replaceAll('\r\n', '\n').trim() === code) return item
}

function identity(path: string) {
  if (!folderAvailable(path)) return
  const stat = lstatSync(path, { bigint: true })
  return stat.isDirectory() ? [path, String(stat.dev), String(stat.ino), String(stat.birthtimeNs)].join(':') : undefined
}

function candidate(base: string, project: WorkspaceProject) {
  if (!project.space?.home?.enabled || !project.space.home.appId.startsWith('intelligent.')) return
  try {
    const binding = appBinding(project)
    const release = new AppReleases(base, project)
    const state = release.read()
    const revision = state.active
    if (!revision || state.paused || state.staged || state.linkedRoot !== binding.root) return
    const signature = digest([binding, revision])
    if (!pageFoldersGranted(state,signature,binding.folders)) return
    const item = bundledColumn(release.get(revision, binding.appId))
    if (!item) return
    const allowed = collectionLibraries(item).map(library => roles[library])
    // A separately granted website can coexist with an atlas carrying its own
    // local questions DB. No sibling of a project is discovered implicitly.
    if (item.slug === 'hci' && binding.folders.length === 3 &&
        marker(binding.folders[2].path, 'db/hci_questions.db') && !marker(binding.folders[2].path, 'data/atlas.sqlite')) allowed.push('site')
    if (binding.folders.length !== allowed.length + 1 ||
        binding.root !== join(binding.folders[0].path, '.agentos')) return
    const sources = allowed.map((role, i) => {
      const folder = binding.folders[i + 1]
      return { role, path: folder.path, id: folder.id, identity: identity(folder.path) }
    })
    if (sources.some(s => !s.identity)) return
    return { id: project.id, name: project.name || item.name, signature, item, sources, release, revision }
  } catch { return }
}
type Member = NonNullable<ReturnType<typeof candidate>>

// 资料根来自已授权且已启动的项目，不对磁盘做邻近目录探测，也不扩展普通会话和写作的文件权限。
function plan(options: Options) {
  const members = options.projects().flatMap(project => candidate(options.base, project) ?? [])
  const self = members.find(member => member.id === options.projectId)
  if (!self || members.length < 2) return
  const roots = new Map<Role, Member['sources'][number]>()
  const slugs = new Set<string>()
  for (const member of members) {
    if (slugs.has(member.item.slug)) return
    slugs.add(member.item.slug)
    for (const source of member.sources) {
      const prior = roots.get(source.role)
      if (prior && prior.identity !== source.identity) return
      if (!prior) roots.set(source.role, source)
    }
  }
  if (!roots.has('reader') || new Set(Array.from(roots.values(), s => s.path)).size !== roots.size) return
  const signature = digest(members.map(m => [m.id, m.signature, ...m.sources.map(s => s.identity)]).sort((a,b) => String(a[0]).localeCompare(String(b[0]))))
  // The desk belongs to this reading source. Changing membership requires a
  // fresh signature and explicit consent, without creating a second empty desk.
  const scope = digest(['reading-group-v1', roots.get('reader')!.identity])
  const pending = options.projects().flatMap(p => {
    if (members.some(m => m.id === p.id)) return []
    const item = COLLECTION_ITEMS.find(item => p.space?.home?.appId === collectionAppId(item.slug))
    return item ? [item.name] : []
  })
  return { self, members, roots, signature, scope, pending }
}
type Plan = NonNullable<ReturnType<typeof plan>>
const changed = '合集的授权或资料目录已变化，请重新打开项目并核对关联。'

function assertMember(member: Member, projects: readonly WorkspaceProject[]) {
  const current = projects.find(row => row.id === member.id)
  const state = member.release.read()
  if (!current || state.linkedRoot !== current.space?.home?.root || state.paused || state.staged || state.active !== member.revision) throw Error(changed)
  const binding = appBinding(current)
  if (digest([binding, state.active]) !== member.signature || !pageFoldersGranted(state, member.signature, binding.folders)) throw Error(changed)
}

function assertCurrent(options: Options, group: Plan) {
  options.check()
  const projects = options.projects()
  for (const root of group.roots.values()) if (identity(root.path) !== root.identity) throw Error(changed)
  for (const member of group.members) assertMember(member, projects)
}

function preferences(options: Options, directory: string, check = options.check) {
  return new AppData({ directory, check, folders: [], confirm: options.confirm })
}

const generations = new Map<string,number>()
const generation = (scope: string) => generations.get(scope) ?? 0
export function readingCollection(options: Options) {
  const group = plan(options)
  if (!group) return
  const root = join(options.base, 'reading-collections')
  const permission = preferences(options, root)
  const scope = group.scope
  const signature = group.signature
  let epoch = generation(scope)
  let active = false
  const check = () => {
    if (epoch !== generation(scope)) throw Error(changed)
    assertCurrent(options, group)
  }
  const shared = preferences(options, join(root, scope), check)
  let previousGroup = false
  let ready: Promise<void> | undefined
  const initialize = () => ready ??= permission.call('preferences.get', [scope]).then(value => {
    active = value === signature
    previousGroup = typeof value === 'string' && !active
  })
  const writing = group.members.find(m => m.item.slug === 'writing')
  const followers = group.members.find(m => m.item.slug === 'followers')
  const extra: Folder[] = Array.from(group.roots.values()).filter(s => !options.folders.some(f => f.path === s.path))
    .map(s => ({ id: 'linked-' + s.role, path: s.path, name: basename(s.path), primary: false }))
  // 只提供原生阅读项目的导航。不查询其他项目的收藏、笔记或命中数。
  const origins = group.members.filter(member => member.id !== options.projectId && member.item.slug !== 'writing')
  return {
    deskSources() {
      check()
      return origins.map(member => ({ slug: member.item.slug, name: member.name }))
    },
    deskTarget(slug: string) {
      check()
      if (active || group.self.item.slug === 'writing') return
      return origins.find(member => member.item.slug === slug)?.id
    },
    async session() {
      await initialize()
      if (active) check()
      return {
        linked: active,
        count: group.members.length,
        pending: group.pending,
        previousGroup,
        writingId: active ? writing?.id : undefined,
        followersId: active ? followers?.id : undefined,
        folders: active ? [...options.folders, ...extra] : options.folders,
        preferredSource: active ? roles[group.self.item.library] : undefined,
        check: active ? check : options.check,
      }
    },
    async toggle(enable: boolean) {
      await initialize()
      check()
      if (enable === active) return false
      const details = [
        '参与项目（' + group.members.length + '）' + group.members.map(m => m.name).join('、'),
        '未授权、未启用或资料不可用的项目不会参与。',
        ...Array.from(group.roots.values(), s => s.path),
        ...(enable ? [
          '以上项目可只读联查资料，共用本机书桌。首次加入会复制收藏、笔记、素材、手动关联、引用与发布记录、判断、已提交的提问与质疑、备料和抽查。重复备料与抽查取最近保存的一份。',
          '未提交的草稿、阅读位置和原始粉丝数据仍留在各项目内。不增加聊天或写作的文件权限，不写入资料库。',
        ] : []),
        '解除关联后，各项目恢复原有记录。共享副本保留在本机，共享期间的修改不会写回原项目。',
      ]
      if (!await options.confirm(enable ? '关联这些项目的阅读资料与书桌？' : '解除本组合集的关联？', details.join('\n\n'))) return false
      check()
      if (enable) await seedDesk(group.members.map(member => ({
        key: digest([member.id,member.item.slug,member.sources.map(s => [s.id,s.identity])]),
        page: member.item.slug === 'calendar' ? 'calendar' : 'reports',
        // Each import reads its own local records only. Check that member on
        // every read, and recheck the whole group before every shared write.
        sources: member.sources, local: preferences(options,member.release.data, () => {
          options.check()
          if (epoch !== generation(scope)) throw Error(changed)
          assertMember(member,options.projects())
          for (const s of member.sources) if (identity(s.path) !== s.identity) throw Error(changed)
        }),
      })), shared)
      check()
      await permission.call('preferences.set', [scope, enable ? signature : null])
      active = enable
      previousGroup = false
      epoch++
      generations.set(scope,epoch)
      return true
    },
    async preference(action: 'get' | 'set', args: unknown[], local: AppData) {
      await initialize()
      const key = active && commonKey(args[0])
      if (!key) return local.call('preferences.' + action, args)
      return sharedPreference(shared,local,key,action,args,check)
    },
  }
}
