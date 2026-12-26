/**
 * Agent Mode 项目设置持久化（开关与 USER/IDENTITY 回退读取）。
 * Persist Agent Mode per-project toggles with USER/IDENTITY.md fallbacks.
 */

import type { AgentModeReceipt } from './agent-mode-files'
import { needsMcpRepair } from '../src/mcp-connections'
import { effortField } from '../src/reasoning-effort'
import { materializeMcp, secureMcp, seal, unseal, type McpVault, type SealedMcp } from './mcp-secrets'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ChatModelPick } from '../src/claude-chat-types'
import type {
  AgentMcpGlobalSettingsResult,
  AgentMcpServerConfig,
  AgentMcpServerOverrides,
  AgentMcpServerProbeCache,
  AgentMcpServerProbeSnapshot,
  AgentMcpServerTransport,
  AgentMcpToolDescriptor,
  AgentMcpToolPolicies,
  AgentMcpToolPolicy,
  AgentWebSearchProviderId,
  AgentWebSearchSettings,
  AgentWebSearchSettingsResult,
  AgentModeProjectSettings,
  AgentModeSettingsResult,
  AgentModeSettingsPatch,
} from '../src/desktop-types'

type StoredAgentModeSettings = {
  scaffold?: AgentModeReceipt
  enabled?: boolean
  todoEnabled?: boolean
  user?: string
  identity?: string
  projectModelPick?: ChatModelPick
  skillModelOverrides?: Record<string, ChatModelPick>
  mcpServers?: AgentMcpServerConfig[]
  mcpServerOverrides?: AgentMcpServerOverrides
  mcpToolPolicies?: AgentMcpToolPolicies
}

type AgentModeSettingsFile = {
  mcpSecrets?: Record<string, SealedMcp>
  globalMcpServers?: AgentMcpServerConfig[]
  globalMcpServerProbeCache?: AgentMcpServerProbeCache
  globalWebSearchSettings?: AgentWebSearchSettings
  projects: Record<string, StoredAgentModeSettings>
}

const SETTINGS_FILE_NAME = 'agent-mode-settings.json'

/** userData 中的 Agent Mode 设置仓库 / Agent Mode settings store in userData */
export class AgentModeSettingsStore {
  private readonly filePath: string

  constructor(userDataPath: string, private readonly vault?: McpVault) {
    this.filePath = path.join(userDataPath, SETTINGS_FILE_NAME)
  }

  async getResult(rootPath: string): Promise<AgentModeSettingsResult> {
    const root = resolveWorkspacePath(rootPath)
    try {
      const settings = await this.resolve(root)
      return { ok: true, rootPath: root, settings, mcpServerVersions: buildAgentMcpApprovalVersions(root, settings) }
    } catch (error) {
      return {
        ok: false,
        rootPath: root,
        message: error instanceof Error ? error.message : '无法读取 Agent 模式设置',
      }
    }
  }

  providerBindings(providerId: string, projects: {path:string; name:string}[]) {
    const file = this.readFile(true)
    let skills = 0
    const affected: string[] = []
    for (const project of projects) {
      const stored = file.projects[resolveWorkspacePath(project.path)]
      if (!stored) continue
      const count = Object.values(stored.skillModelOverrides ?? {}).filter(p => p.providerId === providerId).length
      if (stored.projectModelPick?.providerId === providerId || count) affected.push(project.name)
      skills += count
    }
    return {projects:affected, skills}
  }

  // 刷新窗口的模型目录不需要读取 USER/IDENTITY 或暴露完整项目配置。
  getProjectModelPick(rootPath: string): ChatModelPick | undefined {
    return this.readFile(true).projects[resolveWorkspacePath(rootPath)]?.projectModelPick
  }

  async resolve(rootPath: string): Promise<AgentModeProjectSettings> {
    const root = resolveWorkspacePath(rootPath)
    const file = this.readFile(true)
    const stored = file.projects[root] ?? {}
    const globalServers = resolveGlobalMcpServers(file)
    const globalProbeCache = resolveGlobalMcpProbeCache(file, globalServers)
    return {
      enabled: stored.enabled === true,
      todoEnabled: stored.todoEnabled === true,
      user: typeof stored.user === 'string' ? stored.user : await readOptionalText(path.join(root, 'USER.md')),
      identity:
        typeof stored.identity === 'string' ? stored.identity : await readOptionalText(path.join(root, 'IDENTITY.md')),
      projectModelPick: stored.projectModelPick,
      skillModelOverrides: stored.skillModelOverrides ?? {},
      ...projectMcpSettings(globalServers, stored, root),
      mcpRevision: projectMcpRevision(globalServers, stored, root),
      mcpServerProbeCache: globalProbeCache,
    }
  }

