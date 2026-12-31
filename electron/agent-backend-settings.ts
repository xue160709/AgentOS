/**
 * CLI Agent 后端配置持久化与可用性探测服务。
 * Independent persistence (`userData/agent-backend-settings.json`) and availability probe
 * for the four local CLI tools.
 */

import os from 'node:os'
import { cleanEffortCatalog, type EffortCatalog } from '../src/reasoning-effort'
import { cliUsage } from './cli-tools/usage'
import { ClaudeCliSession, ClaudeCodeVersionError } from './agent-backends/claude-code/session'
import { initializeCli } from './agent-backends/cli-handshake'
import { StdioJsonRpcClient } from './agent-backends/stdio-jsonrpc'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  CLI_AGENT_BACKEND_IDS,
  type CliAgentBackendConfig,
  type CliAgentBackendId,
  type CliAgentBackendSettings,
  type CliAgentBackendTestPayload,
  type CliAgentBackendTestResult,
} from '../src/claude-chat-types'
import { collectCliBackendModels } from '../src/model-pick'
import { cliInvocation, buildCliExecutableEnv, resolveCliExecutablePath } from './agent-backends/cli-env'

const execFileAsync = promisify(execFile)

export const AGENT_BACKEND_SETTINGS_FILENAME = 'agent-backend-settings.json'

export const CLI_BACKEND_BINARY_NAMES: Record<CliAgentBackendId, string> = {
  'claude-code': 'claude',
  codex: 'codex',
  antigravity: 'agy',
  'deepseek-harness': 'dsh',
}

export function createDefaultCliAgentBackendSettings(): CliAgentBackendSettings {
  return {
    version: 1,
    backends: {
      // 未配置的工具可在本机发现后使用。显式停用由 normalize 保留，安装和账号状态独立检查。
      'claude-code': { enabled: true, executablePath: '', defaultModel: 'sonnet', models: ['sonnet', 'opus', 'haiku'] },
      codex: {
        enabled: true,
        executablePath: '',
        defaultModel: 'gpt-5.4',
        models: ['gpt-5.4', 'gpt-5.3-codex', 'o3'],
        extraArgs: [],
      },
      antigravity: {
        enabled: true,
        executablePath: '',
        defaultModel: 'gemini-4-neon-high',
        models: ['gemini-4-neon-high', 'gemini-4-carbon-medium'],
        extraArgs: [],
      },
      'deepseek-harness': {
        enabled: true,
        executablePath: '',
        defaultModel: 'deepseek-flash',
        models: ['deepseek-flash', 'deepseek-v4-pro'],
        extraArgs: [],
        profile: 'sdk',
      },
    },
  }
}

// A damaged/unreadable settings file may contain explicit opt-outs. Discovery
// defaults apply to a fresh install only, never to a failed read.
function unavailableCliSettings() {
  const settings = createDefaultCliAgentBackendSettings()
  for (const id of CLI_AGENT_BACKEND_IDS) settings.backends[id].enabled = false
  return settings
}

let effortCache: { file: string; mtime: number; names:string[]; value: EffortCatalog } | undefined

const discovered = new Map<CliAgentBackendId,{path:string;names:string[]}>()
function publicNames(values:unknown[]) {
  return [...new Set(values.filter((name):name is string => typeof name==='string' &&
    /^[a-z0-9][a-z0-9._:/-]{0,127}$/i.test(name) && !/^sk-/i.test(name)))].slice(0,256)
}
export function updateDiscoveredModels(id:CliAgentBackendId, path:string, models?:string[]) {
  if(id!=='codex' && id!=='antigravity') return false
  const previous=discovered.get(id)
  const names=publicNames(models??[])
  if(!names.length) return discovered.delete(id)
  if(previous?.path===path && JSON.stringify(previous.names)===JSON.stringify(names)) return false
  discovered.set(id,{path,names})
  return true
}
// Codex 本地目录可用于离线选择，不据此推断已登录。

