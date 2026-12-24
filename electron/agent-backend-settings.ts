/**
 * CLI Agent 后端配置持久化与可用性探测服务。
 * Independent persistence (`userData/agent-backend-settings.json`) and availability probe
 * for CLI agent backends (codex, antigravity, deepseek-harness).
 */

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
import { buildCliExecutableEnv, resolveCliExecutablePath } from './agent-backends/cli-env'

const execFileAsync = promisify(execFile)

export const AGENT_BACKEND_SETTINGS_FILENAME = 'agent-backend-settings.json'

export const CLI_BACKEND_BINARY_NAMES: Record<CliAgentBackendId, string> = {
  codex: 'codex',
  antigravity: 'agy',
  'deepseek-harness': 'dsh',
}

export function createDefaultCliAgentBackendSettings(): CliAgentBackendSettings {
  return {
    version: 1,
    backends: {
      codex: {
        enabled: false,
        executablePath: '',
        defaultModel: 'gpt-5.4',
        models: ['gpt-5.4', 'gpt-5.3-codex', 'o3'],
        extraArgs: [],
      },
      antigravity: {
        enabled: false,
        executablePath: '',
        defaultModel: 'gemini-3-pro',
        models: ['gemini-3-pro', 'gemini-3-flash'],
        extraArgs: [],
      },
      'deepseek-harness': {
        enabled: false,
        executablePath: '',
        defaultModel: 'deepseek-flash',
        models: ['deepseek-flash', 'deepseek-v4-pro'],
        extraArgs: [],
        profile: 'sdk',
      },
    },
  }
}

/** 只查找现有文件，不启动工具或探测登录。持久化时 normalize 会去掉安装信息。 */
export function withCliInstallationStatus(settings: CliAgentBackendSettings): CliAgentBackendSettings {
  const result = cloneSettings(settings)
  for (const id of CLI_AGENT_BACKEND_IDS) {
    const config = result.backends[id]
    config.installed = resolveCliExecutablePath(CLI_BACKEND_BINARY_NAMES[id], config.executablePath).found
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
        return createDefaultCliAgentBackendSettings()
      }
      // AC-BACKEND-002: 损坏的 JSON 安全回退默认配置，不抛出未捕获异常
      this.cached = createDefaultCliAgentBackendSettings()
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
  return {
    version: 1,
    backends: {
      codex: {
        ...settings.backends.codex,
        models: [...settings.backends.codex.models],
        extraArgs: [...(settings.backends.codex.extraArgs ?? [])],
      },
      antigravity: {
        ...settings.backends.antigravity,
        models: [...settings.backends.antigravity.models],
        extraArgs: [...(settings.backends.antigravity.extraArgs ?? [])],
      },
      'deepseek-harness': {
        ...settings.backends['deepseek-harness'],
        models: [...settings.backends['deepseek-harness'].models],
        extraArgs: [...(settings.backends['deepseek-harness'].extraArgs ?? [])],
      },
    },
  }
}

/**
 * 探测单个 CLI 后端的可执行文件、版本与可选模型列表（AC-BACKEND-003）。
 */
export async function testCliBackendAvailability(
  payload: CliAgentBackendTestPayload,
  options: { timeoutMs?: number; env?: Record<string, string | undefined> } = {},
): Promise<CliAgentBackendTestResult> {
  const { backendId } = payload
  const binaryName = CLI_BACKEND_BINARY_NAMES[backendId]
  if (!binaryName) {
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
    const { stdout, stderr } = await execFileAsync(resolved.path, ['--version'], {
      timeout: timeoutMs,
      env,
      windowsHide: true,
    })
    const combined = `${stdout || ''}\n${stderr || ''}`.trim()
    version = combined.split(/\r?\n/).map((l) => l.trim()).find(Boolean)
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
      reason: `${binaryName} 启动失败：${err.message || String(error)}`,
    }
  }

  const args = backendId === 'codex' ? ['app-server'] : backendId === 'antigravity' ? ['acp'] : ['--profile', payload.profile?.trim() || 'sdk']
  const client = new StdioJsonRpcClient({ command: resolved.path, args, env })
  try {
    await initializeCli(client, backendId, process.cwd(), {
      timeoutMs: options.timeoutMs ?? 30000, provider: payload.provider,
      model: payload.model || createDefaultCliAgentBackendSettings().backends[backendId].defaultModel,
    })
  } catch (error) {
    return { backendId, version, executablePath: resolved.path, available: false, handshake: 'failed',
      reason: '协议握手失败，请检查路径和配置后重试。' + (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 240) }
  } finally {
    await client.close()
  }

  // 对 Antigravity 额外尝试探测 `agy models`（Q-003 = A）
  let discoveredModels: string[] | undefined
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
    timeout: timeoutMs,
    env,
    windowsHide: true,
  })
  const models: string[] = []
  const seen = new Set<string>()
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || /^available\b/i.test(line) || /^model\s+/i.test(line)) continue
    // 兼容表格/列表格式：取首列疑似模型 ID 的 token
    const token = line.replace(/^[-*•]\s*/, '').split(/\s+/)[0]?.trim()
    if (token && /^[a-z0-9][a-z0-9._:/-]{1,80}$/i.test(token) && !seen.has(token)) {
      seen.add(token)
      models.push(token)
    }
  }
  return models
}