  private globalView(file: AgentModeSettingsFile) {
    const mcpServers = resolveGlobalMcpServers(file).map((server) => ({
      ...server,
      projectOverrides: Object.fromEntries(
        Object.entries(file.projects).flatMap(([root, project]) => {
          const override = project.mcpServerOverrides?.[server.name]
          return override ? [[root, override.enabled]] : []
        }),
      ),
    }))
    return {
      mcpServers,
      revision: createHash('sha256').update(JSON.stringify(mcpServers)).digest('hex'),
      mcpServerProbeCache: resolveGlobalMcpProbeCache(file, mcpServers),
    }
  }

  async getGlobalMcpSettings(): Promise<AgentMcpGlobalSettingsResult> {
    try {
      return { ok: true, settings: this.globalView(this.readFile()) }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '无法读取全局 MCP 设置' }
    }
  }

  async saveGlobalMcpSettings(payload: {
    mcpServers?: unknown
    revision?: string
  }): Promise<AgentMcpGlobalSettingsResult> {
    try {
      if (!Array.isArray(payload.mcpServers)) throw new Error('请检查工具列表。')
      const file = this.readFile()
      const previous = this.globalView(file)
      if (payload.revision !== undefined && previous.revision !== payload.revision)
        throw new Error('配置已更新，请重新打开工具连接后再试。')
      const seen = new Set<string>()
      const secrets: Record<string, SealedMcp> = {}
      const servers = normalizeMcpServers(payload.mcpServers).map((draft) => {
        const prior = previous.mcpServers.find((s) =>
          draft.id ? s.id === draft.id : payload.revision === undefined && s.name === draft.name,
        )
        if (draft.id && (!prior || seen.has(draft.id))) throw new Error('工具已变更，请重新打开设置。')
        const next = secureMcp(draft, prior, prior?.id ? file.mcpSecrets?.[prior.id] : undefined, this.vault)
        const id = next.server.id!
        seen.add(id)
        if (next.secrets.fields || next.secrets.oauth) secrets[id] = next.secrets
        return next.server
      })
      if (servers.length !== payload.mcpServers.length) throw new Error('工具配置不完整。')
      // 按稳定身份转移项目规则。删除、同名重建或更换来源时旧授权不能复活。
      for (const entry of Object.values(file.projects)) {
        const overrides: AgentMcpServerOverrides = {}
        const policies: AgentMcpToolPolicies = {}
        for (const old of previous.mcpServers) {
          const current = servers.find((s) => s.id === old.id)
          if (!current) continue
          const override = entry.mcpServerOverrides?.[old.name]
          const sameConfig = buildAgentMcpServerConfigSignature(current) === buildAgentMcpServerConfigSignature(old)
          const sameScope = JSON.stringify(old.projectPaths) === JSON.stringify(current.projectPaths)
          if (override && sameScope && (sameConfig || !override.enabled)) overrides[current.name] = override
          const prefix = 'mcp__' + old.name + '__'
          for (const [key, value] of Object.entries(entry.mcpToolPolicies ?? {})) {
            if ((sameConfig || value === 'deny') && key.startsWith(prefix))
              policies['mcp__' + current.name + '__' + key.slice(prefix.length)] = value
          }
        }
        entry.mcpServerOverrides = overrides
        entry.mcpToolPolicies = policies
        delete entry.mcpServers
      }
      file.mcpSecrets = secrets
      file.globalMcpServers = servers
      file.globalMcpServerProbeCache = filterMcpProbeCache(file.globalMcpServerProbeCache, servers)
      this.writeFile(file)
      return { ok: true, settings: this.globalView(file) }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '保存全局 MCP 设置失败' }
    }
  }

  /** 仅主进程使用。按保存的身份与版本重新取值，不能执行 renderer 自带的命令。 */
  private findServer(file: AgentModeSettingsFile, ref: Pick<AgentMcpServerConfig, 'id' | 'name' | 'configSignature'>) {
    const server = resolveGlobalMcpServers(file).find((s) => s.id === ref.id && s.name === ref.name)
    if (!server?.id || server.configSignature !== ref.configSignature) throw new Error('工具已更改，请重新打开设置。')
    return { server, id: server.id, secrets: file.mcpSecrets?.[server.id] }
  }

  getMcpConnection(ref: AgentMcpServerConfig) {
    const { server, secrets } = this.findServer(this.readFile(), ref)
    return materializeMcp(server, secrets, this.vault)
  }

  getMcpGrant<T>(ref: AgentMcpServerConfig) {
    const { secrets } = this.findServer(this.readFile(), ref)
    return secrets?.oauth ? unseal<T>(this.vault, secrets.oauth) : undefined
  }

  setMcpGrant(ref: AgentMcpServerConfig, grant: unknown | undefined, refresh = false) {
    const file = this.readFile()
    const { server, id, secrets } = this.findServer(file, ref)
    if (grant && !server.enabled) throw new Error('连接已停用。')
    if (refresh && !secrets?.oauth) throw new Error('授权已更新。')
    const entry = { ...secrets, oauth: grant ? seal(this.vault, grant) : undefined }
    file.mcpSecrets ??= {}
    file.mcpSecrets[id] = entry
    const item = file.globalMcpServers!.find((s) => s.id === id)!
    item.signedIn = !!grant
    item.requiresLogin = true
    if (!grant) item.enabled = false
    if (refresh) {
      this.writeFile(file)
      return server
    }
    item.credentialVersion = randomUUID()
    if (file.globalMcpServerProbeCache) delete file.globalMcpServerProbeCache[server.name]
    for (const project of Object.values(file.projects)) {
      // 重新登录可能切换了账号。移除临时扩大的项目范围和自动放行，保留明确停用和拒绝。
      if (project.mcpServerOverrides?.[server.name]?.enabled) delete project.mcpServerOverrides[server.name]
      for (const [key, policy] of Object.entries(project.mcpToolPolicies ?? {})) {
        if (key.startsWith('mcp__' + server.name + '__') && policy === 'allow') delete project.mcpToolPolicies![key]
      }
    }
    this.writeFile(file)
    return this.globalView(file).mcpServers.find((s) => s.id === id)!
  }

  async resolveForRuntime(rootPath: string): Promise<AgentModeProjectSettings> {
    const result = await this.resolve(rootPath)
    if (!result.mcpServers.some((s) => s.enabled)) return result
    const file = this.readFile()
    result.mcpServers = result.mcpServers.map((view) => {
      if (!view.enabled) return view
      const { server, secrets } = this.findServer(file, view)
      if (
        !server.enabled ||
        !applyProjectMcpOverrides(
          [server],
          file.projects[resolveWorkspacePath(rootPath)]?.mcpServerOverrides ?? {},
          resolveWorkspacePath(rootPath),
        )[0]?.enabled
      )
        return { ...view, enabled: false }
      try {
        return materializeMcp(server, secrets, this.vault)
      } catch {
        return { ...view, enabled: false, authFailed: true }
      }
    })
    return result
  }

  async saveGlobalMcpProbeSnapshot(snapshot: AgentMcpServerProbeSnapshot): Promise<AgentMcpGlobalSettingsResult> {
    try {
      const file = this.readFile()
      const globalServers = resolveGlobalMcpServers(file)
      const matchingServer = globalServers.find((server) => server.name === snapshot.serverName)
      const nextCache = filterMcpProbeCache(file.globalMcpServerProbeCache, globalServers)
      if (matchingServer?.enabled && snapshot.configSignature === buildAgentMcpServerConfigSignature(matchingServer)) {
        const normalizedSnapshot = normalizeMcpProbeSnapshot(snapshot)
        if (normalizedSnapshot) nextCache[snapshot.serverName] = normalizedSnapshot
      }
      file.globalMcpServerProbeCache = nextCache
      this.writeFile(file)
      return {
        ok: true,
        settings: {
          mcpServers: globalServers,
          mcpServerProbeCache: resolveGlobalMcpProbeCache(file, globalServers),
        },
      }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : '保存 MCP 测试结果失败',
      }
    }
  }

  async getGlobalWebSearchSettings(): Promise<AgentWebSearchSettingsResult> {
    try {
      return { ok: true, settings: normalizeWebSearchSettings(this.readFile(true).globalWebSearchSettings) }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : '无法读取全局搜索设置',
      }
    }
  }

  async saveGlobalWebSearchSettings(payload: unknown): Promise<AgentWebSearchSettingsResult> {
    try {
      const file = this.readFile()
      file.globalWebSearchSettings = normalizeWebSearchSettings(payload)
      this.writeFile(file)
      return { ok: true, settings: file.globalWebSearchSettings }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : '保存全局搜索设置失败',
      }
    }
  }

  async saveSettings(
    rootPath: string,
    payload: AgentModeSettingsPatch,
  ): Promise<AgentModeSettingsResult> {
    if (Object.prototype.hasOwnProperty.call(payload, 'expectedMcpVersion')) {
      return this.save(rootPath, {}, payload)
    }
    return this.save(rootPath, {
      ...(typeof payload.user === 'string' ? { user: payload.user } : {}),
      ...(typeof payload.identity === 'string' ? { identity: payload.identity } : {}),
      ...(Object.prototype.hasOwnProperty.call(payload, 'projectModelPick') ? { projectModelPick: normalizeModelPick(payload.projectModelPick) } : {}),
      ...(payload.skillModelOverrides ? { skillModelOverrides: normalizeSkillModelOverrides(payload.skillModelOverrides) } : {}),
      ...(Object.prototype.hasOwnProperty.call(payload, 'mcpServers') ? { mcpServerOverrides: projectOverridesFromLegacyServers(payload.mcpServers) } : {}),
      ...(Object.prototype.hasOwnProperty.call(payload, 'mcpServerOverrides')
        ? { mcpServerOverrides: normalizeMcpServerOverrides(payload.mcpServerOverrides) }
        : {}),
      ...(Object.prototype.hasOwnProperty.call(payload, 'mcpToolPolicies') ? { mcpToolPolicies: normalizeMcpToolPolicies(payload.mcpToolPolicies) } : {}),
    }, undefined, payload.expectedMcpRevision)
  }

  // 预览只需模式标记和本次操作的凭据。避免读取 USER/IDENTITY 或因 MCP 迁移产生写入。
  readModeState(rootPath: string) {
    const entry = this.readFile(true, true).projects[resolveWorkspacePath(rootPath)]
    return { enabled: !!entry?.enabled, todoEnabled: !!entry?.todoEnabled, receipt: entry?.scaffold }
  }

  // 标记与凭据同一次原子替换，不能由 renderer 的普通设置补丁提供。
  saveModeState(rootPath: string, enabled: boolean, scaffold?: AgentModeReceipt) {
    const root = resolveWorkspacePath(rootPath)
    const file = this.readFile()
    file.projects[root] = { ...file.projects[root], enabled, scaffold }
    this.writeFile(file)
  }

  async saveState(
    rootPath: string,
    payload: Partial<Pick<AgentModeProjectSettings, 'enabled' | 'todoEnabled'>>,
  ): Promise<AgentModeSettingsResult> {
    return this.save(rootPath, payload)
  }

  private async save(
    rootPath: string,
    partial: StoredAgentModeSettings,
    approvedSwitch?: AgentModeSettingsPatch,
    expectedRevision?: string,
  ): Promise<AgentModeSettingsResult> {
    const root = resolveWorkspacePath(rootPath)
    try {
      const file = this.readFile()
      const current = file.projects[root] ?? {}
      if (
        expectedRevision !== undefined &&
        expectedRevision !== projectMcpRevision(resolveGlobalMcpServers(file), current, root)
      )
        return { ok: false, rootPath: root, code: 'mcp_changed', message: '工具配置已更改，请重新打开项目设置后再试。' }
      if (partial.mcpServerOverrides) {
        // Hidden connections have no switch on the project page. A save must preserve their exceptions.
        for (const server of resolveGlobalMcpServers(file)) {
          const previous = current.mcpServerOverrides?.[server.name]
          if (!server.enabled && previous) partial.mcpServerOverrides[server.name] = previous
        }
      }
      // Compare and merge against the same read, without yielding before writeFileSync.
      if (approvedSwitch) {
        const settings = projectMcpSettings(resolveGlobalMcpServers(file), current, root)
        const overrides = applyApprovedMcpSwitch(root, settings, approvedSwitch)
        if (!overrides)
          return { ok: false, rootPath: root, code: 'mcp_changed', message: '服务配置已变化，请重新核对。' }
        partial = { mcpServerOverrides: overrides }
      }
      const next: StoredAgentModeSettings = {
        ...current,
        ...partial,
      }
      file.projects[root] = next
      this.writeFile(file)
      return { ok: true, rootPath: root, settings: await this.resolve(root) }
    } catch (error) {
      return {
        ok: false,
        rootPath: root,
        message: error instanceof Error ? error.message : '保存 Agent 模式设置失败',
      }
    }
  }

  private writeFile(file: AgentModeSettingsFile) {
    mkdirSync(path.dirname(this.filePath), { recursive: true })
    const temporary = this.filePath + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(temporary, JSON.stringify(file, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
      renameSync(temporary, this.filePath)
    } catch {
      try {
        unlinkSync(temporary)
      } catch {
        /* 文件尚未创建 */
      }
      throw new Error('无法保存设置，请检查目录权限与磁盘空间。')
    }
  }

  private readFile(readOnlyWithoutLockedMcp = false, skipMigration = false): AgentModeSettingsFile {
    if (!existsSync(this.filePath)) return { projects: {} }
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as unknown
      if (!raw || typeof raw !== 'object') return { projects: {} }
      const globalMcpServers = normalizeMcpServers((raw as Record<string, unknown>).globalMcpServers)
      const globalMcpServerProbeCache = normalizeMcpProbeCache(
        (raw as Record<string, unknown>).globalMcpServerProbeCache,
      )
      const globalWebSearchSettings = normalizeWebSearchSettings(
        (raw as Record<string, unknown>).globalWebSearchSettings,
      )
      const projectsRaw = (raw as Record<string, unknown>).projects ?? {}
      const mcpSecrets = (raw as AgentModeSettingsFile).mcpSecrets ?? {}
      const projects: Record<string, StoredAgentModeSettings> = {}
      for (const [key, value] of Object.entries(projectsRaw)) {
        if (!value || typeof value !== 'object') continue
        const entry = value as Record<string, unknown>
        projects[resolveWorkspacePath(key)] = {
          scaffold: entry.scaffold as AgentModeReceipt | undefined,
          enabled: entry.enabled === true,
          todoEnabled: entry.todoEnabled === true,
          user: typeof entry.user === 'string' ? entry.user : undefined,
          identity: typeof entry.identity === 'string' ? entry.identity : undefined,
          projectModelPick: normalizeModelPick(entry.projectModelPick),
          skillModelOverrides: normalizeSkillModelOverrides(entry.skillModelOverrides),
          mcpServers: Array.isArray(entry.mcpServers) ? normalizeMcpServers(entry.mcpServers) : undefined,
          mcpServerOverrides: normalizeMcpServerOverrides(
            entry.mcpServerOverrides ?? projectOverridesFromLegacyServers(entry.mcpServers),
          ),
          mcpToolPolicies: normalizeMcpToolPolicies(entry.mcpToolPolicies),
        }
      }
      const file = { globalMcpServers, globalMcpServerProbeCache, globalWebSearchSettings, projects, mcpSecrets }
      if (skipMigration) return file
      // 首次读取旧版时原子迁移。旧签名含明文，不能把旧快照带入新版本。
      if (
        globalMcpServers.some((s) => !s.id || (s.enabled && needsMcpRepair(s))) ||
        Object.values(projects).some((p) => p.mcpServers?.length) ||
        Object.values(globalMcpServerProbeCache).some((p) => !/^[a-f0-9]{64}$/.test(p.configSignature))
      ) {
        try {
          file.globalMcpServers = migrateMcpDefinitions(file).map((server) => {
            if (needsMcpRepair(server)) server.enabled = false
            if (server.id) return server
            const next = secureMcp(server, undefined, undefined, this.vault)
            if (next.secrets.fields) file.mcpSecrets[next.server.id!] = next.secrets
            return next.server
          })
        } catch (error) {
          // 旧版文件只在成功封存后替换。系统锁定时其他功能仍可读取非 MCP 的设置。
          if (!readOnlyWithoutLockedMcp) throw error
          for (const entry of Object.values(projects)) delete entry.mcpServers
          return { projects, globalWebSearchSettings }
        }
        for (const entry of Object.values(projects)) delete entry.mcpServers
        file.globalMcpServerProbeCache = filterMcpProbeCache(globalMcpServerProbeCache, file.globalMcpServers)
        this.writeFile(file)
      }
      return file
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('系统钥匙串')) throw error
      throw new Error('无法读取设置，已保留原文件。请检查配置和文件权限。')
    }
  }
}