function codexEfforts(config: CliAgentBackendConfig) {
  const file = path.join(process.env.CODEX_HOME || path.join(os.homedir(),'.codex'),'models_cache.json')
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > 12 * 1024 * 1024) return
    if (!effortCache || effortCache.file !== file || effortCache.mtime !== stat.mtimeMs) {
      const { models } = JSON.parse(fs.readFileSync(file,'utf8'))
      if (!Array.isArray(models)) return
      const rows = models.filter(m=>typeof m?.slug === 'string' && Array.isArray(m.supported_reasoning_levels))
        .map(m=>[m.slug,m.supported_reasoning_levels.map((item:{effort?:string})=>item?.effort)])
      const names=publicNames(models.filter(m=>m?.visibility==='list' && !m.hidden).map(m=>m.slug))
      effortCache = {file,mtime:stat.mtimeMs,names,value:cleanEffortCatalog(Object.fromEntries(rows)) ?? {}}
    }
    config.discoveredModels ??= effortCache.names
    const catalog = effortCache.value
    return Object.fromEntries([config.defaultModel,...config.models,...(config.discoveredModels??[])].filter(m=>Object.hasOwn(catalog,m)).map(m=>[m,catalog[m]]))
  } catch { return undefined }
}

/** 只查找现有文件，不启动工具或探测登录。持久化时 normalize 会去掉安装信息。 */
export function withCliInstallationStatus(
  settings: CliAgentBackendSettings,
  tools?: Pick<import('./cli-tools/manager').CliToolManager, 'nativeModelIssue' | 'nativeAccount'>,
): CliAgentBackendSettings {
  const result = cloneSettings(settings)
  for (const id of CLI_AGENT_BACKEND_IDS) {
    const config = result.backends[id]
    const resolved=resolveCliExecutablePath(CLI_BACKEND_BINARY_NAMES[id], config.executablePath)
    config.installed=resolved.found
    delete config.nativeIssue
    const issue = config.enabled && resolved.found && resolved.path && tools?.nativeModelIssue(id, resolved.path)
    if (!resolved.found && config.executablePath.trim()) config.nativeIssue = 'path'
    else if (issue) config.nativeIssue = issue
    delete config.nativeAccount
    const account = config.enabled && resolved.found && resolved.path && tools?.nativeAccount(id, resolved.path)
    if (account) config.nativeAccount = account
    else if (tools && config.enabled && resolved.found && !issue) config.nativeAccount = 'unknown'
    const live=discovered.get(id)
    if(resolved.found && live && live.path===resolved.path) config.discoveredModels=[...live.names]
    if (config.installed && id === 'codex') {
      const catalog = codexEfforts(config)
      if (catalog && Object.keys(catalog).length) config.reasoningEfforts = catalog
    }
  }
  return result
}

export function normalizeCliAgentBackendSettings(raw: unknown): CliAgentBackendSettings {
  const defaults = createDefaultCliAgentBackendSettings()
  if (!raw || typeof raw !== 'object') return defaults
  const record = raw as Record<string, unknown>
  const rawBackends =
    record.backends && typeof record.backends === 'object'
      ? (record.backends as Record<string, unknown>)
      : {}

  const backends = {} as Record<CliAgentBackendId, CliAgentBackendConfig>
  for (const id of CLI_AGENT_BACKEND_IDS) {
    const def = defaults.backends[id]
    const entry = rawBackends[id]
    if (!entry || typeof entry !== 'object') {
      backends[id] = { ...def, models: [...def.models], extraArgs: [...(def.extraArgs ?? [])] }
      continue
    }
    const item = entry as Record<string, unknown>
    const enabled = typeof item.enabled === 'boolean' ? item.enabled : def.enabled
    const executablePath = typeof item.executablePath === 'string' ? item.executablePath.trim() : ''
    const rawModels = Array.isArray(item.models)
      ? item.models.filter((m): m is string => typeof m === 'string').map((m) => m.trim()).filter(Boolean)
      : [...def.models]
    const defaultModelRaw = typeof item.defaultModel === 'string' ? item.defaultModel.trim() : ''
    const normalizedModels = collectCliBackendModels(defaultModelRaw, rawModels)
    const defaultModel = defaultModelRaw || normalizedModels[0] || ''
    const extraArgs = Array.isArray(item.extraArgs)
      ? item.extraArgs.filter((a): a is string => typeof a === 'string').map((a) => a.trim()).filter(Boolean)
      : [...(def.extraArgs ?? [])]
    const profile =
      id === 'deepseek-harness'
        ? (typeof item.profile === 'string' && item.profile.trim() ? item.profile.trim() : def.profile ?? 'sdk')
        : undefined

    backends[id] = {
      enabled,
      executablePath,
      defaultModel,
      models: normalizedModels,
      extraArgs,
      ...(profile ? { profile, provider: typeof item.provider === 'string' && item.provider.trim() ? item.provider.trim() : 'deepseek-official' } : {}),
    }
  }

  return { version: 1, backends }
}

