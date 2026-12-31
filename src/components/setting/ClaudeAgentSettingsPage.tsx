/**
 * Claude Agent 多提供商模型配置 UI。
 * Multi-provider Claude Agent credentials UI backed by `claudeChat.getSettings`.
 */

import { one, sameName, useWorkspaceVoice, voiceEdit, voicePlan, voiceShown } from '../../multimodal/workspace-voice'
import { TokenUsageSection } from './TokenUsageSection'
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { MultimodalGroup, useInteractionObjects, type InteractionObject } from '@xue160709/omni-ui-react'
import type {
  CliAgentBackendSettings,
  ClaudeAgentConfigSource,
  ClaudeAgentModelProvider,
  ClaudeAgentSettings,
  ClaudeAgentSettingsSnapshot,
} from '../../claude-chat-types'
import { CLAUDE_AGENT_SETTINGS_CHANGED_EVENT } from '../../app-events'
import { useAutoSave } from '../../hooks/useAutoSave'
import { IconInline } from '../../icon-inline'
import { SaveStatusIndicator } from '../SaveStatusIndicator'
import { getInitialLocale, translate, useI18n } from '../../i18n/i18n'
import {
  createModelProvider,
  LOCAL_PROVIDER_PRESET_CATALOG,
  localizeProviderPresetName,
  normalizePresetCatalog,
  type ProviderPreset,
  type ProviderPresetCatalog,
} from '../../model-provider-presets'
import type {
  AgentWebSearchMode,
  AgentWebSearchProviderId,
  AgentWebSearchProviderTestResult,
  AgentWebSearchSettings,
} from '../../desktop-types'
import { SemanticButton, semanticAliases } from '../../multimodal/semantic-controls'

import { ModelAccountForm } from './ModelAccountForm'
import { claudeModels, supportedTools, TOOL_DEFAULT } from '../../shared-models'
import { backendDisplayName, retainAccountDefault } from '../../model-pick'
import { ProviderImpact } from './ProviderImpact'

function visibleAccount(p: ClaudeAgentModelProvider) {
  return Boolean(p.name || p.model || p.baseUrl || p.presetId || providerHasConfiguredCredential(p))
}

const IS_DEV_BUILD = import.meta.env.DEV
const REMOTE_PROVIDER_PRESETS_URL =
  typeof import.meta.env.VITE_MODEL_PROVIDER_PRESETS_URL === 'string'
    ? import.meta.env.VITE_MODEL_PROVIDER_PRESETS_URL.trim()
    : ''

type ProviderPresetSource = 'remote' | 'local'

type ProviderTestState = {
  busy: boolean
  message: string
  ok?: boolean
}

const WEB_SEARCH_PROVIDERS: AgentWebSearchProviderId[] = ['duckduckgo', 'brave', 'tavily']

const DEFAULT_WEB_SEARCH_SETTINGS: AgentWebSearchSettings = {
  mode: 'native',
  provider: 'duckduckgo',
  braveApiKey: '',
  tavilyApiKey: '',
  braveApiKeys: [],
  tavilyApiKeys: [],
}

function normalizeWebSearchSettingsDraft(settings: AgentWebSearchSettings): AgentWebSearchSettings {
  const braveApiKeys = normalizeApiKeyPoolDraft(settings.braveApiKeys, settings.braveApiKey)
  const tavilyApiKeys = normalizeApiKeyPoolDraft(settings.tavilyApiKeys, settings.tavilyApiKey)
  return {
    mode: settings.mode === 'agentos' ? 'agentos' : 'native',
    provider: WEB_SEARCH_PROVIDERS.includes(settings.provider) ? settings.provider : 'duckduckgo',
    braveApiKey: braveApiKeys[0] ?? '',
    tavilyApiKey: tavilyApiKeys[0] ?? '',
    braveApiKeys,
    tavilyApiKeys,
  }
}

function normalizeApiKeyPoolDraft(keys: string[] | undefined, legacyKey: string): string[] {
  const source = Array.isArray(keys) ? keys : [legacyKey]
  return source.map((key) => key.trim()).filter(Boolean)
}

type TranslateFn = (path: string, vars?: Record<string, string | number>) => string

function formatWebSearchProviderTestStatus(result: AgentWebSearchProviderTestResult, t: TranslateFn): string {
  if (result.ok) {
    const fallbackCount = result.credentialFallbackCount ?? 0
    if (fallbackCount > 0) {
      return t('settings.search.testConnectedWithFallback', {
        provider: result.providerName,
        count: result.resultCount,
        attempts: result.credentialAttemptCount ?? fallbackCount + 1,
        fallbackCount,
      })
    }
    return t('settings.search.testConnected', {
      provider: result.providerName,
      count: result.resultCount,
    })
  }
  const recovery = t(`settings.search.recovery.${result.errorKind}`)
  return `${t('settings.search.testFailed', {
    provider: result.providerName,
    message: result.message,
  })} ${recovery}`
}

function getWebSearchCredentialHint(
  settings: AgentWebSearchSettings,
  result: AgentWebSearchProviderTestResult | null,
  t: TranslateFn,
): string {
  if (settings.mode !== 'agentos') return ''
  if (result?.providerId === settings.provider) return t(`settings.search.credential.${result.credentialStatus}`)
  if (settings.provider === 'duckduckgo') return t('settings.search.credential.notRequired')

  const keys = normalizeApiKeyPoolDraft(getWebSearchApiKeyPool(settings, settings.provider), '')
  if (keys.length === 0) return t('settings.search.credential.missing')
  if (keys.some((key) => /\$\{[A-Z_a-z][A-Z_a-z0-9]*\}/.test(key))) return t('settings.search.credential.envPending')
  return t('settings.search.credential.configured')
}

function getWebSearchApiKeyPool(settings: AgentWebSearchSettings, provider: AgentWebSearchProviderId): string[] {
  if (provider === 'brave') return settings.braveApiKeys.length > 0 ? settings.braveApiKeys : settings.braveApiKey ? [settings.braveApiKey] : []
  if (provider === 'tavily') return settings.tavilyApiKeys.length > 0 ? settings.tavilyApiKeys : settings.tavilyApiKey ? [settings.tavilyApiKey] : []
  return []
}

function withWebSearchApiKeyPool(
  settings: AgentWebSearchSettings,
  provider: AgentWebSearchProviderId,
  keys: string[],
): AgentWebSearchSettings {
  if (provider === 'brave') {
    return { ...settings, braveApiKeys: keys, braveApiKey: keys.find((key) => key.trim())?.trim() ?? '' }
  }
  if (provider === 'tavily') {
    return { ...settings, tavilyApiKeys: keys, tavilyApiKey: keys.find((key) => key.trim())?.trim() ?? '' }
  }
  return settings
}

// --- Snapshot helpers / 快照辅助 ---

function cloneSettingsSnapshot(snapshot: ClaudeAgentSettingsSnapshot): ClaudeAgentSettingsSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as ClaudeAgentSettingsSnapshot
}

function isSettingsDirty(
  configSource: ClaudeAgentConfigSource,
  activeProviderId: string,
  activeAnthropicModel: string,
  providers: ClaudeAgentModelProvider[],
  snapshot: ClaudeAgentSettingsSnapshot,
): boolean {
  const { settings } = snapshot
  if (configSource !== settings.configSource) return true
  if (activeProviderId !== settings.activeProviderId) return true
  if ((activeAnthropicModel ?? '') !== (settings.activeAnthropicModel ?? '')) return true
  return JSON.stringify(providers) !== JSON.stringify(settings.providers)
}

type EditableProviderField = Exclude<keyof ClaudeAgentModelProvider, 'id'>

// --- Settings page / 模型设置页面 ---