export function normalizeAgentMcpServers(value: unknown): AgentMcpServerConfig[] {
  return normalizeMcpServers(value)
}

type ProjectMcpSettings = Pick<AgentModeProjectSettings, 'mcpServers' | 'mcpServerOverrides' | 'mcpToolPolicies'>

function projectMcpRevision(servers: AgentMcpServerConfig[], stored: StoredAgentModeSettings, root: string) {
  return createHash('sha256')
    .update(JSON.stringify([root, servers, stored.mcpServerOverrides ?? {}, stored.mcpToolPolicies ?? {}]))
    .digest('hex')
}

function projectMcpSettings(
  globalServers: AgentMcpServerConfig[],
  stored: StoredAgentModeSettings,
  root: string,
): ProjectMcpSettings {
  const overrides = normalizeMcpServerOverrides(
    stored.mcpServerOverrides ?? projectOverridesFromLegacyServers(stored.mcpServers),
  )
  return {
    mcpServers: applyProjectMcpOverrides(globalServers, overrides, root),
    mcpServerOverrides: overrides,
    mcpToolPolicies: stored.mcpToolPolicies ?? {},
  }
}

// Do not copy private command arguments, environment variables or headers into a voice confirmation.
export function buildAgentMcpApprovalVersions(root: string, settings: ProjectMcpSettings): Record<string, string> {
  const policies = Object.entries(settings.mcpToolPolicies)
  return Object.fromEntries(settings.mcpServers.map((server) => {
    const version = createHash('sha256').update(JSON.stringify([
      root, server.name, server.enabled, server.alwaysLoad, buildAgentMcpServerConfigSignature(server),
      settings.mcpServerOverrides[server.name]?.enabled,
      policies.filter(([key]) => key.startsWith(`mcp__${server.name}__`)).sort(),
    ])).digest('hex')
    return [server.name, version]
  }))
}

