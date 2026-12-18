/**
 * Agent 后端注册表：按 backendId 解析适配器，缺省自动回退至 'claude-code'（DI-BE-02）。
 * Agent backend registry resolving adapters by backendId with 'claude-code' fallback.
 */

import {
  DEFAULT_AGENT_BACKEND_ID,
  type AgentBackendDescriptor,
  type AgentBackendId,
} from '../../src/claude-chat-types'
import type { AgentBackendAdapter } from './types'

export class AgentBackendRegistry {
  private readonly adapters = new Map<AgentBackendId, AgentBackendAdapter>()

  register(adapter: AgentBackendAdapter): void {
    this.adapters.set(adapter.id, adapter)
  }

  get(backendId: AgentBackendId): AgentBackendAdapter | undefined {
    return this.adapters.get(backendId)
  }

  has(backendId: AgentBackendId): boolean {
    return this.adapters.has(backendId)
  }

  /**
   * 按 backendId 解析适配器：
   * - 省略或空字符串默认解析为 'claude-code'
   * - 若显式指定了未注册的 backendId 则返回 undefined（绝不静默回退到 claude-code）
   */
  resolve(backendId?: AgentBackendId | null): AgentBackendAdapter | undefined {
    const normalized = typeof backendId === 'string' ? backendId.trim() : ''
    const targetId: AgentBackendId = normalized || DEFAULT_AGENT_BACKEND_ID
    return this.adapters.get(targetId)
  }

  list(): AgentBackendAdapter[] {
    return [...this.adapters.values()]
  }

  async listDescriptors(options: { includeAvailability?: boolean } = {}): Promise<AgentBackendDescriptor[]> {
    const descriptors: AgentBackendDescriptor[] = []
    for (const adapter of this.adapters.values()) {
      const availability =
        options.includeAvailability && adapter.checkAvailability
          ? await adapter.checkAvailability().catch((error) => ({
              available: false,
              reason: error instanceof Error ? error.message : String(error),
            }))
          : undefined
      descriptors.push({
        id: adapter.id,
        displayName: adapter.displayName,
        kind: adapter.kind,
        enabled: adapter.isEnabled(),
        capabilities: { ...adapter.capabilities },
        ...(availability ? { availability } : {}),
      })
    }
    return descriptors
  }

  async disposeAll(): Promise<void> {
    await Promise.all(
      [...this.adapters.values()].map(async (adapter) => {
        if (adapter.dispose) {
          await Promise.resolve(adapter.dispose()).catch(() => undefined)
        }
      }),
    )
  }
}
