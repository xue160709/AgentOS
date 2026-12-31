import { cliUsage } from './cli-tools/usage'
import { attachmentIssue, isCompactCommand } from '../src/chat-preflight'
import type { ChatModelPick, ClaudeAgentSettings, CliAgentBackendSettings } from '../src/claude-chat-types'
import type { ProjectChatAttachment } from '../src/project-chat-contract'
import { availableEfforts } from '../src/reasoning-effort'
import { backendDisplayName, isCliBackendId, isNativeRow, resolveBackendId, supportsImagesForPick, validateModelPick } from '../src/model-pick'
import { resolveConfiguredCliBinary } from './agent-backends/cli-shared'

type Selection = { modelPick?: ChatModelPick; text?: string; attachments?: ProjectChatAttachment[] }
export type ChatPreflight = (input: Selection) => string | undefined

// 每次写入前读取当前配置。已有绑定失效不能以窗口中的默认值替换。
export function validateChatSelection(input: Selection, settings: ClaudeAgentSettings, backends: CliAgentBackendSettings): string | undefined {
  const { modelPick: pick, attachments, text } = input
  const id = resolveBackendId(pick?.backendId)
  if (cliUsage.locked(id)) return backendDisplayName(id) + ' 正在安装或更新，请稍后重试。'
  if (isCliBackendId(id) && backends.backends[id]?.nativeIssue === 'path') {
    return backendDisplayName(id) + ' 的指定位置不可用，请在「模型与工具」中重新选择或清除失效路径。'
  }
  if (isCliBackendId(id) && backends.backends[id]?.nativeIssue === 'executable') {
    return backendDisplayName(id) + ' 无法启动或版本不兼容，请在「模型与工具」中检查安装位置和版本。'
  }
  if (isCliBackendId(id) && (!backends.backends[id]?.enabled || backends.backends[id].installed === false)) {
    return backendDisplayName(id) + ' 未安装或已停用，请在「模型与工具」中安装或启用，或改选其他工具。'
  }
  // 设置返回后仍须以主进程检测结果为准。独立的个人账号不会借用工具原生登录。
  if (pick && isCliBackendId(id) && isNativeRow(pick)) {
    const issue = backends.backends[id].nativeIssue
    if (issue === 'checking') return backendDisplayName(id) + ' 正在检查登录状态，请稍后重试。'
    if (issue === 'login') return '请在「模型与工具」中登录 ' + backendDisplayName(id) + '，或改选可用账号。'
    if (issue === 'connection') return backendDisplayName(id) + ' 连接失败，请在「模型与工具」中重新检测。'
  }
  if (pick?.reasoningEffort !== undefined && !availableEfforts(pick,backends).includes(pick.reasoningEffort)) {
    return '当前模型不支持此思考强度，请切换到默认档或重新选择。'
  }
  if (pick && !validateModelPick(settings, pick, backends)) {
    return `${backendDisplayName(id)} · ${pick.anthropicModel} 已停用或移除，请恢复设置或重新选择模型。`
  }
  if (isCliBackendId(id) && text !== undefined) {
    const binary = resolveConfiguredCliBinary(id, backends.backends[id])
    if (!binary.ok) return binary.reason
  }
  if (attachments?.length) {
    if (text && isCompactCommand(text)) return '请单独发送 /compact，先移除附件。'
    const issue = attachmentIssue(attachments, supportsImagesForPick(settings, pick, !pick, backends))
    if (issue) return issue.name + ' · ' + (issue.reason === 'unsupportedImage' ? '所选模型不支持图片' : '附件为空或超过大小限制')
  }
}

// dsh 的旧版本可能能返回版本号却无法启动 SDK。握手在写入队列外运行，
// 不阻塞其他线程取消或审批。配置变化时不复用检测结果。
export type PrepareChat = (pick?: ChatModelPick) => Promise<string | undefined>
export function createDshCheck(
  read: () => CliAgentBackendSettings,
  probe: typeof import('./agent-backend-settings').testCliBackendAvailability,
): PrepareChat {
  let last: { key: string; expires: number } | undefined
  return async pick => {
    if (pick?.backendId !== 'deepseek-harness') return
    const id = 'deepseek-harness'
    const config = read().backends['deepseek-harness']
    if (!config.enabled) return 'DeepSeek Harness 已停用，请检查后端设置。'
    // 个人模型只在实际启动时用本次 SDK 配置握手，不探测或缓存原生账号。
    if (pick.providerId !== id) return
    const key = JSON.stringify([config, pick.anthropicModel, cliUsage.generation(id)])
    if (last?.key === key && last.expires > Date.now()) return
    const result = await probe({backendId: id, executablePath: config.executablePath, profile: config.profile,
      provider: config.provider, model: pick.anthropicModel})
    if (JSON.stringify(read().backends['deepseek-harness']) !== JSON.stringify(config)) return 'dsh 配置已更改，请核对后再发送。'
    if (!result.available) return result.reason || 'dsh 握手失败，请检查后端设置。'
    last = { key, expires: Date.now() + 60000 }
  }
}