export function applyApprovedMcpSwitch(root: string, settings: ProjectMcpSettings, patch: AgentModeSettingsPatch) {
  const entries = Object.entries(patch.mcpServerOverrides ?? {})
  if (entries.length !== 1 || !patch.expectedMcpVersion) return
  const [[name, change]] = entries
  if (typeof change?.enabled !== 'boolean' || buildAgentMcpApprovalVersions(root, settings)[name] !== patch.expectedMcpVersion) return
  return { ...settings.mcpServerOverrides, [name]: { enabled: change.enabled } }
}

export function buildAgentMcpServerConfigSignature(server: AgentMcpServerConfig): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        id: server.id,
        credentialVersion: server.credentialVersion,
        requiresLogin: server.requiresLogin,
        transport: normalizeMcpTransport(server.transport),
        command: server.command.trim(),
        args: normalizeStringArray(server.args),
        env: normalizeStringRecord(server.env),
        cwd: server.cwd.trim(),
        url: server.url.trim(),
        headers: normalizeStringRecord(server.headers),
      }),
    )
    .digest('hex')
}

export function getDefaultWebSearchSettings(): AgentWebSearchSettings {
  return {
    mode: 'native',
    provider: 'duckduckgo',
    braveApiKey: '',
    tavilyApiKey: '',
    braveApiKeys: [],
    tavilyApiKeys: [],
  }
}