/** `#settings/general` Claude Agent UI / Claude credentials UI route */
export function ClaudeAgentSettingsPage({cliSettings,children,onFindTool}: {
  cliSettings?: CliAgentBackendSettings
  onFindTool: (id: keyof CliAgentBackendSettings['backends']) => void
  children: (providers: ClaudeAgentModelProvider[], add: () => void) => ReactNode
}) {
  const { t, locale } = useI18n()
  const [configSource, setConfigSource] = useState<ClaudeAgentConfigSource>('settings')
  const [providers, setProviders] = useState<ClaudeAgentModelProvider[]>(() => [createModelProvider()])
  /** 手风琴展开 id（编辑 UX）；非聊天激活条目 / Accordion UX id not tied to chat-active provider */
  const [expandedProviderId, setExpandedProviderId] = useState('')
  /** 持久化字段：与聊天输入框模型菜单一致，保存设置时不得被「编辑中」条目覆盖 */
  const [chatActiveProviderId, setChatActiveProviderId] = useState('')
  /** 选中的实际请求模型；空则沿用该条目的默认模型字段 */
  const [chatActiveAnthropicModel, setChatActiveAnthropicModel] = useState('')
  const [envStatusTags, setEnvStatusTags] = useState<string[]>(() => [translate(getInitialLocale(), 'settings.models.envNotLoaded')])
  const [status, setStatus] = useState('')
  const [saveDisabled, setSaveDisabled] = useState(true)
  const loadSequence = useRef(0)
  const [providerPresets, setProviderPresets] = useState<ProviderPreset[]>(
    () => normalizePresetCatalog(LOCAL_PROVIDER_PRESET_CATALOG, locale).providers,
  )
  const [providerPresetVersion, setProviderPresetVersion] = useState(() => LOCAL_PROVIDER_PRESET_CATALOG.version)
  const [providerPresetSource, setProviderPresetSource] = useState<ProviderPresetSource>('local')
  const [providerTestStates, setProviderTestStates] = useState<Record<string, ProviderTestState>>({})
  const latestRef = useRef({
    providers,
    configSource,
    chatActiveProviderId,
    chatActiveAnthropicModel,
  })
  const hydratedRef = useRef(false)
  /** 相对磁盘是否有未落盘的本地编辑（用于切回窗口时是否静默重新拉取） */
  const dirtyRef = useRef(false)
  /** 最近一次成功 load / save 的快照 */
  const lastSyncedSnapshotRef = useRef<ClaudeAgentSettingsSnapshot | null>(null)
  const [lastSyncedSeq, setLastSyncedSeq] = useState(0)
  const [addProviderDialogOpen, setAddProviderDialogOpen] = useState(false)
  const [accountEditor,setAccountEditor] = useState<ClaudeAgentModelProvider>()
  const committingAccount = useRef(false)
  const testGenerations = useRef(new Map<string,number>())
  const [deleteConfirmDialogOpen, setDeleteConfirmDialogOpen] = useState(false)
  const [pendingDeleteProviderId, setPendingDeleteProviderId] = useState('')
  const addProviderDialogRef = useRef<HTMLDialogElement>(null)
  const deleteConfirmDialogRef = useRef<HTMLDialogElement>(null)
  const effectiveConfigSource = IS_DEV_BUILD ? configSource : 'settings'
  useEffect(() => {
    latestRef.current = { providers, configSource, chatActiveProviderId, chatActiveAnthropicModel }
  }, [providers, configSource, chatActiveProviderId, chatActiveAnthropicModel])

  const buildSettingsPayload = useCallback(
    (overrides?: {
      providers?: ClaudeAgentModelProvider[]
      configSource?: ClaudeAgentConfigSource
      chatActiveProviderId?: string
      chatActiveAnthropicModel?: string
    }): ClaudeAgentSettings => {
      const current = latestRef.current
      const pList = overrides?.providers ?? current.providers
      const src = overrides?.configSource ?? current.configSource
      const chatId = overrides?.chatActiveProviderId ?? current.chatActiveProviderId
      const overlayRaw = overrides?.chatActiveAnthropicModel ?? current.chatActiveAnthropicModel
      const nextProviders = pList.length ? pList : [createModelProvider()]
      const persistedChatId = chatId === TOOL_DEFAULT || nextProviders.some((provider) => provider.id === chatId)
        ? chatId
        : nextProviders[0].id
      const overlay = pruneStoredAnthropicOverlay(nextProviders, persistedChatId, overlayRaw)
      return {
        configSource: IS_DEV_BUILD ? src : 'settings',
        activeProviderId: persistedChatId,
        activeAnthropicModel: overlay,
        providers: nextProviders,
      }
    },
    [],
  )

  // Never replace newer edits or clear an API key while the user is typing.
  const redactSavedKeys = useCallback(() => {
    const saved = lastSyncedSnapshotRef.current?.settings.providers
    if (!saved) return
    const current = latestRef.current.providers
    const next = current.map((provider) => {
      if (!provider.apiKey || document.activeElement?.id === `claude-api-key-${provider.id}`) return provider
      const confirmed = saved.find((item) => item.id === provider.id)
      if (!confirmed?.hasStoredCredential || confirmed.baseUrl !== provider.baseUrl.trim() || confirmed.authMode !== provider.authMode) return provider
      return { ...provider, apiKey: '', authToken: '', hasStoredCredential: true }
    })
    if (next.some((item, index) => item !== current[index])) {
      latestRef.current.providers = next
      setProviders(next)
    }
  }, [])

  const autoSave = useAutoSave<ClaudeAgentSettings>({
    onSuccess: (_, __, isLatest) => {
      if (isLatest) redactSavedKeys()
    },
    save: async (payload) => {
      if (!window.claudeChat) {
        return { ok: false, error: t('settings.models.bridgeUnavailable') }
      }
      const snapshot = await window.claudeChat.saveSettings(payload)
      // 仅更新环境标签、同步基线与跨窗口广播，不覆盖受控输入表单（DI-SAVE-02）
      setEnvStatusTags(createEnvStatusTags(snapshot, t))
      lastSyncedSnapshotRef.current = cloneSettingsSnapshot(snapshot)
      setLastSyncedSeq((n) => n + 1)
      window.dispatchEvent(new CustomEvent(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, { detail: snapshot }))
      return { ok: true }
    },
  })

  useEffect(() => {
    const snap = lastSyncedSnapshotRef.current
    dirtyRef.current = snap ? isSettingsDirty(configSource, chatActiveProviderId, chatActiveAnthropicModel, providers, snap) : false
  }, [chatActiveAnthropicModel, chatActiveProviderId, configSource, providers, lastSyncedSeq])

  useEffect(() => {
    let cancelled = false

    const applyCatalog = (catalog: ProviderPresetCatalog, source: ProviderPresetSource) => {
      if (cancelled || !catalog.providers.length) return
      setProviderPresets(catalog.providers)
      setProviderPresetVersion(catalog.version)
      setProviderPresetSource(source)
    }

    async function loadProviderPresets() {
      if (!REMOTE_PROVIDER_PRESETS_URL) {
        applyCatalog(normalizePresetCatalog(LOCAL_PROVIDER_PRESET_CATALOG, locale), 'local')
        return
      }
      try {
        const response = await fetch(REMOTE_PROVIDER_PRESETS_URL, { cache: 'no-store' })
        if (!response.ok) throw new Error(`Preset request failed: ${response.status}`)
        applyCatalog(normalizePresetCatalog(await response.json(), locale), 'remote')
      } catch {
        applyCatalog(normalizePresetCatalog(LOCAL_PROVIDER_PRESET_CATALOG, locale), 'local')
      }
    }

    void loadProviderPresets()

    return () => {
      cancelled = true
    }
  }, [locale])

  const applySnapshot = useCallback((snapshot: ClaudeAgentSettingsSnapshot) => {
    const nextProviders = snapshot.settings.providers.length
      ? snapshot.settings.providers.map((provider) => localizeProviderPresetName(provider, providerPresets))
      : [createModelProvider()]
    const nextChatActiveId = snapshot.settings.activeProviderId === TOOL_DEFAULT || nextProviders.some((provider) => provider.id === snapshot.settings.activeProviderId)
      ? snapshot.settings.activeProviderId
      : nextProviders[0].id

    setConfigSource(IS_DEV_BUILD ? snapshot.settings.configSource : 'settings')
    setProviders(nextProviders)
    setChatActiveProviderId(nextChatActiveId)
    setChatActiveAnthropicModel(snapshot.settings.activeAnthropicModel ?? '')
    setExpandedProviderId((prev) =>
      nextProviders.some((provider) => provider.id === prev) ? prev : '',
    )
    setEnvStatusTags(createEnvStatusTags(snapshot, t))
  }, [providerPresets, t])

  const load = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++loadSequence.current
      const silent = opts?.silent === true
      if (!window.claudeChat) {
        setStatus(t('settings.models.bridgeUnavailable'))
        setSaveDisabled(true)
        return
      }
      if (!silent) {
        setStatus(t('settings.models.loading'))
      }
      try {
        const snapshot = await window.claudeChat.getSettings()
        if (seq !== loadSequence.current) return
        if (dirtyRef.current || autoSave.hasPendingWork()) {
          if (!silent) setStatus('')
          return
        }
        applySnapshot(snapshot)
        lastSyncedSnapshotRef.current = cloneSettingsSnapshot(snapshot)
        setLastSyncedSeq((n) => n + 1)
        hydratedRef.current = true
        setSaveDisabled(false)
        if (!silent) {
          setStatus('')
        }
      } catch (error) {
        if (seq === loadSequence.current) setStatus(error instanceof Error ? error.message : String(error))
      }
    },
    [applySnapshot, autoSave.hasPendingWork, t],
  )

  const addProvider = (preset?: ProviderPreset) => {
    const provider = createModelProvider(preset)
    if (preset) {
      let suffix = 2
      while (providers.some(p => p.name === provider.name)) provider.name = preset.name + ' ' + suffix++
    }
    setAccountEditor(provider)
  }
  const accountTrigger = useRef<HTMLElement | null>(null)
  const openAddProviderDialog = useCallback(() => {
    accountTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setAccountEditor(undefined)
    setAddProviderDialogOpen(true)
  }, [])
  const editAccount = (provider: ClaudeAgentModelProvider) => {
    accountTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setAccountEditor(provider)
    setAddProviderDialogOpen(true)
  }
  const closeAddProviderDialog = useCallback(() => {
    if (committingAccount.current) return
    setAccountEditor(undefined)
    setAddProviderDialogOpen(false)
    const trigger = accountTrigger.current
    requestAnimationFrame(() => {
      if (trigger?.isConnected && document.activeElement === document.body) trigger.focus()
    })
  }, [])
  useEffect(() => {
    if (saveDisabled) return
    const open = () => {
      if (location.hash === '#settings/general/models') {
        document.getElementById('settings-section-providers-heading')?.scrollIntoView({ block: 'start' })
        return
      }
      if (location.hash !== '#settings/general/add') return
      openAddProviderDialog()
      history.replaceState(null, '', '#settings/general')
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [openAddProviderDialog,saveDisabled])

  // 新增和删除是明确的提交点。读取最新列表仅合并当前账号，避免关窗后写回半成品。
  const commitAccount = async (id: string, value?: ClaudeAgentModelProvider) => {
    if (!window.claudeChat || committingAccount.current) throw new Error()
    committingAccount.current = true
    try {
      await autoSave.flush()
      if (autoSave.getState().status === 'error') throw new Error()
      const {settings} = await window.claudeChat.getSettings()
      const list = settings.providers.filter(visibleAccount)
      const index = list.findIndex(p => p.id === id)
      const previous = lastSyncedSnapshotRef.current?.settings.providers.find(p => p.id === id)
      if (JSON.stringify(previous) !== JSON.stringify(list[index])) throw new Error()
      if (!value && index < 0) throw new Error()
      if (!value) list.splice(index,1)
      else if (index < 0) list.push(value)
      else list[index] = value
      ++loadSequence.current
      const snapshot = await window.claudeChat.saveSettings({
        ...settings, providers:list,
        ...retainAccountDefault(settings, list),
      })
      dirtyRef.current = false
      lastSyncedSnapshotRef.current = cloneSettingsSnapshot(snapshot)
      setLastSyncedSeq(n=>n+1)
      setStatus('')
      applySnapshot(snapshot)
      setExpandedProviderId('')
      window.dispatchEvent(new CustomEvent(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, {detail:snapshot}))
    } finally {
      committingAccount.current = false
    }
    closeAddProviderDialog()
  }

  const openExternalLink = useCallback((event: MouseEvent<HTMLAnchorElement>, url: string) => {
    event.preventDefault()
    if (!url) return
    void window.desktop?.openExternal?.(url)
  }, [])

  const testProviderConnection = useCallback(
    async (provider: ClaudeAgentModelProvider) => {
      if (!window.claudeChat?.testProvider) {
        setStatus(t('settings.models.bridgeUnavailable'))
        return
      }
      const generation = (testGenerations.current.get(provider.id) ?? 0) + 1
      testGenerations.current.set(provider.id,generation)
      setProviderTestStates((current) => ({
        ...current,
        [provider.id]: { busy: true, message: t('settings.models.testingConnection') },
      }))
      try {
        const result = await window.claudeChat.testProvider(provider)
        if (generation !== testGenerations.current.get(provider.id)) return
        setProviderTestStates((current) => ({
          ...current,
          [provider.id]: { busy: false, message: result.message, ok: result.ok },
        }))
        setStatus(result.message)
      } catch (error) {
        if (generation !== testGenerations.current.get(provider.id)) return
        const message = error instanceof Error ? error.message : String(error)
        setProviderTestStates((current) => ({
          ...current,
          [provider.id]: { busy: false, message, ok: false },
        }))
        setStatus(message)
      }
    },
    [t],
  )

  const confirmDeleteProvider = async () => {
    if (!pendingDeleteProviderId || committingAccount.current) return
    try {
      await commitAccount(pendingDeleteProviderId)
      deleteConfirmDialogRef.current?.close()
    } catch {
      setStatus(t('settings.models.saveFailedSafe'))
    }
  }

  const updateProvider = <K extends EditableProviderField>(
    providerId: string,
    field: K,
    value: ClaudeAgentModelProvider[K],
    mode: 'debounced' | 'immediate' = 'debounced',
  ) => {
    testGenerations.current.set(providerId, (testGenerations.current.get(providerId) ?? 0) + 1)
    const prevProviders = latestRef.current.providers
    const nextProviders = prevProviders.map((provider) =>
      provider.id === providerId ? { ...provider, [field]: value } : provider,
    )
    latestRef.current.providers = nextProviders
    setProviders(nextProviders)
    setProviderTestStates((current) => {
      if (!current[providerId]) return current
      const next = { ...current }
      delete next[providerId]
      return next
    })
    if (!hydratedRef.current || saveDisabled) return
    const payload = buildSettingsPayload({ providers: nextProviders })
    if (mode === 'immediate') {
      void autoSave.saveNow(payload, {
        previous: buildSettingsPayload({ providers: prevProviders }),
        onRollback: (confirmed) => {
          latestRef.current.providers = confirmed.providers
          setProviders(confirmed.providers)
          setConfigSource(confirmed.configSource)
        },
      })
    } else {
      autoSave.scheduleSave(payload)
    }
  }

  const toggleProviderExpanded = (providerId: string) => {
    void autoSave.flush()
    setExpandedProviderId((prev) => (prev === providerId ? '' : providerId))
  }

  useEffect(() => {
    const onExternal = (event: Event) => {
      const detail = (event as CustomEvent<ClaudeAgentSettingsSnapshot>).detail
      const id = detail.settings.activeProviderId
      if (id === TOOL_DEFAULT || detail.settings.providers.some((provider) => provider.id === id)) {
        setChatActiveProviderId(id)
        setChatActiveAnthropicModel(detail.settings.activeAnthropicModel ?? '')
      }
    }
    window.addEventListener(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, onExternal)
    return () => window.removeEventListener(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, onExternal)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return
      if (dirtyRef.current || autoSave.hasPendingWork() || saveDisabled) return
      void load({ silent: true })
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [autoSave.hasPendingWork, load, saveDisabled])

  useEffect(() => {
    const el = addProviderDialogRef.current
    if (!el) return
    if (addProviderDialogOpen) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [addProviderDialogOpen])

  useEffect(() => {
    const el = deleteConfirmDialogRef.current
    if (!el) return
    if (deleteConfirmDialogOpen) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [deleteConfirmDialogOpen])

  const pendingDeleteProvider = useMemo(
    () => (pendingDeleteProviderId ? providers.find((p) => p.id === pendingDeleteProviderId) : undefined),
    [pendingDeleteProviderId, providers],
  )

  const busy = autoSave.isSaving
  useWorkspaceVoice(!busy && !saveDisabled && !addProviderDialogOpen, {
    newProvider: () => voiceEdit('custom', () => {
      openAddProviderDialog()
      addProvider()
    }, () => voiceShown('dialog[open] form.model-account')),
  }, '#settings-section-providers-heading')
  const isDirty = autoSave.hasPendingWork()
  const modelSettingsSummaryObjects = useMemo<InteractionObject[]>(() => {
    const visible = providers.filter(visibleAccount)
    const providerNames = visible.map((provider) => providerDisplayName(provider, t))
    const activeProvider = visible.find((provider) => provider.id === chatActiveProviderId)
    const activeModel = activeProvider ? activeProviderModel(activeProvider, chatActiveAnthropicModel) : ''
    const expandedProvider = providers.find((provider) => provider.id === expandedProviderId)
    return [
      {
        id: 'agentos.settings.models.summary',
        type: 'composite',
        role: 'settings_summary',
        label: t('omni.controls.settingsModelSummary'),
        aliases: semanticAliases(t, 'omni.aliases.settingsModelSummary'),
        entity: { type: 'settings-summary', id: 'models' },
        state: {
          category: 'models',
          configSource: effectiveConfigSource,
          providerCount: visible.length,
          providerNames,
          configuredProviderCount: providers.filter(providerHasConfiguredCredential).length,
          activeProviderId: activeProvider?.id ?? '',
          activeProviderName: activeProvider ? providerDisplayName(activeProvider, t) : '',
          activeModel,
          expandedProviderId,
          expandedProviderName: expandedProvider ? providerDisplayName(expandedProvider, t) : '',
          dirty: isDirty,
          busy,
        },
      },
    ]
  }, [busy, chatActiveAnthropicModel, chatActiveProviderId, effectiveConfigSource, expandedProviderId, isDirty, providers, t])
  useInteractionObjects(modelSettingsSummaryObjects)

  const openDeleteConfirmDialog = useCallback((providerId: string) => {
    setPendingDeleteProviderId(providerId)
    setDeleteConfirmDialogOpen(true)
  }, [])

  const closeDeleteConfirmDialog = useCallback(() => {
    setDeleteConfirmDialogOpen(false)
    setPendingDeleteProviderId('')
  }, [])

  return (
    <section className="app-main-inner settings-page settings-page--models" id="panel-settings" aria-hidden={false}>
      <header className="settings-page-header settings-page-header--with-status">
        <div className="settings-page-header__main">
          <h1 className="app-main-heading">{t('settings.models.pageTitle')}</h1>
          <p className="settings-lede">{t('settings.models.pageLede')}</p>
        </div>
        <SaveStatusIndicator
          status={autoSave.status}
          message={autoSave.message}
          canRetry={autoSave.canRetry}
          onRetry={() => void autoSave.retry()}
          testId="claude-models-save-status"
        />
      </header>

      {children(providers.filter(visibleAccount),openAddProviderDialog)}
      <form
        className="settings-stack"
        id="claude-settings-form"
        onSubmit={(event) => {
          event.preventDefault()
        }}
      >
        {!saveDisabled ? (
          <section className="settings-section" aria-labelledby="settings-section-providers-heading">
            <div className="settings-section-header">
              <h2 id="settings-section-providers-heading" className="settings-section-heading">
                {t('settings.models.providersHeading')}
              </h2>
              <SemanticButton
                type="button"
                className="btn btn-ghost btn-compact"
                semantic={{
                  id: 'agentos.control.settings.models.addProvider',
                  role: 'button',
                  label: t('omni.controls.settingsAddProvider'),
                  hint: { aliases: semanticAliases(t, 'omni.aliases.settingsAddProvider') },
                  state: { providerCount: providers.length, enabled: !busy },
                }}
                onClick={openAddProviderDialog}
              >
                <IconInline name="plus" />
                <span>{t('settings.models.add')}</span>
              </SemanticButton>
            </div>
            <p className="settings-section-caption">{t('settings.models.providersCaption')}</p>
            <div
              className="settings-provider-list"
              role="list"
              aria-label={t('settings.models.providerListAria')}
              data-testid="settings-model-provider-list"
            >
              {!providers.some(visibleAccount) && <div className="model-empty">
                <IconInline name="key" /><span>{t('settings.models.empty')}</span>
              </div>}
              {providers.filter(visibleAccount).map((provider) => {
                const tools = provider.sharedModels ? supportedTools(provider.sharedModels) : ['claude-code' as const]
                const needsTool = tools.length > 0 && cliSettings && !tools.some(id =>
                  cliSettings.backends[id]?.enabled && cliSettings.backends[id]?.installed !== false)
                const target = tools.find(id => cliSettings?.backends[id]?.installed) ?? tools[0]
                if (provider.sharedModels) return <div key={provider.id} role="listitem" className="model-account-row settings-provider-accordion">
                  <div className="model-account-description">
                    <strong>{provider.name}</strong>
                    <span>{provider.sharedModels.map(m=>m.id).join(' · ')}</span>
                    <small>{t('settings.models.availableFor')} {tools.map(backendDisplayName).join(' · ')}</small>
                    {needsTool && <button type="button" className="model-tool-link" data-mm-label={t('settings.tools.choose')}
                      onClick={()=>onFindTool(target)}>{t(cliSettings.backends[target]?.installed ? 'settings.tools.enableCompatible' : 'settings.tools.choose')}</button>}
                  </div>
                  <div className="model-account-actions">
                    <button className="btn btn-ghost btn-compact" type="button" data-mm-label={t('settings.models.editNamed',{name:provider.name})} aria-label={t('settings.models.editNamed',{name:provider.name})}
                      onClick={()=>editAccount(provider)}>{t('settings.models.edit')}</button>
                    <button className="settings-provider-delete-link" type="button" data-mm-label={t('settings.models.deleteNamed',{name:provider.name})} aria-label={t('settings.models.deleteNamed',{name:provider.name})}
                      onClick={()=>openDeleteConfirmDialog(provider.id)}>{t('settings.models.delete')}</button>
                  </div>
                </div>
                const isExpanded = provider.id === expandedProviderId
                const bodyId = `provider-body-${provider.id}`
                const triggerId = `provider-trigger-${provider.id}`
                const pid = provider.id
                const testState = providerTestStates[pid]
                const modelRows = [
                  {
                    field: 'model' as const,
                    supportField: 'modelSupportsImages' as const,
                    inputId: `claude-primary-model-${pid}`,
                    toggleId: `claude-primary-images-${pid}`,
                    label: t('settings.models.fieldPrimary'),
                    hint: t('settings.models.fieldPrimaryHint'),
                    placeholder: 'glm-5.1',
                    value: provider.model,
                    supportsImages: provider.modelSupportsImages,
                  },
                  {
                    field: 'defaultHaikuModel' as const,
                    supportField: 'defaultHaikuSupportsImages' as const,
                    inputId: `claude-haiku-model-${pid}`,
                    toggleId: `claude-haiku-images-${pid}`,
                    label: t('settings.models.fieldHaiku'),
                    hint: t('settings.models.fieldHaikuHint'),
                    placeholder: 'glm-4.7',
                    value: provider.defaultHaikuModel,
                    supportsImages: provider.defaultHaikuSupportsImages,
                  },
                  {
                    field: 'defaultSonnetModel' as const,
                    supportField: 'defaultSonnetSupportsImages' as const,
                    inputId: `claude-sonnet-model-${pid}`,
                    toggleId: `claude-sonnet-images-${pid}`,
                    label: t('settings.models.fieldSonnet'),
                    hint: t('settings.models.fieldSonnetHint'),
                    placeholder: 'glm-5',
                    value: provider.defaultSonnetModel,
                    supportsImages: provider.defaultSonnetSupportsImages,
                  },
                  {
                    field: 'defaultOpusModel' as const,
                    supportField: 'defaultOpusSupportsImages' as const,
                    inputId: `claude-opus-model-${pid}`,
                    toggleId: `claude-opus-images-${pid}`,
                    label: t('settings.models.fieldOpus'),
                    hint: t('settings.models.fieldOpusHint'),
                    placeholder: 'glm-5.1',
                    value: provider.defaultOpusModel,
                    supportsImages: provider.defaultOpusSupportsImages,
                  },
                ]
                return (
                  <MultimodalGroup
                    key={provider.id}
                    id={`agentos.settings.modelProvider.${provider.id}`}
                    role="list_item"
                    label={providerDisplayName(provider, t)}
                    aliases={[
                      provider.name,
                      provider.model,
                      provider.baseUrl,
                      provider.presetId,
                      ...semanticAliases(t, 'omni.aliases.settingsModelProvider', { name: providerDisplayName(provider, t) }),
                    ].filter((alias): alias is string => Boolean(alias))}
                    entity={{ type: 'model-provider', id: provider.id }}
                    state={{
                      providerId: provider.id,
                      presetId: provider.presetId,
                      expanded: isExpanded,
                      active: chatActiveProviderId === provider.id,
                      apiKeyConfigured: providerHasConfiguredCredential(provider),
                      baseUrl: provider.baseUrl,
                      model: provider.model,
                      defaultHaikuModel: provider.defaultHaikuModel,
                      defaultSonnetModel: provider.defaultSonnetModel,
                      defaultOpusModel: provider.defaultOpusModel,
                      supportsImages: providerSupportsAnyImages(provider),
                    }}
                    className={['settings-provider-accordion', isExpanded ? 'is-expanded' : ''].filter(Boolean).join(' ')}
                  >
                    <div className="settings-provider-row">
                      <SemanticButton
                        type="button"
                        className="settings-provider-select"
                        id={triggerId}
                        semantic={{
                          id: `agentos.control.settings.models.provider.${provider.id}.expand`,
                          role: 'button',
                          label: t('omni.controls.settingsModelProvider', { name: providerDisplayName(provider, t) }),
                          hint: { aliases: semanticAliases(t, 'omni.aliases.settingsModelProvider', { name: providerDisplayName(provider, t) }) },
                          state: { expanded: isExpanded, active: chatActiveProviderId === provider.id, providerId: provider.id },
                        }}
                        aria-expanded={isExpanded}
                        aria-controls={bodyId}
                        onClick={() => toggleProviderExpanded(provider.id)}
                      >
                        <span className="settings-provider-chevron" aria-hidden="true">
                          <IconInline name="chevron" />
                        </span>
                        <span className="settings-provider-copy">
                          <span className="settings-provider-model">{providerDisplayName(provider, t)}</span>
                          <span className="settings-provider-meta">{providerMeta(provider, t)}</span>
                          <span className="model-hint">{t('settings.models.availableFor')} Claude Code</span>
                        </span>
                      </SemanticButton>
                      {needsTool && <button type="button" className="model-tool-link" data-mm-label={t('settings.tools.choose')}
                        onClick={()=>onFindTool(target)}>{t(cliSettings.backends[target]?.installed ? 'settings.tools.enableCompatible' : 'settings.tools.choose')}</button>}
                    </div>
                    {isExpanded ? (
                      <div
                        className="settings-provider-body"
                        id={bodyId}
                        role="region"
                        aria-labelledby={triggerId}
                      >
                        <button type="button" data-mm-label={t('settings.models.upgrade')} className="btn btn-primary btn-compact" disabled={busy}
                          onClick={()=>editAccount(provider)}>{t('settings.models.upgrade')}</button>
                        <p className="settings-section-caption settings-provider-body__caption">
                          {t('settings.models.detailCaption')}
                        </p>
                        <div className="settings-group settings-group--provider-fields">
                          <div className="settings-field-row">
                            <div className="settings-field-row__meta">
                              <label htmlFor={`claude-provider-name-${pid}`} className="settings-field-row__label">
                                <IconInline name="settings" />
                                {t('settings.models.fieldName')}
                              </label>
                              <p className="settings-field-row__hint">{t('settings.models.fieldNameHint')}</p>
                            </div>
                            <input
                              id={`claude-provider-name-${pid}`}
                              type="text"
                              className="settings-input"
                              data-mm-label={t('omni.controls.settingsProviderNameField', { name: providerDisplayName(provider, t) })}
                              data-mm-aliases={semanticAliases(t, 'omni.aliases.settingsProviderNameField').join('|')}
                              data-mm-exposure="value"
                              autoComplete="off"
                              spellCheck={false}
                              placeholder={t('settings.models.fieldNamePlaceholder')}
                              value={provider.name}
                              onChange={(event) => updateProvider(pid, 'name', event.target.value, 'debounced')}
                              onBlur={() => void autoSave.flush()}
                            />
                          </div>
                          <div className="settings-field-row">
                            <div className="settings-field-row__meta">
                              <label htmlFor={`claude-api-key-${pid}`} className="settings-field-row__label">
                                <IconInline name="key" />
                                {t('settings.models.fieldApiKey')}
                              </label>
                              {provider.hasStoredCredential && !provider.apiKey ? (
                                <button
                                  type="button"
                                  className="settings-api-key-link"
                                  data-mm-label={t('settings.models.clearStoredKey')}
                                  data-mm-sensitive="true"
                                  onClick={() => updateProvider(pid, 'hasStoredCredential', false, 'immediate')}
                                >
                                  {t('settings.models.clearStoredKey')}
                                </button>
                              ) : null}
                              {provider.apiKeyUrl ? (
                                <a
                                  className="settings-api-key-link"
                                  href={provider.apiKeyUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  data-mm-label={t('settings.models.getApiKey')}
                                  data-mm-aliases={provider.name}
                                  onClick={(event) => openExternalLink(event, provider.apiKeyUrl)}
                                >
                                  {t('settings.models.getApiKey')}
                                </a>
                              ) : null}
                            </div>
                            <input
                              id={`claude-api-key-${pid}`}
                              type="password"
                              className="settings-input"
                              data-mm-label={t('omni.controls.settingsProviderApiKeyField', { name: providerDisplayName(provider, t) })}
                              data-mm-aliases={semanticAliases(t, 'omni.aliases.settingsProviderApiKeyField').join('|')}
                              data-mm-sensitive="true"
                              autoComplete="off"
                              spellCheck={false}
                              placeholder={provider.hasStoredCredential ? t('settings.models.storedKeyHint') : 'sk-ant-...'}
                              value={provider.apiKey}
                              onChange={(event) => updateProvider(pid, 'apiKey', event.target.value, 'debounced')}
                              onBlur={() => void autoSave.flush().then(() => {
                                if (!autoSave.hasPendingWork() && ['saved', 'idle'].includes(autoSave.getState().status)) redactSavedKeys()
                              })}
                            />
                          </div>
                          <details className="model-advanced"><summary data-mm-label={t('settings.models.advanced')}>{t('settings.models.advanced')}</summary>
                          <div className="settings-field-row">
                            <div className="settings-field-row__meta">
                              <label htmlFor={`claude-base-url-${pid}`} className="settings-field-row__label">
                                <IconInline name="server" />
                                {t('settings.models.fieldBaseUrl')}
                              </label>
                              <p className="settings-field-row__hint">{t('settings.models.fieldBaseUrlHint')}</p>
                            </div>
                            <input
                              id={`claude-base-url-${pid}`}
                              type="url"
                              className="settings-input"
                              data-mm-label={t('omni.controls.settingsProviderBaseUrlField', { name: providerDisplayName(provider, t) })}
                              data-mm-aliases={semanticAliases(t, 'omni.aliases.settingsProviderBaseUrlField').join('|')}
                              data-mm-exposure="value"
                              autoComplete="off"
                              spellCheck={false}
                              placeholder="https://open.bigmodel.cn/api/anthropic"
                              value={provider.baseUrl}
                              onChange={(event) => updateProvider(pid, 'baseUrl', event.target.value, 'debounced')}
                              onBlur={() => void autoSave.flush()}
                            />
                          </div>
                          <div className="settings-model-map" aria-label={t('settings.models.modelMappingsAria')}>
                            {modelRows.map((row) => (
                              <MultimodalGroup
                                className="settings-field-row settings-model-row"
                                key={row.field}
                                id={`agentos.settings.modelProvider.${provider.id}.${row.field}`}
                                role="form_field"
                                label={t('omni.controls.settingsProviderModelField', {
                                  name: providerDisplayName(provider, t),
                                  slot: row.label,
                                })}
                                aliases={[
                                  row.label,
                                  row.value,
                                  ...semanticAliases(t, 'omni.aliases.settingsProviderModelField', { slot: row.label }),
                                ].filter((alias): alias is string => Boolean(alias))}
                                entity={{ type: 'model-provider-field', id: `${provider.id}:${row.field}` }}
                                state={{
                                  providerId: provider.id,
                                  field: row.field,
                                  model: row.value,
                                  supportsImages: row.supportsImages,
                                }}
                              >
                                <div className="settings-field-row__meta">
                                  <label htmlFor={row.inputId} className="settings-field-row__label">
                                    <IconInline name="chip" />
                                    {row.label}
                                  </label>
                                  <p className="settings-field-row__hint">{row.hint}</p>
                                </div>
                                <input
                                  id={row.inputId}
                                  type="text"
                                  className="settings-input"
                                  data-mm-label={t('omni.controls.settingsProviderModelField', {
                                    name: providerDisplayName(provider, t),
                                    slot: row.label,
                                  })}
                                  data-mm-aliases={semanticAliases(t, 'omni.aliases.settingsProviderModelField', { slot: row.label }).join('|')}
                                  data-mm-exposure="value"
                                  autoComplete="off"
                                  spellCheck={false}
                                  placeholder={row.placeholder}
                                  value={row.value}
                                  onChange={(event) => updateProvider(pid, row.field, event.target.value, 'debounced')}
                                  onBlur={() => void autoSave.flush()}
                                />
                                <label
                                  className="settings-model-image-toggle"
                                  title={t('settings.models.modelImageToggleTitle', { slot: row.label })}
                                >
                                  <span className="settings-model-image-toggle__glyph" aria-hidden="true">
                                    <IconInline name="image" />
                                  </span>
                                  <span className="settings-switch-control">
                                    <input
                                      id={row.toggleId}
                                      type="checkbox"
                                      className="settings-switch-input"
                                      data-mm-label={t('omni.controls.settingsProviderImageToggle', {
                                        name: providerDisplayName(provider, t),
                                        slot: row.label,
                                      })}
                                      data-mm-aliases={semanticAliases(t, 'omni.aliases.settingsProviderImageToggle', { slot: row.label }).join('|')}
                                      checked={row.supportsImages}
                                      aria-label={t('settings.models.modelImageToggleAria', { slot: row.label })}
                                      onChange={(event) => updateProvider(pid, row.supportField, event.target.checked, 'immediate')}
                                    />
                                    <span className="settings-switch-track" aria-hidden="true">
                                      <span className="settings-switch-thumb" />
                                    </span>
                                  </span>
                                </label>
                              </MultimodalGroup>
                            ))}
                          </div>
                          </details>
                        </div>
                        <div className="settings-provider-body__actions" aria-label={t('settings.models.editorActionsAria')}>
                          <p className="settings-provider-body__actions-hint">{t('settings.models.editorActionsHint')}</p>
                          {testState?.message ? (
                            <p
                              className={[
                                'settings-provider-test-status',
                                testState.ok === true ? 'is-success' : '',
                                testState.ok === false ? 'is-error' : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                            >
                              {testState.message}
                            </p>
                          ) : null}
                          <div className="settings-provider-body__actions-row">
                            <SemanticButton
                              type="button"
                              className="btn btn-ghost btn-compact"
                              semantic={{
                                id: `agentos.control.settings.models.provider.${provider.id}.test`,
                                role: 'button',
                                label: t('omni.controls.settingsProviderTest', { name: providerDisplayName(provider, t) }),
                                hint: { aliases: semanticAliases(t, 'omni.aliases.settingsProviderTest') },
                                state: { providerId: provider.id, busy: Boolean(testState?.busy), enabled: !testState?.busy },
                              }}
                              disabled={Boolean(testState?.busy)}
                              onClick={() => void testProviderConnection(provider)}
                            >
                              <IconInline name={testState?.ok ? 'check' : 'refresh'} />
                              <span>
                                {testState?.busy
                                  ? t('settings.models.testingConnection')
                                  : t('settings.models.testConnection')}
                              </span>
                            </SemanticButton>
                            <SemanticButton
                              type="button"
                              className="settings-provider-delete-link"
                              semantic={{
                                id: `agentos.control.settings.models.provider.${provider.id}.delete`,
                                role: 'button',
                                label: t('omni.controls.settingsProviderDelete', { name: providerDisplayName(provider, t) }),
                                hint: { aliases: semanticAliases(t, 'omni.aliases.settingsProviderDelete') },
                                state: { providerId: provider.id, enabled: !busy },
                              }}
                              disabled={busy}
                              onClick={() => openDeleteConfirmDialog(pid)}
                            >
                              {t('settings.models.deleteProviderEntry')}
                            </SemanticButton>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </MultimodalGroup>
                )
              })}
            </div>
          </section>
        ) : null}

        {IS_DEV_BUILD ? (
          <details className="settings-section model-advanced" open={effectiveConfigSource==='env'}>
            <summary data-mm-label={t('settings.models.advanced')}>{t('settings.models.advanced')}</summary>
            <h2 id="settings-section-source-heading" className="settings-section-heading">
              {t('settings.models.configSource')}
            </h2>
            <div className="settings-group">
              <div className="settings-select-row">
                <div className="settings-field-row__meta">
                  <p className="settings-select-row__lede">
                    {configSource === 'settings'
                      ? t('settings.models.settingsFirstDesc')
                      : t('settings.models.envOnlyDesc')}
                  </p>
                </div>
                <div className="settings-select-wrap">
                  <select
                    disabled={saveDisabled}
                    id="claude-config-source"
                    className="settings-input settings-select"
                    value={configSource}
                    aria-labelledby="settings-section-source-heading"
                    aria-label={t('settings.models.configSourceRadiogroup')}
                    data-mm-label={t('settings.models.configSource')}
                    data-mm-exposure="value"
                    onChange={(event) => {
                      const prevSource = latestRef.current.configSource
                      const nextSource = event.target.value as ClaudeAgentConfigSource
                      latestRef.current.configSource = nextSource
                      setConfigSource(nextSource)
                      if (hydratedRef.current && !saveDisabled) {
                        void autoSave.saveNow(buildSettingsPayload({ configSource: nextSource }), {
                          previous: buildSettingsPayload({ configSource: prevSource }),
                          onRollback: (confirmed) => {
                            latestRef.current.configSource = confirmed.configSource
                            setConfigSource(confirmed.configSource)
                            setProviders(confirmed.providers)
                          },
                        })
                      }
                    }}
                  >
                    <option value="settings">{t('settings.models.settingsFirst')}</option>
                    <option value="env">{t('settings.models.envOnly')}</option>
                  </select>
                  <span className="settings-select-wrap__chevron" aria-hidden>
                    <IconInline name="chevron" />
                  </span>
                </div>
              </div>
            </div>
          </details>
        ) : null}

        {effectiveConfigSource === 'env' ? (
          <section className="settings-section" aria-labelledby="settings-section-env-heading">
            <h2 id="settings-section-env-heading" className="settings-section-heading">
              {t('settings.models.envHeading')}
            </h2>
            <p id="settings-section-env-desc" className="settings-section-caption">
              {t('settings.models.envCaption')}
            </p>
            <ul className="settings-env-tags" aria-describedby="settings-section-env-desc">
              {envStatusTags.map((tag) => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
          </section>
        ) : null}

        {status ? (
          <div className="settings-footer">
            <div className="settings-actions settings-actions--status-only">
              <span className="settings-status" id="claude-settings-status" role="status" aria-live="polite">
                {status}
              </span>
            </div>
          </div>
        ) : null}
      </form>
      <TokenUsageSection />
      {!saveDisabled && addProviderDialogOpen ? (
        <dialog
          ref={addProviderDialogRef}
          className={'settings-restart-dialog settings-provider-preset-dialog' + (accountEditor ? ' is-editing' : '')}
          onCancel={event=>{if(committingAccount.current) event.preventDefault()}}
          aria-labelledby="claude-provider-preset-dialog-title"
          onClose={closeAddProviderDialog}
          onClick={(event) => {
            if (!committingAccount.current && event.target === event.currentTarget) {
              addProviderDialogRef.current?.close()
            }
          }}
        >
          <div className="settings-restart-dialog__panel" onClick={(event) => event.stopPropagation()}>
            {accountEditor ? <ModelAccountForm key={accountEditor.id} initial={accountEditor}
              accounts={providers} editing={providers.some(p=>p.id===accountEditor.id)} cli={cliSettings}
              onBack={()=>setAccountEditor(undefined)} onClose={closeAddProviderDialog}
              onSave={provider=>commitAccount(provider.id,provider)} /> : <>
            <h3 id="claude-provider-preset-dialog-title" className="settings-restart-dialog__title">
              {t('settings.models.addProviderDialogTitle')}
            </h3>
            <p className="settings-restart-dialog__body">{t('settings.models.addProviderDialogBody')}</p>
            {providerPresetSource === 'remote' && <p className="settings-provider-preset-source">
              {t(
                providerPresetSource === 'remote'
                  ? 'settings.models.presetSourceRemote'
                  : 'settings.models.presetSourceLocal',
                { version: providerPresetVersion },
              )}
            </p>}
            <div className="settings-provider-preset-grid">
              {providerPresets.map((preset) => (
                <SemanticButton
                  key={preset.id}
                  type="button"
                  className="settings-provider-preset-card"
                  semantic={{
                    id: `agentos.control.settings.models.addPreset.${preset.id}`,
                    role: 'button',
                    label: t('omni.controls.settingsProviderPreset', { name: preset.name }),
                    hint: { aliases: [preset.name, preset.baseUrl, ...semanticAliases(t, 'omni.aliases.settingsProviderPreset')] },
                    state: { presetId: preset.id, baseUrl: preset.baseUrl, model: preset.model },
                  }}
                  onClick={() => addProvider(preset)}
                >
                  <span className="settings-provider-preset-card__title">{preset.name}</span>
                  <span className="settings-provider-preset-card__meta">{preset.baseUrl.split('/')[2] || preset.baseUrl}</span>
                </SemanticButton>
              ))}
              <SemanticButton
                type="button"
                className="settings-provider-preset-card"
                semantic={{
                  id: 'agentos.control.settings.models.addCustomProvider',
                  role: 'button',
                  label: t('omni.controls.settingsCustomProvider'),
                  hint: { aliases: semanticAliases(t, 'omni.aliases.settingsCustomProvider') },
                }}
                onClick={() => addProvider()}
              >
                <span className="settings-provider-preset-card__title">{t('settings.models.customProvider')}</span>
                <span className="settings-provider-preset-card__meta">{t('settings.models.customProviderMeta')}</span>
              </SemanticButton>
            </div>
            <div className="settings-restart-dialog__actions">
              <button type="button" className="btn btn-ghost" data-mm-label={t('settings.models.deleteDialogDismiss')} onClick={() => addProviderDialogRef.current?.close()}>
                {t('settings.models.deleteDialogDismiss')}
              </button>
            </div>
            </>}
          </div>
        </dialog>
      ) : null}
      {!saveDisabled && deleteConfirmDialogOpen ? (
        <dialog
          ref={deleteConfirmDialogRef}
          className="settings-restart-dialog"
          aria-labelledby="claude-provider-delete-dialog-title"
          onClose={closeDeleteConfirmDialog}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              deleteConfirmDialogRef.current?.close()
            }
          }}
        >
          <div className="settings-restart-dialog__panel" onClick={(event) => event.stopPropagation()}>
            <h3 id="claude-provider-delete-dialog-title" className="settings-restart-dialog__title">
              {t('settings.models.deleteDialogTitle')}
            </h3>
            <p className="settings-restart-dialog__body">
              {pendingDeleteProvider
                ? t('settings.models.deleteDialogBody', { name: providerDisplayName(pendingDeleteProvider, t) })
                : t('settings.models.deleteDialogBodyFallback')}
            </p>
            {pendingDeleteProvider && <ProviderImpact id={pendingDeleteProvider.id}/>}
            <div className="settings-restart-dialog__actions">
              <button type="button" className="btn btn-ghost" data-mm-label={t('settings.models.deleteDialogDismiss')} onClick={() => deleteConfirmDialogRef.current?.close()}>
                {t('settings.models.deleteDialogDismiss')}
              </button>
              <button type="button" className="btn btn-primary" data-mm-label={t('settings.models.deleteDialogConfirm')} onClick={confirmDeleteProvider}>
                {t('settings.models.deleteDialogConfirm')}
              </button>
            </div>
          </div>
        </dialog>
      ) : null}
    </section>
  )
}

/** `#settings/search` global WebSearch routing settings route */
export function GlobalWebSearchSettingsPage() {
  const { t } = useI18n()
  const [draftSettings, setDraftSettings] = useState<AgentWebSearchSettings>(DEFAULT_WEB_SEARCH_SETTINGS)
  const [status, setStatus] = useState('')
  const [testingProvider, setTestingProvider] = useState(false)
  const [providerTestResult, setProviderTestResult] = useState<AgentWebSearchProviderTestResult | null>(null)
  const searchLoadSeq = useRef(0)
  const testing = useRef(false)
  const [shownKey, setShownKey] = useState<number | null>(null)
  const [searchReady, setSearchReady] = useState(false)
  const draftRef = useRef<AgentWebSearchSettings>(DEFAULT_WEB_SEARCH_SETTINGS)
  const hydratedRef = useRef(false)
  draftRef.current = draftSettings

  const usingAgentOs = draftSettings.mode === 'agentos'
  const activeKeyProvider = draftSettings.provider === 'brave' || draftSettings.provider === 'tavily' ? draftSettings.provider : null
  const activeApiKeys = activeKeyProvider ? getWebSearchApiKeyPool(draftSettings, activeKeyProvider) : []
  const visibleApiKeys = activeApiKeys.length > 0 ? activeApiKeys : ['']
  const missingKey = usingAgentOs && !!activeKeyProvider && !activeApiKeys.some(key => key.trim())
  const credentialHint = getWebSearchCredentialHint(draftSettings, providerTestResult, t)

  const searchAutoSave = useAutoSave<AgentWebSearchSettings>({
    save: async (snapshot) => {
      const saveGlobalWebSearchSettings = window.desktop?.saveGlobalWebSearchSettings
      if (!saveGlobalWebSearchSettings) {
        return { ok: false, error: t('settings.search.bridgeUnavailable') }
      }
      const result = await saveGlobalWebSearchSettings(normalizeWebSearchSettingsDraft(snapshot))
      if (!result.ok) {
        return { ok: false, error: result.message }
      }
      // 不覆写 draftSettings，避免空 API Key 行被 normalize 吞掉或打断正在输入的光标
      return { ok: true }
    },
  })

  const applyDraftUpdate = useCallback(
    (
      updater: (current: AgentWebSearchSettings) => AgentWebSearchSettings,
      mode: 'immediate' | 'debounced' | 'local-only',
      options?: { discreteRollback?: boolean },
    ) => {
      const prev = draftRef.current
      const next = updater(prev)
      draftRef.current = next
      setProviderTestResult(null)
      setStatus('')
      if (mode !== 'debounced') setShownKey(null)
      setDraftSettings(next)
      if (!hydratedRef.current || mode === 'local-only') return
      if (mode === 'immediate') {
        void searchAutoSave.saveNow(
          next,
          options?.discreteRollback
            ? {
                previous: prev,
                onRollback: (confirmed) => {
                  draftRef.current = confirmed
                  setDraftSettings(confirmed)
                },
              }
            : undefined,
        )
      } else {
        searchAutoSave.scheduleSave(next)
      }
    },
    [searchAutoSave.saveNow, searchAutoSave.scheduleSave],
  )

  const updateWebSearchApiKeyPool = useCallback(
    (
      provider: AgentWebSearchProviderId,
      updater: (keys: string[]) => string[],
      mode: 'immediate' | 'debounced' | 'local-only',
    ) => {
      applyDraftUpdate(
        (current) => withWebSearchApiKeyPool(current, provider, updater(getWebSearchApiKeyPool(current, provider))),
        mode,
        { discreteRollback: true },
      )
    },
    [applyDraftUpdate],
  )

  const loadWebSearchSettings = useCallback(async () => {
    setStatus('')
    const seq = ++searchLoadSeq.current
    const getGlobalWebSearchSettings = window.desktop?.getGlobalWebSearchSettings
    if (!getGlobalWebSearchSettings) {
      setStatus(t('settings.search.bridgeUnavailable'))
      return
    }
    try {
      const result = await getGlobalWebSearchSettings()
      if (seq !== searchLoadSeq.current) return
      setSearchReady(result.ok)
      if (!result.ok) {
        setStatus(result.message)
        return
      }
      draftRef.current = result.settings
      setDraftSettings(result.settings)
      setProviderTestResult(null)
      hydratedRef.current = true
      setStatus('')
    } catch (error) {
      if (seq === searchLoadSeq.current) setStatus(error instanceof Error ? error.message : String(error))
    }
  }, [t])

  const testWebSearchProvider = async () => {
    if (!searchReady || !usingAgentOs || missingKey || testing.current) return
    const test = window.desktop?.testGlobalWebSearchProvider
    if (!test) {
      setStatus(t('settings.search.testBridgeUnavailable'))
      return
    }
    testing.current = true
    setTestingProvider(true)
    setProviderTestResult(null)
    setStatus('')
    try {
      await searchAutoSave.flush()
      if (searchAutoSave.getState().status === 'error' || !hydratedRef.current) return
      const result = await test(normalizeWebSearchSettingsDraft(draftRef.current))
      setProviderTestResult(result)
    } catch {
      setStatus(t('settings.search.testError'))
    } finally {
      testing.current = false
      setTestingProvider(false)
    }
  }

  useEffect(() => {
    void loadWebSearchSettings()
    return () => {
      hydratedRef.current = false
      ++searchLoadSeq.current
    }
  }, [loadWebSearchSettings])

  const locked = !searchReady || testingProvider
  const chooseProvider = (provider: AgentWebSearchProviderId) =>
    applyDraftUpdate(current => ({ ...current, provider }), 'immediate', { discreteRollback: true })
  useWorkspaceVoice(usingAgentOs && !locked && !searchAutoSave.isSaving && [draftSettings.provider], {
    searchService: ([name]) => {
      const provider = one(WEB_SEARCH_PROVIDERS, id => sameName(id, name) || sameName(t(`settings.search.provider.${id}.title`), name))
      if (!provider || !hydratedRef.current || searchAutoSave.hasPendingWork() || provider === draftRef.current.provider) return
      return voicePlan(provider, async () => {
        chooseProvider(provider)
        await searchAutoSave.flush()
        return draftRef.current.provider === provider && searchAutoSave.getState().status !== 'error'
      }, t(`settings.search.provider.${provider}.title`))
    },
  }, '[data-testid=web-search-provider-options]')
  const moveKey = (index: number, step: number) => {
    if (!activeKeyProvider) return
    updateWebSearchApiKeyPool(activeKeyProvider, keys => {
      const next = [...keys]
      next[index] = keys[index + step]
      next[index + step] = keys[index]
      return next
    }, 'immediate')
  }

  return (
    <section className="app-main-inner settings-page settings-page--search"
      id="panel-settings-search" data-testid="global-web-search-settings-page">
      <header className="settings-page-header settings-page-header--with-status">
        <div className="settings-page-header__main">
          <h1 className="app-main-heading">{t('settings.search.pageTitle')}</h1>
          <p className="settings-lede">{t('settings.search.pageLede')}</p>
        </div>
        <SaveStatusIndicator
          status={missingKey && searchAutoSave.status === 'saved' ? 'idle' : searchAutoSave.status}
          message={searchAutoSave.message}
          canRetry={searchAutoSave.canRetry}
          onRetry={() => void searchAutoSave.retry()}
          testId="global-web-search-save-status"
        />
      </header>
      {!searchReady ? (
        <div role={status ? 'alert' : 'status'} className="settings-inline-notice">
          {status || t('settings.agentMode.loading')}
          {status && <button className="btn btn-ghost" type="button" data-mm-label={t('settings.autoSave.retry')} onClick={() => void loadWebSearchSettings()}>
            {t('settings.autoSave.retry')}
          </button>}
        </div>
      ) : (
        <div className="settings-stack">
          <section aria-labelledby="settings-search-mode-heading">
            <h2 id="settings-search-mode-heading" className="settings-section-heading">
              {t('settings.search.boundaryHeading')}
            </h2>
            <div className="search-choices" role="radiogroup" aria-label={t('settings.search.modeAria')} data-testid="web-search-mode-options">
              {(['native', 'agentos'] as AgentWebSearchMode[]).map(mode => (
                <label className="search-choice" key={mode}>
                  <input type="radio" name="web-search-mode" value={mode} checked={draftSettings.mode === mode}
                    data-mm-label={t(`settings.search.mode.${mode}.title`)}
                    data-mm-aliases={t('settings.search.modeAria')} data-mm-exposure="value" disabled={locked}
                    onChange={() => applyDraftUpdate(current => ({ ...current, mode }), 'immediate', { discreteRollback: true })} />
                  <span>
                    <strong>{t(`settings.search.mode.${mode}.title`)}</strong>
                    <small>{t(`settings.search.mode.${mode}.description`)}</small>
                  </span>
                </label>
              ))}
            </div>
          </section>

          {usingAgentOs && (
            <section aria-labelledby="settings-search-provider-heading" data-testid="web-search-provider-options">
              <h2 id="settings-search-provider-heading" className="settings-section-heading">{t('settings.search.providerHeading')}</h2>
              <div className="search-choices search-choices--services" role="radiogroup" aria-label={t('settings.search.providerAria')}>
                {WEB_SEARCH_PROVIDERS.map(provider => (
                  <label className="search-choice" key={provider}>
                    <input type="radio" name="web-search-provider" value={provider}
                      checked={draftSettings.provider === provider} disabled={locked}
                      data-mm-label={t(`settings.search.provider.${provider}.title`)}
                      data-mm-aliases={t('settings.search.providerAria')} data-mm-exposure="value"
                      onChange={() => chooseProvider(provider)} />
                    <span>
                      <strong>{t(`settings.search.provider.${provider}.title`)}</strong>
                      <small>{t(`settings.search.provider.${provider}.description`)}</small>
                    </span>
                  </label>
                ))}
              </div>
              {activeKeyProvider && (
                <div className="search-credentials" data-testid="web-search-key-pool">
                  <div className="settings-field-row__label">
                    {t(`settings.search.${activeKeyProvider}ApiKeyPool`)}
                  </div>
                  <div className={'settings-field-row__hint' + (missingKey ? ' is-incomplete' : '')}
                    role="status" id="search-key-help" data-testid="web-search-key-status">{credentialHint}</div>
                  <div className="web-search-key-pool" role="list"
                    aria-label={t('settings.search.apiKeyPoolAria', { provider: t(`settings.search.provider.${activeKeyProvider}.title`) })}>
                    {visibleApiKeys.map((apiKey, index) => {
                      const keyLabel = t('settings.search.apiKeyPoolItemLabel', { index: index + 1 })
                      const revealed = shownKey === index
                      return (
                        <div className="web-search-key-pool__row" role="listitem" key={activeKeyProvider + index}
                          onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setShownKey(null) }}>
                          <input id={`web-search-${activeKeyProvider}-key-${index}`}
                            className="settings-input web-search-key-pool__input"
                            type={revealed ? 'text' : 'password'} autoComplete="off" autoCapitalize="none"
                            aria-label={keyLabel} aria-describedby="search-key-help" data-mm-label={keyLabel}
                            data-testid={`web-search-key-pool-input-${index}`} data-mm-sensitive="true"
                            value={apiKey} disabled={locked} spellCheck={false}
                            placeholder={t('settings.search.keyPlaceholder')}
                            onChange={event => {
                              const value = event.target.value
                              updateWebSearchApiKeyPool(activeKeyProvider, keys => {
                                const next = [...keys]
                                next[index] = value
                                return next
                              }, 'debounced')
                            }}
                            onBlur={() => void searchAutoSave.flush()} />
                          <div className="web-search-key-pool__actions">
                            <button type="button" className="btn btn-ghost btn-compact"
                              aria-pressed={revealed} data-mm-sensitive="true" disabled={locked || !apiKey}
                              onClick={() => setShownKey(revealed ? null : index)}>
                              {t(revealed ? 'settings.search.hideKey' : 'settings.search.showKey')}
                            </button>
                            {visibleApiKeys.length > 1 && ([-1, 1] as const).map(step => {
                              const title = t(step < 0 ? 'settings.search.apiKeyMoveUp' : 'settings.search.apiKeyMoveDown', { index: index + 1 })
                              return <button type="button" key={step} className="btn btn-ghost web-search-key-pool__button"
                                aria-label={title} title={title} data-mm-label={title}
                                disabled={locked || index + step < 0 || index + step >= visibleApiKeys.length}
                                onClick={() => moveKey(index, step)}>
                                <IconInline name={step < 0 ? 'arrowUp' : 'arrowDown'} />
                              </button>
                            })}
                            {(apiKey || visibleApiKeys.length > 1) && (
                              <button type="button" disabled={locked}
                                className="btn btn-ghost web-search-key-pool__button web-search-key-pool__button--danger"
                                aria-label={t('settings.search.apiKeyRemove', { index: index + 1 })}
                                title={t('settings.search.apiKeyRemove', { index: index + 1 })}
                                data-mm-label={t('settings.search.apiKeyRemove', { index: index + 1 })}
                                onClick={() => updateWebSearchApiKeyPool(activeKeyProvider, keys => keys.filter((_, i) => i !== index), 'immediate')}>
                                <IconInline name="trash" />
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  <div className="web-search-key-pool__footer">
                    <small className="settings-field-row__hint">{t('settings.search.providerCaption')}</small>
                    {visibleApiKeys.every(key => key.trim()) && (
                      <button type="button" className="btn btn-ghost btn-compact" disabled={locked}
                        data-mm-label={t('settings.search.apiKeyAdd')}
                        onClick={() => {
                          updateWebSearchApiKeyPool(activeKeyProvider, keys => [...keys, ''], 'local-only')
                          requestAnimationFrame(() => document.getElementById(`web-search-${activeKeyProvider}-key-${visibleApiKeys.length}`)?.focus())
                        }}>
                        <IconInline name="plus" />{t('settings.search.apiKeyAdd')}
                      </button>
                    )}
                  </div>
                </div>
              )}
              <div className="search-test">
                <button type="button" className="btn btn-secondary" data-testid="web-search-provider-test"
                  data-mm-label={testingProvider ? t('settings.search.testingShort') : t('settings.search.test')}
                  disabled={locked || missingKey || searchAutoSave.status === 'error'}
                  onClick={() => void testWebSearchProvider()}>
                  <IconInline name={providerTestResult?.ok ? 'check' : 'refresh'} />
                  {testingProvider ? t('settings.search.testingShort') : t('settings.search.test')}
                </button>
                <span role="status" className="settings-field-row__hint">
                  {providerTestResult ? (
                    <span className={providerTestResult.ok ? 'is-success' : 'is-error'} data-testid="web-search-provider-test-status">
                      {formatWebSearchProviderTestStatus(providerTestResult, t)}
                    </span>
                  ) : status || (testingProvider ? t('settings.search.testing') : t('settings.search.testHint'))}
                </span>
              </div>
            </section>
          )}
        </div>
      )}
    </section>
  )
}

function pruneStoredAnthropicOverlay(
  providers: ClaudeAgentModelProvider[],
  activeProviderId: string,
  overlayRaw: string,
): string {
  const provider = providers.find((p) => p.id === activeProviderId)
  const overlay = overlayRaw.trim()
  if (!provider || !overlay) return ''
  const primary = provider.model.trim()
  if (overlay === primary || !providerKnowsAnthropicModelId(provider, overlay)) return ''
  return overlay
}

function providerKnowsAnthropicModelId(provider: ClaudeAgentModelProvider, id: string): boolean {
  const m = id.trim()
  if (!m) return false
  return claudeModels(provider).includes(m)
}

function providerDisplayName(
  provider: ClaudeAgentModelProvider,
  t: (path: string, vars?: Record<string, string | number>) => string,
): string {
  return provider.name || provider.model || t('settings.models.unnamedModel')
}

function activeProviderModel(provider: ClaudeAgentModelProvider, overlay: string): string {
  return overlay.trim() || provider.model || provider.defaultSonnetModel || provider.defaultOpusModel || provider.defaultHaikuModel
}

function providerHasConfiguredCredential(provider: ClaudeAgentModelProvider): boolean {
  return Boolean(provider.hasStoredCredential || provider.apiKey.trim() || provider.authToken.trim())
}

function providerSupportsAnyImages(provider: ClaudeAgentModelProvider): boolean {
  return Boolean(
    provider.modelSupportsImages ||
    provider.defaultHaikuSupportsImages ||
    provider.defaultSonnetSupportsImages ||
    provider.defaultOpusSupportsImages
  )
}

function providerMeta(
  provider: ClaudeAgentModelProvider,
  t: (path: string, vars?: Record<string, string | number>) => string,
): string {
  const primaryModel =
    provider.model || provider.defaultSonnetModel || provider.defaultOpusModel || provider.defaultHaikuModel
  const parts = [
    primaryModel,
    providerImageSupportSummary(provider, t),
    providerHasConfiguredCredential(provider) ? t('settings.models.apiKeySet') : '',
  ].filter(Boolean)

  return parts.length ? parts.join(' · ') : t('settings.models.metaNoCredentials')
}

function providerImageSupportSummary(
  provider: ClaudeAgentModelProvider,
  t: (path: string, vars?: Record<string, string | number>) => string,
): string {
  const rows = [
    { model: provider.defaultHaikuModel, supportsImages: provider.defaultHaikuSupportsImages },
    { model: provider.defaultSonnetModel, supportsImages: provider.defaultSonnetSupportsImages },
    { model: provider.defaultOpusModel, supportsImages: provider.defaultOpusSupportsImages },
  ].filter((row) => row.model.trim())
  const enabled = rows.filter((row) => row.supportsImages).length
  if (!enabled) return ''
  return t('settings.models.metaSupportsImageCount', { enabled, total: rows.length || 3 })
}

function createEnvStatusTags(
  snapshot: ClaudeAgentSettingsSnapshot,
  t: (path: string, vars?: Record<string, string | number>) => string,
): string[] {
  const env = snapshot.env
  const modelMapping = [
    env.defaultHaikuModel ? `Haiku ${env.defaultHaikuModel}` : '',
    env.defaultSonnetModel ? `Sonnet ${env.defaultSonnetModel}` : '',
    env.defaultOpusModel ? `Opus ${env.defaultOpusModel}` : '',
  ]
    .filter(Boolean)
    .join(' / ')

  return [
    env.hasApiKey
      ? t('settings.models.envApiKeySet')
      : env.hasAuthToken
        ? t('settings.models.envAuthTokenSet')
        : t('settings.models.envCredentialsUnset'),
    env.baseUrl ? t('settings.models.envBaseUrlValue', { value: env.baseUrl }) : t('settings.models.envBaseUrlDefault'),
    env.model ? t('settings.models.envModelValue', { value: env.model }) : t('settings.models.envModelDefault'),
    env.supportsImages ? t('settings.models.envImagesOn') : t('settings.models.envImagesOff'),
    modelMapping ? t('settings.models.envMappingValue', { value: modelMapping }) : t('settings.models.envMappingDefault'),
  ]
}
