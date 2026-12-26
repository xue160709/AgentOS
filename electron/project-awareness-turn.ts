import type { WorkspaceThread } from '../src/components/types'
import type { ProjectChatRunContext } from './project-chat-broker'

export const awarenessKey = Symbol('project-awareness')
export type AwarenessPayload = { [awarenessKey]?: true }
export type ProjectLookup = (raw: unknown) => Promise<unknown>
export type AwarenessTurn = (input: {backend:string; projectId:string; thread:string; signal:AbortSignal}) =>
  Promise<{context:string; lookup?:ProjectLookup; close():void} | undefined>

export function awarenessGrant(context: ProjectChatRunContext, thread: WorkspaceThread, privateAudience: boolean, prompt: string): AwarenessPayload {
  if (!context.mainWindow || context.appGuard || context.projectRuntimePrompt || privateAudience ||
      thread.creationSource?.kind !== 'user' || thread.creationSource.parentThreadId || thread.creationSource.originThreadId ||
      thread.bot || thread.purpose || thread.archivedAt ||
      prompt.trimStart().startsWith('/') ||
      /(?:不要|别|不用|禁用|禁止|不查|不看|跳过).{0,10}(?:跨项目|其他项目|项目目录|项目认知)|仅限当前项目|只看当前项目|\b(?:no cross.project|current project only)\b/i.test(prompt)) return {}
  return { [awarenessKey]: true }
}