async function readOptionalText(filePath: string): Promise<string> {
  try {
    return await fs.readFile(filePath, 'utf8')
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return ''
    throw error
  }
}

function resolveWorkspacePath(rawPath: string): string {
  const trimmed = rawPath.trim()
  if (trimmed.startsWith('~/')) return path.resolve(path.join(os.homedir(), trimmed.slice(2)))
  return path.resolve(trimmed)
}

function normalizeModelPick(value: unknown): ChatModelPick | undefined {
  if (!value || typeof value !== 'object') return undefined
  const pick = value as Record<string, unknown>
  const rawBackendId = typeof pick.backendId === 'string' ? pick.backendId.trim() : ''
  const providerId = typeof pick.providerId === 'string' ? pick.providerId.trim() : ''
  const anthropicModel = typeof pick.anthropicModel === 'string' ? pick.anthropicModel.trim() : ''
  if (!providerId || !anthropicModel) return undefined
  return rawBackendId && rawBackendId !== 'claude-code'
    ? { backendId: rawBackendId, providerId, anthropicModel, ...effortField(pick.reasoningEffort) }
    : { providerId, anthropicModel, ...effortField(pick.reasoningEffort) }
}

function normalizeSkillModelOverrides(value: unknown): Record<string, ChatModelPick> {
  if (!value || typeof value !== 'object') return {}
  const out: Record<string, ChatModelPick> = {}
  for (const [pathKey, rawPick] of Object.entries(value as Record<string, unknown>)) {
    if (!pathKey.trim() || !rawPick || typeof rawPick !== 'object') continue
    const modelPick = normalizeModelPick(rawPick)
    if (modelPick) out[pathKey] = modelPick
  }
  return out
}

