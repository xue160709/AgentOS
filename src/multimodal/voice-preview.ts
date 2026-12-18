import type { CommandEnvelope, InteractionSnapshot } from '@xue160709/omni-ui-react'
import type { ChatModelPick } from '../claude-chat-types'
import type { AgentMcpServerOverrides } from '../desktop-types'
import type { ProjectSkillRunRequest, WorkspaceProject, ThreadMetadata } from '../components/types'
import type { TranslateFn } from './voice-result'
import { findMcpServer, findModelPick, findProjectSkill } from './voice-targets'

export type BoundTarget =
  | { type: 'model'; pick: ChatModelPick }
  | { type: 'mcp'; name: string; enabled: boolean; overrides: AgentMcpServerOverrides }
  | { type: 'skill'; skill: ProjectSkillRunRequest }
  | { type: 'archive'; threadId: string }

type Preview = { error: string } | { key: string; message: string; target: BoundTarget }

export async function previewCommand(
  command: CommandEnvelope,
  project: WorkspaceProject,
  threads: ThreadMetadata[],
  projects: WorkspaceProject[],
  skills: ProjectSkillRunRequest[],
  snapshot: InteractionSnapshot,
  t: TranslateFn,
): Promise<Preview> {
  const unavailable = { error: t('multimodal.targetMissing') }
  const ambiguous = { error: t('multimodal.ambiguousTarget') }
  if (command.kind !== 'domain') return unavailable
  const { params } = command
  const bind = (target: BoundTarget, message: string, ...identity: unknown[]) => ({
    target, message, key: JSON.stringify([project.id, project.path, message, ...identity]),
  })
  switch (command.actionId) {
    case 'thread.archive.current':
    case 'thread.archive': {
      const thread = threads.find((item) => !item.archivedAt && item.id === params.threadId)
      if (!thread) return unavailable
      const owner = projects.find((item) => item.id === thread.projectId)
      if (!owner) return unavailable
      const duplicate = threads.some((item) => !item.archivedAt && item.id !== thread.id && item.title === thread.title && item.projectId === thread.projectId)
      const position = snapshot.visibleObjects.find((item) => item.entity?.type === 'thread' && item.entity.id === thread.id)?.state?.index
      const title = duplicate ? thread.title + ' · #' + (position ?? thread.id.slice(-6)) : thread.title
      const message = t('multimodal.confirmArchive', { title, project: owner.name })
      return bind({ type: 'archive', threadId: thread.id }, message, thread.id, thread.projectId, thread.purpose)
    }
    case 'model.switch': {
      const settings = await window.claudeChat?.getSettings?.()
      if (!settings) return { error: t('multimodal.modelBridgeUnavailable') }
      const name = String(params.modelName ?? '')
      const match = findModelPick(settings, name)
      if (match.kind !== 'found') return match.kind === 'ambiguous' ? ambiguous : { error: t('multimodal.modelNotFound', { name }) }
      const { providerId, providerName, anthropicModel } = match.value
      const message = t('multimodal.confirmModel', { name: providerName + ' / ' + anthropicModel })
      const provider = settings.settings.providers.find((item) => item.id === providerId)
      return bind({ type: 'model', pick: { providerId, anthropicModel } }, message,
        providerId, anthropicModel, provider?.baseUrl, provider?.authMode)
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
      const message = t(params.enabled ? 'multimodal.confirmEnable' : 'multimodal.confirmDisable', { name: server.name, project: project.name })
      return bind({ type: 'mcp', name: server.name, enabled: params.enabled, overrides: settings.settings.mcpServerOverrides ?? {} },
        message, server.name, server.enabled, server.transport, server.command, server.args, server.cwd, server.url,
        settings.settings.mcpServerOverrides?.[server.name]?.enabled)
    }
    default:
      return unavailable
  }
}
