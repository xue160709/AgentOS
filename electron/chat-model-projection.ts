import {
  CLI_AGENT_BACKEND_IDS,
  type CliAgentBackendConfig,
  type CliAgentBackendSettings,
} from '../src/claude-chat-types'
import { cleanEffortCatalog } from '../src/reasoning-effort'

function record(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw && typeof raw === 'object' && !Array.isArray(raw))
}

// 主窗口和 Runtime 透传同一份公开能力。可执行文件路径、进程参数和账号配置留在主进程。
export function projectCliBackends(raw: unknown): CliAgentBackendSettings | undefined {
  if (!record(raw) || !record(raw.backends)) return undefined
  const backends = {} as CliAgentBackendSettings['backends']
  for (const id of CLI_AGENT_BACKEND_IDS) {
    const entry = raw.backends[id]
    if (!record(entry)) continue
    const config: CliAgentBackendConfig = {
      enabled: entry.enabled === true,
      ...(typeof entry.installed === 'boolean' ? { installed: entry.installed } : {}),
      ...(entry.nativeAccount === 'signedIn' || entry.nativeAccount === 'configured' || entry.nativeAccount === 'unknown' ? { nativeAccount: entry.nativeAccount } : {}),
      ...(entry.nativeIssue === 'checking' || entry.nativeIssue === 'login' || entry.nativeIssue === 'connection' || entry.nativeIssue === 'path' || entry.nativeIssue === 'executable' ? { nativeIssue: entry.nativeIssue } : {}),
      executablePath: '',
      defaultModel: typeof entry.defaultModel === 'string' ? entry.defaultModel : '',
      models: Array.isArray(entry.models) ? entry.models.filter((m): m is string => typeof m === 'string') : [],
      extraArgs: [],
    }
    if (Array.isArray(entry.discoveredModels)) {
      config.models = [...new Set([...config.models,...entry.discoveredModels.filter((m):m is string=>typeof m==='string')])]
    }
    const catalog = cleanEffortCatalog(entry.reasoningEfforts)
    if (catalog) {
      const models = new Set([config.defaultModel, ...config.models])
      config.reasoningEfforts = Object.fromEntries(Object.entries(catalog).filter(([name]) => models.has(name)))
    }
    backends[id] = config
  }
  return { version: 1, backends }
}