function normalizeMcpServers(value: unknown): AgentMcpServerConfig[] {
  if (!Array.isArray(value)) return []
  const out: AgentMcpServerConfig[] = []
  const usedNames = new Set<string>()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const rawName = typeof item.name === 'string' ? item.name.trim() : ''
    const name = uniqueMcpServerName(rawName || 'mcp-server', usedNames)
    const transport = normalizeMcpTransport(item.transport)
    out.push({
      name,
      ...(typeof item.id === 'string' && /^[a-f0-9-]{36}$/.test(item.id) ? { id: item.id } : {}),
      ...(typeof item.credentialVersion === 'string' ? { credentialVersion: item.credentialVersion } : {}),
      signedIn: item.signedIn === true,
      ...(item.requiresLogin === true && transport !== 'stdio' ? { requiresLogin: true } : {}),
      ...(Array.isArray(item.projectPaths)
        ? { projectPaths: [...new Set(normalizeStringArray(item.projectPaths).map(resolveWorkspacePath))] }
        : {}),
      enabled: item.enabled !== false,
      transport,
      command: typeof item.command === 'string' ? item.command.trim() : '',
      args: normalizeStringArray(item.args),
      env: normalizeStringRecord(item.env),
      cwd: typeof item.cwd === 'string' ? item.cwd.trim() : '',
      url: typeof item.url === 'string' ? item.url.trim() : '',
      headers: normalizeStringRecord(item.headers),
      alwaysLoad: item.alwaysLoad === true,
    })
  }
  return out
}

