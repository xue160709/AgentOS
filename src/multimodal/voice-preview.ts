import type { CommandEnvelope, InteractionSnapshot } from '@xue160709/omni-ui-react'
import { confirmationKeys } from './actions'
import type { ChatModelPick } from '../claude-chat-types'
import type { ProjectSkillRunRequest, WorkspaceProject, ThreadMetadata } from '../components/types'
import type { TranslateFn } from './voice-result'
import { findMcpServer, findModelPick, findProjectSkill } from './voice-targets'

export type BoundTarget =
  | { type: 'model'; pick: ChatModelPick }
  | { type: 'mcp'; name: string; enabled: boolean; version: string }
  | { type: 'skill'; skill: ProjectSkillRunRequest }
  | { type: 'archive'; threadId: string }

type Preview = { error: string } | { key: string; message: string; target: BoundTarget }

const previewFields: Readonly<Record<string, readonly string[]>> = {
  ...confirmationKeys,
  'thread.archive': ['threadId'],
  'thread.archive.current': ['threadId'],
}

export async function previewCommand(
  command: CommandEnvelope,
  project: WorkspaceProject,
  threads: ThreadMetadata[],
  projects: WorkspaceProject[],
  skills: ProjectSkillRunRequest[],
  snapshot: InteractionSnapshot,
  t: TranslateFn,
  backendId = 'claude-code',
): Promise<Preview> {
  const unavailable = { error: t('multimodal.targetMissing') }
  const ambiguous = { error: t('multimodal.ambiguousTarget') }
  if (command.kind !== 'domain') return unavailable
  const { params, actionId, targetId } = command
  // 校验的是 SDK 规范化、绑定后的命令。任何未展示的新字段都必须先补预览。
  const fields = Object.hasOwn(previewFields, actionId) ? previewFields[actionId] : undefined
  if (!fields || Object.keys(params).length !== fields.length ||
    !fields.every((field) => Object.hasOwn(params, field) &&
      (field === 'enabled' ? typeof params[field] === 'boolean' : typeof params[field] === 'string' && params[field].trim()))) return unavailable
  const bind = (target: BoundTarget, message: string, ...identity: unknown[]) => ({
    target, message, key: JSON.stringify([actionId, targetId, params, project.id, project.path, message, ...identity]),
  })
  switch (command.actionId) {
    case 'thread.archive.current':
    case 'thread.archive': {
      const source = snapshot.visibleObjects.find((item) => item.id === targetId)
      const boundId = actionId === 'thread.archive.current'
        ? snapshot.page?.id === targetId && snapshot.page.state?.activeThreadId
        : source?.entity?.type === 'thread' && source.entity.id
      if (boundId !== params.threadId) return unavailable
      const thread = threads.find((item) => !item.archivedAt && item.id === params.threadId)
      if (!thread) return unavailable
      const owner = projects.find((item) => item.id === thread.projectId)
      if (!owner) return unavailable
      const duplicate = threads.some((item) => !item.archivedAt && item.id !== thread.id && item.title === thread.title && item.projectId === thread.projectId)
      const position = snapshot.visibleObjects.find((item) => item.entity?.type === 'thread' && item.entity.id === thread.id)?.state?.index
      if (duplicate && (typeof position !== 'number' || !Number.isSafeInteger(position) || position < 1)) return ambiguous
      const title = duplicate ? thread.title + ' · #' + position : thread.title
      const message = t('multimodal.confirmArchive', { title, project: owner.name })
      return bind({ type: 'archive', threadId: thread.id }, message, thread.id, thread.projectId, thread.purpose)
    }
    case 'model.switch': {
      const settings = await window.claudeChat?.getSettings?.()
      if (!settings) return { error: t('multimodal.modelBridgeUnavailable') }
      const name = String(params.modelName ?? '')
      const match = findModelPick(settings, name, backendId)
      if (match.kind !== 'found') return match.kind === 'ambiguous' ? ambiguous : { error: t('multimodal.modelNotFound', { name }) }
      const { providerId, providerName, anthropicModel } = match.value
      const provider = settings.settings.providers.find((item) => item.id === providerId)
      if (!provider?.name.trim()) return unavailable
      const message = t('multimodal.confirmModel', { name: providerName + ' / ' + anthropicModel, project: project.name })
      return bind({ type: 'model', pick: { providerId, anthropicModel, ...(backendId === 'claude-code' ? {} : {backendId}) } }, message,
        backendId, providerId, anthropicModel, provider.baseUrl, provider.authMode, provider.responsesBaseUrl, provider.protocol)
    }
    case 'skill.run': {
      const name = String(params.skillName ?? '')
      // The sidebar list can be hidden or stale. Resolve against the current
      // project again before the preview and before accepting it.
      const context = await window.desktop?.listAgentContext?.(project.path)
      if (context && !context.ok) return unavailable
      const current = context?.skills.filter((item) => item.kind === 'skill' && item.scope === 'project') ?? skills
      const match = findProjectSkill(current, name)
      if (match.kind !== 'found') return match.kind === 'ambiguous' ? ambiguous : { error: t('multimodal.skillNotFound', { name }) }
      const skill = match.value
      if (current.some((item) => item.path !== skill.path && item.title === skill.title)) return ambiguous
      return bind({ type: 'skill', skill }, t('multimodal.confirmSkill', { name: skill.title, project: project.name }), skill.path, skill.command)
    }
    case 'mcp.toggle': {
      if (typeof params.enabled !== 'boolean') return unavailable
      const settings = await window.desktop?.getAgentModeSettings?.(project.path)
      if (!settings?.ok || !window.desktop?.saveAgentModeSettings) return { error: t('multimodal.mcpBridgeUnavailable') }
      const name = String(params.serverName ?? '')
      const match = findMcpServer(settings.settings.mcpServers, name)
      if (match.kind !== 'found') return match.kind === 'ambiguous' ? ambiguous : { error: t('multimodal.mcpNotFound', { name }) }
      const server = match.value
      const version = settings.mcpServerVersions?.[server.name]
      if (typeof version !== 'string' || !version) return unavailable
      const message = t(params.enabled ? 'multimodal.confirmEnable' : 'multimodal.confirmDisable', { name: server.name, project: project.name })
      return bind({ type: 'mcp', name: server.name, enabled: params.enabled, version }, message, server.name, version)
    }
    default:
      return unavailable
  }
}
