import { isInternalHome } from '../bot-profiles'
import type { ProjectFileSearchItem, ProjectFileSearchResult } from '../claude-chat-types'
import { projectContent, type ProjectContent } from '../project-content'
import { folderLabel, sourcePath } from '../project-folder-files'
import type { WorkspaceProject } from './types'

export type ScopedFileItem = {
  projectId: string
  projectName: string
  file: ProjectFileSearchItem
  rank: number
}
export type FileSearchPage = { items: ScopedFileItem[]; incomplete: string[] }

export function fileProjectKey(project: WorkspaceProject) {
  return JSON.stringify([project.id, project.path, project.space?.folders, project.pathMissing])
}

// 显示路径不唯一。记住点选时的项目绑定和目录边界，不能用同名项目或根目录代替。
export function fileDirectoryScope(project: WorkspaceProject, file: ProjectFileSearchItem) {
  const folders = project.space?.folders ?? []
  const folder = folders.find(item => item.id === file.folderId)
  const prefix = file.relativePath + '/'
  return {
    projectId: project.id,
    projectKey: fileProjectKey(project),
    projectName: project.name,
    folderId: file.folderId,
    prefix,
    // 搜索接口以根目录显示名作路由，单根目录也显式指定，避免目录与根同名。
    queryPrefix: sourcePath({ folderLabel: folder ? folderLabel(folder, folders) : file.folderLabel, relativePath: prefix }),
    label: project.name + ' · ' + sourcePath(file) + '/',
  }
}
export type FileDirectoryScope = ReturnType<typeof fileDirectoryScope>

// 按项目 ID 走主进程的授权搜索。单个项目超时或拒绝时，绝不改用裸路径重试。
async function searchOne(project: WorkspaceProject, query: string, signal: AbortSignal, content: Pick<ProjectContent, 'search'>) {
  if (!project.path.trim() || (project.pathMissing && !project.space?.folders.length)) return
  let finish: () => void
  const stop = new Promise<undefined>(resolve => { finish = () => resolve(undefined) })
  const timeout = setTimeout(finish!, 15_000)
  signal.addEventListener('abort', finish!, { once: true })
  try {
    return await Promise.race([content.search(project.path, query, project.id), stop])
  } catch {
    return undefined
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', finish!)
  }
}

export async function searchFileProjects(
  projects: WorkspaceProject[],
  query: string,
  signal: AbortSignal,
  content: Pick<ProjectContent, 'search'> = projectContent,
  directory?: FileDirectoryScope,
): Promise<FileSearchPage | undefined> {
  const targets = projects.filter(project => project.id.trim() && !isInternalHome(project.id)
    && (!directory || (project.id === directory.projectId && fileProjectKey(project) === directory.projectKey)))
  if (directory && !targets.length) return signal.aborted ? undefined : { items: [], incomplete: [directory.projectName] }
  const term = directory ? directory.queryPrefix + query : query
  const results: Array<ProjectFileSearchResult | undefined> = []
  let next = 0
  // 固定并发。切换范围后丢弃迟到回复，并停止调度剩下的项目。
  await Promise.all(Array.from({ length: Math.min(4, targets.length) }, async () => {
    while (!signal.aborted && next < targets.length) {
      const index = next++
      results[index] = await searchOne(targets[index], term, signal, content)
    }
  }))
  if (signal.aborted) return
  const page: FileSearchPage = { items: [], incomplete: [] }
  targets.forEach((project, index) => {
    const result = results[index]
    if (!result?.ok || result.partial) page.incomplete.push(project.name)
    if (!result?.ok) return
    result.items.forEach((file, rank) => {
      // 路径搜索本身支持模糊匹配，只有选中根目录下严格匹配前缀的后代可进入候选。
      if (directory && (file.folderId !== directory.folderId || !file.relativePath.startsWith(directory.prefix))) return
      page.items.push({ file, projectId: project.id, projectName: project.name, rank })
    })
  })
  return page
}