// 旧版项目可各自定义同名服务。迁移时先按来源区分，再分配全局名，不能仅按名称取首项。
function migrateMcpDefinitions(file: AgentModeSettingsFile): AgentMcpServerConfig[] {
  const result = normalizeMcpServers(file.globalMcpServers)
  const groups = new Map<string, Map<string, AgentMcpServerConfig>>()
  const reserved = new Set(result.map((server) => server.name))
  const used = new Set(reserved)
  const identity = (s: AgentMcpServerConfig) =>
    buildAgentMcpServerConfigSignature({ ...s, id: undefined, credentialVersion: undefined })
  for (const server of result) groups.set(server.name, new Map([[identity(server), server]]))
  for (const entry of Object.values(file.projects))
    for (const server of entry.mcpServers ?? []) reserved.add(server.name)
  for (const [root, entry] of Object.entries(file.projects)) {
    for (const server of entry.mcpServers ?? []) {
      const original = server.name
      const sources = groups.get(original) ?? new Map<string, AgentMcpServerConfig>()
      groups.set(original, sources)
      const key = identity(server)
      let destination = sources.get(key)
      if (!destination) {
        let name = original
        for (let suffix = 2; used.has(name); suffix++) {
          const tail = '-' + suffix
          name = original.slice(0, 64 - tail.length) + tail
          if (reserved.has(name)) used.add(name)
        }
        used.add(name)
        destination = {
          ...server,
          id: undefined,
          credentialVersion: undefined,
          signedIn: false,
          name,
          projectPaths: [],
          enabled: false,
        }
        sources.set(key, destination)
        result.push(destination)
      }
      const overrides = (entry.mcpServerOverrides ??= {})
      const enabled = overrides[original]?.enabled ?? server.enabled
      if (destination.name !== original) {
        overrides[original] = { enabled: false }
        const prefix = 'mcp__' + original + '__'
        for (const [tool, rule] of Object.entries(entry.mcpToolPolicies ?? {})) {
          if (!tool.startsWith(prefix)) continue
          delete entry.mcpToolPolicies![tool]
          entry.mcpToolPolicies!['mcp__' + destination.name + '__' + tool.slice(prefix.length)] = rule
        }
      }
      if (!file.globalMcpServers?.some((s) => s.name === destination.name)) {
        if (enabled) {
          destination.enabled = true
          destination.projectPaths!.push(root)
        }
      }
      overrides[destination.name] = { enabled }
    }
  }
  return result
}

function resolveGlobalMcpServers(file: AgentModeSettingsFile): AgentMcpServerConfig[] {
  return normalizeMcpServers(file.globalMcpServers).map((server) => ({
    ...server,
    configSignature: buildAgentMcpServerConfigSignature(server),
  }))
}

function resolveGlobalMcpProbeCache(
  file: AgentModeSettingsFile,
  globalServers: AgentMcpServerConfig[],
): AgentMcpServerProbeCache {
  return filterMcpProbeCache(file.globalMcpServerProbeCache, globalServers)
}

function filterMcpProbeCache(
  cache: AgentMcpServerProbeCache | undefined,
  globalServers: AgentMcpServerConfig[],
): AgentMcpServerProbeCache {
  const normalizedCache = normalizeMcpProbeCache(cache)
  const out: AgentMcpServerProbeCache = {}
  for (const server of globalServers) {
    const snapshot = normalizedCache[server.name]
    if (!snapshot) continue
    if (snapshot.configSignature !== buildAgentMcpServerConfigSignature(server)) continue
    out[server.name] = snapshot
  }
  return out
}

function applyProjectMcpOverrides(
  globalServers: AgentMcpServerConfig[],
  overrides: AgentMcpServerOverrides,
  root: string,
): AgentMcpServerConfig[] {
  return globalServers
    .filter((server) => server.enabled)
    .map((server) => ({
      ...server,
      enabled: overrides[server.name]?.enabled ?? (server.projectPaths?.includes(root) ?? true),
    }))
}

function projectOverridesFromLegacyServers(value: unknown): AgentMcpServerOverrides {
  const out: AgentMcpServerOverrides = {}
  for (const server of normalizeMcpServers(value)) {
    out[server.name] = { enabled: server.enabled !== false }
  }
  return out
}

function normalizeMcpServerOverrides(value: unknown): AgentMcpServerOverrides {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: AgentMcpServerOverrides = {}
  for (const [rawName, rawConfig] of Object.entries(value as Record<string, unknown>)) {
    const name = rawName.trim()
    if (!name) continue
    if (typeof rawConfig === 'boolean') {
      out[name] = { enabled: rawConfig }
      continue
    }
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) continue
    out[name] = { enabled: (rawConfig as Record<string, unknown>).enabled !== false }
  }
  return out
}

function normalizeMcpTransport(value: unknown): AgentMcpServerTransport {
  if (value === 'http' || value === 'sse') return value
  return 'stdio'
}

function normalizeMcpToolPolicies(value: unknown): AgentMcpToolPolicies {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: AgentMcpToolPolicies = {}
  for (const [toolName, rawPolicy] of Object.entries(value as Record<string, unknown>)) {
    const name = toolName.trim()
    if (!name) continue
    const policy = normalizeMcpToolPolicy(rawPolicy)
    if (policy) out[name] = policy
  }
  return out
}

function normalizeMcpToolPolicy(value: unknown): AgentMcpToolPolicy | undefined {
  if (value === 'allow' || value === 'deny' || value === 'ask') return value
  return undefined
}

function normalizeMcpProbeCache(value: unknown): AgentMcpServerProbeCache {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: AgentMcpServerProbeCache = {}
  for (const [rawName, rawSnapshot] of Object.entries(value as Record<string, unknown>)) {
    const snapshot = normalizeMcpProbeSnapshot(rawSnapshot)
    if (!snapshot) continue
    const name = rawName.trim() || snapshot.serverName
    if (!name || snapshot.serverName !== name) continue
    out[name] = snapshot
  }
  return out
}