export class AgentBackendSettingsStore {
  private readonly filePath: string
  private cached: CliAgentBackendSettings | null = null

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, AGENT_BACKEND_SETTINGS_FILENAME)
  }

  getFilePath(): string {
    return this.filePath
  }

  load(options?: { forEditing?: boolean }): CliAgentBackendSettings {
    if (this.cached) return cloneSettings(this.cached)
    try {
      const rawText = fs.readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(rawText) as unknown
      this.cached = normalizeCliAgentBackendSettings(parsed)
      return cloneSettings(this.cached)
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') {
        // 临时 I/O 故障不能缓存为默认配置，否则后续自动保存会覆盖真实数据。
        if (options?.forEditing) throw error
        return unavailableCliSettings()
      }
      // AC-BACKEND-002: 损坏的 JSON 安全回退默认配置，不抛出未捕获异常
      this.cached = error instanceof SyntaxError ? unavailableCliSettings() : createDefaultCliAgentBackendSettings()
      return cloneSettings(this.cached)
    }
  }

  save(input: unknown): CliAgentBackendSettings {
    const normalized = normalizeCliAgentBackendSettings(input)
    const dir = path.dirname(this.filePath)
    fs.mkdirSync(dir, { recursive: true })
    const tmpPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`
    fs.writeFileSync(tmpPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
    fs.renameSync(tmpPath, this.filePath)
    this.cached = normalized
    return cloneSettings(normalized)
  }

  getBackendConfig(backendId: CliAgentBackendId): CliAgentBackendConfig {
    return this.load().backends[backendId]
  }

  invalidateCache(): void {
    this.cached = null
  }
}

function cloneSettings(settings: CliAgentBackendSettings): CliAgentBackendSettings {
  return structuredClone(settings)
}

/**
 * 探测单个 CLI 后端的可执行文件、版本与可选模型列表（AC-BACKEND-003）。
 */
export async function testCliBackendAvailability(
  payload: CliAgentBackendTestPayload,
  options: { listModels?:boolean; timeoutMs?: number; env?: Record<string, string | undefined> } = {},
): Promise<CliAgentBackendTestResult> {
  return cliUsage.use(payload.backendId, () => probeTool(payload, options))
}

async function probeTool(payload: CliAgentBackendTestPayload, options: {listModels?:boolean;timeoutMs?: number; env?: Record<string, string | undefined>}): Promise<CliAgentBackendTestResult> {
  const { backendId } = payload
  const binaryName = CLI_BACKEND_BINARY_NAMES[backendId]
  if (!CLI_AGENT_BACKEND_IDS.includes(backendId) || !binaryName) {
    return {
      backendId,
      available: false,
      reason: `Unsupported CLI backend: ${String(backendId)}`,
    }
  }

  const resolved = resolveCliExecutablePath(binaryName, payload.executablePath, {
    env: options.env,
  })
  if (!resolved.found || !resolved.path) {
    const targetDesc = payload.executablePath?.trim()
      ? `指定的路径不存在或不可执行：${payload.executablePath.trim()}`
      : `未在 PATH 或常见目录中找到 ${binaryName} 可执行文件，请先安装或在设置中手动指定路径。`
    return {
      backendId,
      available: false,
      reason: targetDesc,
    }
  }

  const timeoutMs = options.timeoutMs ?? 5_000
  const env = buildCliExecutableEnv(options.env ?? process.env) as NodeJS.ProcessEnv

  let version: string | undefined
  try {
    const launch = cliInvocation(resolved.path,['--version'])
    const { stdout, stderr } = await execFileAsync(launch.command, launch.args, {
      timeout: timeoutMs, killSignal: 'SIGKILL',
      env,
      windowsHide: true,
    })
    const combined = `${stdout || ''}\n${stderr || ''}`.trim()
    // CLI 的原始输出可能包含配置或登录信息，界面仅接收版本号。
    version = combined.match(/^(?:(?:cli|codex-cli|codex|claude|dsh|agy|antigravity)\s+)?v?\d+\.\d+(?:\.\d+)?(?:-[\w.-]+)?(?=$|\s)/im)?.[0]
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string }
    if (err.killed || err.signal === 'SIGTERM') {
      return {
        backendId,
        available: false,
        executablePath: resolved.path,
        reason: `${binaryName} --version 探测超时（>${timeoutMs}ms）`,
      }
    }
    return {
      backendId,
      available: false,
      executablePath: resolved.path,
      reason: '工具启动失败，请检查安装位置和权限。',
    }
  }

  if (backendId === 'claude-code') {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    const client = new ClaudeCliSession({ executable: resolved.path, cwd: process.cwd(), env,
      signal: controller.signal, intentOnly: true })
    try {
      const info = await client.ready
      if (!Array.isArray(info?.commands)) throw new Error('No CLI handshake')
      return { backendId, available: true, handshake: 'passed', version, executablePath: resolved.path }
    } catch (error) {
      const reason = error instanceof ClaudeCodeVersionError ? ClaudeCodeVersionError.hint : 'Claude Code 连接失败，请检查路径和版本。'
      return { backendId, available: false, handshake: 'failed', version, executablePath: resolved.path, reason }
    } finally {
      clearTimeout(timeout)
      await client.close()
    }
  }
  let discoveredModels: string[] | undefined
  const args = backendId === 'codex' ? ['app-server'] : backendId === 'antigravity' ? ['acp'] : ['--profile', payload.profile?.trim() || 'sdk']
  const client = new StdioJsonRpcClient({ command: resolved.path, args, env })
  try {
    await initializeCli(client, backendId, process.cwd(), {
      timeoutMs: options.timeoutMs ?? 30000, provider: payload.provider,
      model: payload.model || createDefaultCliAgentBackendSettings().backends[backendId].defaultModel,
    })
    if(backendId==='codex' && options.listModels){
      try {
        const result=await client.request<{data?:Array<{id?:string;model?:string;hidden?:boolean}>}>(
          'model/list',{includeHidden:false,limit:100},{timeoutMs:Math.min(timeoutMs,5000)})
        if(Array.isArray(result?.data)) discoveredModels=publicNames(result.data.filter(m=>m && !m.hidden).map(m=>m.model||m.id))
      } catch { /* 无网络或不支持目录时仍保留握手结果 */ }
    }
  } catch (error) {
    return { backendId, version, executablePath: resolved.path, available: false, handshake: 'failed',
      reason: '协议握手失败，请检查路径和配置后重试。' }
  } finally {
    await client.close()
  }

  // 对 Antigravity 额外尝试探测 `agy models`（Q-003 = A）
  if (backendId === 'antigravity') {
    discoveredModels = await probeAntigravityModels(resolved.path, env, timeoutMs).catch(() => undefined)
  }

  return {
    backendId,
    available: true,
    handshake: 'passed',
    executablePath: resolved.path,
    ...(version ? { version } : {}),
    ...(discoveredModels && discoveredModels.length > 0 ? { discoveredModels } : {}),
  }
}

async function probeAntigravityModels(
  executablePath: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<string[]> {
  const { stdout } = await execFileAsync(executablePath, ['models'], {
    timeout: timeoutMs, killSignal: 'SIGKILL',
    env,
    windowsHide: true,
  })
  const models: string[] = []
  const seen = new Set<string>()
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || /^fetching\s/i.test(line) || /^available\b/i.test(line) || /^model\s+/i.test(line)) continue
    // 兼容表格/列表格式：取首列疑似模型 ID 的 token
    const token = line.replace(/^[-*•]\s*/, '').split(/\s+/)[0]?.trim()
    if (token && /^[a-z0-9][a-z0-9._:/-]{1,80}$/i.test(token) && !seen.has(token)) {
      seen.add(token)
      models.push(token)
    }
  }
  return models
}
