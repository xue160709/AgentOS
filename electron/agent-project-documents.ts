import { promises as fs } from 'node:fs'
import path from 'node:path'

export const AGENT_PROJECT_DOCUMENT_NAMES = ['AGENTS.md', 'SOUL.md', 'GOAL.md'] as const
export const AGENT_PROJECT_DOCUMENT_MAX_CHARS = 512_000

/** 仅写入用户改过的白名单字段。先检查全部条目，避免校验失败前已覆盖其它文档。 */
export async function writeAgentDocumentChanges(root: string, files: Record<string, unknown>) {
  const changes: [string, string][] = []
  for (const name of AGENT_PROJECT_DOCUMENT_NAMES) {
    if (!Object.prototype.hasOwnProperty.call(files, name)) continue
    const content = files[name]
    if (typeof content !== 'string' || content.length > AGENT_PROJECT_DOCUMENT_MAX_CHARS) {
      throw new Error(`${name} 内容无效或超过长度限制`)
    }
    const target = path.join(root, name)
    const stat = await fs.lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return undefined
    })
    if (stat && !stat.isFile()) throw new Error(`${name} 不是可编辑的普通文件`)
    changes.push([target, content])
  }
  if (!changes.length) throw new Error('没有可保存的项目文档')
  for (const [target, content] of changes) await fs.writeFile(target, content, 'utf8')
}