function normalizeMcpProbeSnapshot(value: unknown): AgentMcpServerProbeSnapshot | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const serverName = typeof record.serverName === 'string' ? record.serverName.trim() : ''
  const status = normalizeMcpProbeStatus(record.status)
  const checkedAt = typeof record.checkedAt === 'string' ? record.checkedAt.trim() : ''
  const configSignature = typeof record.configSignature === 'string' ? record.configSignature : ''
  if (!serverName || !status || !checkedAt || !configSignature) return undefined
  const snapshot: AgentMcpServerProbeSnapshot = {
    serverName,
    status,
    checkedAt,
    configSignature,
    tools: normalizeMcpToolDescriptors(record.tools),
  }
  if (typeof record.issue === 'string') snapshot.issue = record.issue as AgentMcpServerProbeSnapshot['issue']
  if (record.serverInfo && typeof record.serverInfo === 'object' && !Array.isArray(record.serverInfo)) {
    const serverInfo = record.serverInfo as Record<string, unknown>
    const name = typeof serverInfo.name === 'string' ? serverInfo.name.trim() : ''
    const version = typeof serverInfo.version === 'string' ? serverInfo.version.trim() : ''
    if (name) snapshot.serverInfo = { name, ...(version ? { version } : {}) }
  }
  if (typeof record.error === 'string' && record.error.trim()) snapshot.error = record.error.trim().slice(0, 1000)
  return snapshot
}

function normalizeMcpProbeStatus(value: unknown): AgentMcpServerProbeSnapshot['status'] | undefined {
  if (value === 'connected' || value === 'failed' || value === 'needs-auth' || value === 'pending' || value === 'disabled') return value
  return undefined
}

function normalizeMcpToolDescriptors(value: unknown): AgentMcpToolDescriptor[] {
  if (!Array.isArray(value)) return []
  const output: AgentMcpToolDescriptor[] = []
  const seen = new Set<string>()
  for (const rawTool of value) {
    if (!rawTool || typeof rawTool !== 'object' || Array.isArray(rawTool)) continue
    const tool = rawTool as Record<string, unknown>
    const name = typeof tool.name === 'string' ? tool.name.trim() : ''
    if (!name || seen.has(name)) continue
    seen.add(name)
    const descriptor: AgentMcpToolDescriptor = { name }
    if (typeof tool.description === 'string' && tool.description.trim()) {
      descriptor.description = tool.description.trim().slice(0, 1000)
    }
    if (tool.annotations && typeof tool.annotations === 'object' && !Array.isArray(tool.annotations)) {
      const annotations = tool.annotations as Record<string, unknown>
      descriptor.annotations = {
        ...(typeof annotations.readOnly === 'boolean' ? { readOnly: annotations.readOnly } : {}),
        ...(typeof annotations.destructive === 'boolean' ? { destructive: annotations.destructive } : {}),
        ...(typeof annotations.openWorld === 'boolean' ? { openWorld: annotations.openWorld } : {}),
      }
    }
    output.push(descriptor)
  }
  return output
}

export function normalizeWebSearchSettings(value: unknown): AgentWebSearchSettings {
  const defaults = getDefaultWebSearchSettings()
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults
  const record = value as Record<string, unknown>
  const braveApiKeys = normalizeApiKeyPool(record.braveApiKeys, record.braveApiKey)
  const tavilyApiKeys = normalizeApiKeyPool(record.tavilyApiKeys, record.tavilyApiKey)
  return {
    mode: record.mode === 'agentos' ? 'agentos' : 'native',
    provider: normalizeWebSearchProvider(record.provider),
    braveApiKey: braveApiKeys[0] ?? '',
    tavilyApiKey: tavilyApiKeys[0] ?? '',
    braveApiKeys,
    tavilyApiKeys,
  }
}

function normalizeApiKeyPool(poolValue: unknown, legacyValue: unknown): string[] {
  const source = Array.isArray(poolValue) ? poolValue : typeof legacyValue === 'string' ? [legacyValue] : []
  return source.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
}

function normalizeWebSearchProvider(value: unknown): AgentWebSearchProviderId {
  if (value === 'brave' || value === 'tavily' || value === 'duckduckgo') return value
  if (value === 'duckduckgo-instant') return 'duckduckgo'
  return 'duckduckgo'
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
}

function normalizeStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [rawKey, rawValue] of Object.entries(value as Record<string, unknown>)) {
    const key = rawKey.trim()
    if (!key || typeof rawValue !== 'string') continue
    out[key] = rawValue.trim()
  }
  return out
}

function uniqueMcpServerName(rawName: string, usedNames: Set<string>): string {
  const base = rawName.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64) || 'mcp-server'
  let name = base
  let suffix = 2
  while (usedNames.has(name)) {
    name = `${base}-${suffix}`
    suffix += 1
  }
  usedNames.add(name)
  return name
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === 'object' && error !== null && 'code' in error
}
