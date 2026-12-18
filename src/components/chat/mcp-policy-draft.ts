import type { AgentMcpToolPolicies, AgentMcpToolPolicy } from '../../desktop-types'

export type ManualMcpPolicyRow = { id: string; toolName: string; policy: AgentMcpToolPolicy }

// 原始行尚有空名、重名或不完整名称时，不能折叠为对象，否则会静默删除或改写已有权限。
export function buildMcpPolicyDraft(
  rows: ManualMcpPolicyRow[],
  policies: AgentMcpToolPolicies,
  discovered: Set<string>,
  t: (key: string, params?: Record<string, string>) => string,
): { policies: AgentMcpToolPolicies; error?: string } {
  const next = Object.fromEntries(Object.entries(policies).filter(([name]) => discovered.has(name)))
  for (const row of rows) {
    const name = row.toolName.trim()
    if (!/^mcp__(.+?)__(.+)$/.test(name)) {
      return { policies, error: t('workspace.agentSettingsMcpInvalidToolName', { name }) }
    }
    if (Object.prototype.hasOwnProperty.call(next, name)) {
      return { policies, error: t('workspace.agentSettingsMcpDuplicateToolName', { name }) }
    }
    next[name] = row.policy
  }
  return { policies: next }
}
