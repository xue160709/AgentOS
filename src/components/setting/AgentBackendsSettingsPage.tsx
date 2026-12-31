/** 模型账号与各工具的本机配置共享全局设置页。 */
import { useWorkspaceVoice, voicePlan } from '../../multimodal/workspace-voice'
import { useEffect, useState, useRef, useSyncExternalStore } from 'react'
import {
  CLI_AGENT_BACKEND_IDS,
  type CliAgentBackendConfig,
  type CliAgentBackendId,
  type CliAgentBackendSettings,
} from '../../claude-chat-types'
import { useI18n } from '../../i18n/i18n'
import { createAutoSaveController } from '../../hooks/useAutoSave'
import { backendDisplayName } from '../../model-pick'
import { ClaudeAgentSettingsPage } from './ClaudeAgentSettingsPage'
import { SaveStatusIndicator } from '../SaveStatusIndicator'
import { CliBackendSettingsPanel } from './CliBackendSettingsPanel'

import type { ToolAction, ToolsSnapshot } from '../../cli-tools'
import { supportedTools } from '../../shared-models'

// 当前配置的模型合并和手工编辑共享同一窗口级草稿与队列。
const listeners = new Set<() => void>()
const announcedInstalls = new Set<CliAgentBackendId>()
const notify = () => listeners.forEach((listener) => listener())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
// 排队中的快照可能早于另一行的安装完成。只提交用户实际编辑的行。
const dirty = new WeakSet<CliAgentBackendConfig>()
let reloadRequested = false
let draft: CliAgentBackendSettings | null = null
let loading: Promise<void> | null = null
let loadFailed = false
const autoSave = createAutoSaveController<CliAgentBackendSettings>({
  save: async (snapshot) => {
    if (!window.claudeChat?.saveBackendSettings) throw new Error('Backend settings bridge unavailable')
    const changed = CLI_AGENT_BACKEND_IDS.filter((id) => dirty.has(snapshot.backends[id]))
    if (!changed.length) return
    const saved = await window.claudeChat.saveBackendSettings(snapshot, changed)
    for (const id of changed) dirty.delete(snapshot.backends[id])
    if (!draft) return
    const backends = { ...saved.backends }
    for (const id of CLI_AGENT_BACKEND_IDS) {
      if (dirty.has(draft.backends[id])) backends[id] = draft.backends[id]
    }
    draft = { ...saved, backends }
  },
  onStateChange: notify,
})

function loadSettings() {
  if (loading) {
    reloadRequested = true
    return
  }
  if (autoSave.hasPendingWork() || autoSave.getState().status === 'error') return
  const before = draft
  loadFailed = false
  notify()
  loading = Promise.resolve()
    .then(async () => {
      const loaded = await window.claudeChat?.getBackendSettings?.()
      if (draft !== before) return
      if (!loaded || !CLI_AGENT_BACKEND_IDS.every((id) => loaded.backends?.[id]))
        throw new Error('Missing CLI settings')
      draft = loaded
    })
    .catch(() => {
      if (draft !== before) return
      draft = null
      loadFailed = true
    })
    .finally(() => {
      loading = null
      notify()
      if (reloadRequested) {
        reloadRequested = false
        loadSettings()
      }
    })
}

function applyCliUpdate(
  backendId: CliAgentBackendId,
  updater: (prev: CliAgentBackendConfig) => CliAgentBackendConfig,
  mode: 'immediate' | 'debounced',
  options?: { discreteRollback?: boolean },
) {
  if (!draft) return
  const previous = draft
  const config = updater(previous.backends[backendId])
  if (config === previous.backends[backendId]) return
  dirty.add(config)
  draft = { ...previous, backends: { ...previous.backends, [backendId]: config } }
  notify()
  if (mode === 'debounced') {
    autoSave.scheduleSave(draft)
    return
  }
  void autoSave.saveNow(
    draft,
    options?.discreteRollback
      ? {
          previous,
          onRollback: (confirmed) => {
            if (!draft || draft.backends[backendId] !== config) return
            dirty.delete(config)
            draft = { ...draft, backends: { ...draft.backends, [backendId]: confirmed.backends[backendId] } }
            notify()
          },
        }
      : undefined,
  )
}

type Id = CliAgentBackendId

export function AgentBackendsSettingsPage() {
  const { t } = useI18n()
  const requested = () =>
    CLI_AGENT_BACKEND_IDS.find((id) => window.location.hash === '#settings/general/' + id)
  const [active, setActive] = useState<Id | undefined>(requested)
  const [snapshot, setSnapshot] = useState<ToolsSnapshot>({ sequence: -1, tools: {} })
  const [unavailable, setUnavailable] = useState(false)
  const [confirm, setConfirm] = useState<{ id: Id; action: 'install' | 'update'; mirror?: string }>()
  const [personal, setPersonal] = useState<Id>()
  const dialog = useRef<HTMLDialogElement>(null)
  const settings = useSyncExternalStore(subscribe, () => draft)
  const failed = useSyncExternalStore(subscribe, () => loadFailed)
  const save = useSyncExternalStore(subscribe, autoSave.getState)
  const receive = (next: ToolsSnapshot) => {
    setSnapshot((prev) => (next.sequence >= prev.sequence ? next : prev))
    setUnavailable(false)
  }
  const command = async (action: ToolAction, id?: Id) => {
    if (action !== 'cancel' && action !== 'account' && !action.endsWith('Git')) {
      await autoSave.flush()
      if (autoSave.getState().status === 'error') return
    }
    try {
      const result = await window.claudeChat?.manageTools?.({ action, id })
      if (result) receive(result)
      if (action === 'inspect' || action === 'check' || action === 'account' || action === 'login')
        loadSettings()
      if (action === 'inspect' && id) void command('account', id)
      return result
    } catch {
      setUnavailable(true)
    }
  }
  const revealTool = (id: Id) => {
    requestAnimationFrame(() => {
      const el = document.getElementById('model-tool-' + id)
      if (!el) return
      const action = el.querySelector<HTMLElement>('[data-tool-next]:not(:disabled)')
        ?? el.querySelector<HTMLElement>('button:not(:disabled)')
      ;(action ?? el).scrollIntoView({ block: 'nearest' })
      action?.focus({ preventScroll: true })
    })
  }
  const focusTool = (id: Id) => {
    setActive(id)
    revealTool(id)
  }
  // 首次打开时，哈希变化可能早于异步配置返回。只在工具行首次可用时补定位。
  const ready = Boolean(settings)
  useEffect(() => {
    const id = requested()
    if (ready && id) revealTool(id)
  }, [ready])
  useEffect(() => {
    if (confirm) dialog.current?.showModal()
    else dialog.current?.close()
  }, [confirm])
  useEffect(() => {
    loadSettings()
    const navigate = () => {
      const id = requested()
      if (id) focusTool(id)
      else setActive(undefined)
    }
    const flush = () => {
      void autoSave.flush()
    }
    const visibility = () => {
      if (document.hidden) flush()
    }
    const unsubscribe = window.claudeChat?.onToolsChanged?.((next) => {
      receive(next)
    })
    void command('inspect')
    if (requested()) navigate()
    window.addEventListener('hashchange', navigate)
    window.addEventListener('blur', flush)
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      flush()
      unsubscribe?.()
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('blur', flush)
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  useEffect(() => {
    let completed: Id | undefined
    for (const id of CLI_AGENT_BACKEND_IDS) {
      const tool = snapshot.tools[id]
      if (!tool) continue
      if (tool.notice !== 'installed') announcedInstalls.delete(id)
      else if (!announcedInstalls.has(id)) {
        announcedInstalls.add(id)
        completed = id
      }
    }
    if (!completed) return
    if (!requested()) setActive(completed)
    void autoSave.flush().then(loadSettings)
  }, [snapshot])

  // 只在设置可见时检查已启用的安装。切换路径、登录返回或从终端回来时刷新。
  const probeKeys = useRef(new Map<Id, string>())
  useEffect(() => {
    if (!settings || save.status === 'saving') return
    for (const id of CLI_AGENT_BACKEND_IDS) {
      const config = settings.backends[id]
      const tool = snapshot.tools[id]
      if (!config.enabled || !config.installed || !tool?.path) {
        probeKeys.current.delete(id)
        continue
      }
      if (tool.operation || (tool.phase === 'checking' && !tool.version)) continue
      const key = JSON.stringify([
        tool.path,
        tool.version,
        config.executablePath,
        config.profile,
        config.provider,
        config.defaultModel,
      ])
      if (probeKeys.current.get(id) === key) continue
      probeKeys.current.set(id, key)
      void command('account', id)
    }
  }, [settings, snapshot, save.status])
  useEffect(() => {
    const refresh = () => {
      if (document.hidden) return
      for (const id of probeKeys.current.keys()) void command('account', id)
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])

  const noneInstalled = settings && CLI_AGENT_BACKEND_IDS.every((id) => !settings.backends[id].installed)
  const noneEnabled = settings && CLI_AGENT_BACKEND_IDS.every(id =>
    !settings.backends[id].installed || !settings.backends[id].enabled)
  const git = snapshot.git
  const gitBusy = git && git.phase !== 'idle'
  const checkLabel = t(noneInstalled ? 'settings.tools.inspect' : 'settings.tools.check')
  const checking = Object.values(snapshot.tools).some((state) => state?.phase === 'checking')
  useWorkspaceVoice(!!settings && !checking && !confirm, {
    checkUpdates: () => voicePlan('check', async () => !!await command('check')),
  }, '[data-testid=tools-check]')
  return (
    <ClaudeAgentSettingsPage cliSettings={settings ?? undefined} onFindTool={focusTool}>
      {(accounts, add) => (
        <>
          <section className="settings-section model-tools" aria-labelledby="model-tools-title">
            <div className="settings-section-header">
              <h2 className="settings-section-heading" id="model-tools-title">
                {t('settings.models.tools')}
              </h2>
              <div className="model-tool-actions">
                <SaveStatusIndicator
                  status={save.status}
                  message={save.message}
                  canRetry={save.canRetry}
                  onRetry={() => void autoSave.retry()}
                  testId="cli-tools-save-status"
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-compact"
                  disabled={checking || !settings}
                  data-testid="tools-check"
                  data-mm-label={checkLabel}
                  onClick={() => void command('check')}
                >
                  {checking ? t('settings.tools.checking') : checkLabel}
                </button>
              </div>
            </div>
            <p className="settings-section-caption">
              {t(noneInstalled ? 'settings.tools.start' : noneEnabled ? 'settings.tools.enableHint' : 'settings.models.toolsHint')}
            </p>
            {unavailable && (
              <p role="alert" className="model-hint">
                {t('settings.tools.unavailable')}
              </p>
            )}
            {!settings && (
              <div role={failed ? 'alert' : 'status'}>
                {failed ? t('settings.cli.loadFailed') : t('settings.agentMode.loading')}
                {failed && (
                  <button
                    data-mm-label={t('settings.autoSave.retry')}
                    type="button"
                    className="btn btn-ghost"
                    onClick={loadSettings}
                  >
                    {t('settings.autoSave.retry')}
                  </button>
                )}
              </div>
            )}
            <div className="settings-provider-list">
              {settings &&
                CLI_AGENT_BACKEND_IDS.map((id) => {
                  const config = settings.backends[id]
                  const label = backendDisplayName(id)
                  const state = snapshot.tools[id]
                  const selected = active === id
                  const missing = config.installed === false
                  const busy = Boolean(state && state.phase !== 'idle')
                  const updating = busy && Boolean(state?.operation)
                  const canCancel =
                    updating &&
                    !(
                      state &&
                      ['brew', 'bun', 'pnpm', 'yarn'].includes(state.origin) &&
                      state.phase === 'installing'
                    )
                  const account = state?.account ?? 'checking'
                  const needsLogin = account === 'signedOut' || account === 'expired'
                  const connection =
                    state?.connected === undefined
                      ? 'checking'
                      : state.connected
                        ? 'connected'
                        : 'disconnected'
                  const manual = state?.guided || state?.origin === 'manual'
                  const invalid = missing && Boolean(config.executablePath)
                  const currentCopy = state?.copies?.find((copy) => copy.path === state.path)
                  const pick = (path: string) =>
                    applyCliUpdate(id, (prev) => ({ ...prev, executablePath: path }), 'immediate', {
                      discreteRollback: true,
                    })
                  const hasUpdate = state?.updateAvailable && !missing
                  const action = missing ? 'install' : 'update'
                  const version = missing ? '' : state?.version
                  const reason = state?.problem
                  const status =
                    busy && state
                      ? t(`settings.tools.${state.phase}`) +
                        (state.percent === undefined ? '' : ' ' + state.percent + '%')
                      : invalid
                        ? t('settings.tools.invalidPath')
                        : currentCopy?.incompatible
                          ? t('settings.tools.incompatible')
                          : missing
                            ? t('settings.models.notInstalled')
                            : hasUpdate
                              ? t('settings.tools.available', { version: state.latest ?? '' })
                              : state?.latest && version
                                ? t('settings.tools.latest')
                                : t(config.enabled ? 'settings.cli.enabled' : 'settings.cli.disabled')
                  const matches = accounts.filter((a) =>
                    a.sharedModels
                      ? supportedTools(a.sharedModels).some((tool) => tool === id)
                      : id === 'claude-code',
                  )
                  const more = t('settings.tools.more', { name: label })
                  const signIn = !missing && config.enabled && needsLogin && id !== 'deepseek-harness' && (
                    <button className="btn btn-secondary btn-compact" data-tool-next=""
                      data-mm-label={t('settings.tools.login', { name: label })} type="button" disabled={busy}
                      onClick={() => void command('login', id)}>
                      {t('settings.tools.login', { name: label })}
                    </button>
                  )
                  const toggle = () => {
                    void autoSave.flush()
                    setPersonal(undefined)
                    setActive(selected ? undefined : id)
                  }
                  const manage = (
                    <button
                      className="model-tool-more"
                      type="button"
                      aria-label={more}
                      title={more}
                      data-mm-label={more}
                      aria-expanded={selected}
                      aria-controls={'panel-' + id}
                      onClick={toggle}
                    >
                      ···
                    </button>
                  )
                  return (
                    <div
                      className="model-tool"
                      key={id}
                      id={'model-tool-' + id}
                      data-testid={'tool-' + id}
                      data-phase={state?.phase ?? 'idle'}
                    >
                      <div className={'model-tool-heading' + (missing ? ' is-missing' : '')}>
                        <div className="model-tool-name">
                          <div className="model-tool-identity">
                            <strong>{label}</strong>
                            {!missing && config.enabled && (
                              <span
                                className="model-tool-health"
                                role="status"
                                data-testid={'health-' + id}
                                data-connection={connection}
                              >
                                {t(`settings.tools.connection.${connection}`)}
                                {account !== 'checking' && ' · ' + t(`settings.tools.account.${account}`)}
                              </span>
                            )}
                          </div>
                          <span className="model-tool-state" role="status">
                            {[version, status, missing && !busy && !invalid && t(`settings.tools.setup.${id}`)].filter(Boolean).join(' · ')}
                          </span>
                        </div>
                        <div className="model-tool-actions">
                          {!selected && signIn}
                          {missing && manage}
                          {canCancel ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-compact"
                              data-mm-label={t('settings.tools.cancel')}
                              onClick={() => void command('cancel', id)}
                            >
                              {t('settings.tools.cancel')}
                            </button>
                          ) : (
                            !busy &&
                            ((missing && !invalid) || hasUpdate) && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-compact model-tool-action"
                                data-testid={action + '-' + id}
                                aria-label={t(!missing && manual ? 'settings.tools.guide' : `settings.tools.${action}`) + ' ' + label}
                                data-tool-next={missing ? '' : undefined}
                                data-mm-label={t(`settings.tools.${action}`) + ' ' + label}
                                onClick={() =>
                                  manual && !missing
                                    ? void command('website', id)
                                    : setConfirm({ id, action })
                                }
                              >
                                {t(!missing && manual ? 'settings.tools.guide' : `settings.tools.${action}`)}
                              </button>
                            )
                          )}
                          {!missing && manage}
                          {!missing && (
                            <label className="settings-switch-control model-tool-switch">
                              <input
                                type="checkbox"
                                className="settings-switch-input"
                                role="switch"
                                data-tool-next={!config.enabled ? '' : undefined}
                                aria-label={t('settings.cli.enable', { name: label })}
                                data-mm-label={t('settings.cli.enable', { name: label })}
                                checked={config.enabled}
                                disabled={updating}
                                onChange={(event) => {
                                  const enabled = event.currentTarget.checked
                                  applyCliUpdate(id, (prev) => ({ ...prev, enabled }), 'immediate', {
                                    discreteRollback: true,
                                  })
                                }}
                              />
                              <span className="settings-switch-track" aria-hidden="true">
                                <span className="settings-switch-thumb" />
                              </span>
                            </label>
                          )}
                        </div>
                      </div>
                      {reason && (
                        <div role="alert" className="model-tool-notice">
                          <span>{t(`settings.tools.error.${reason}`)}</span>
                          {state?.mirrorVersion && !invalid && (
                            <button
                              type="button"
                              className="model-tool-link"
                              data-testid={'mirror-' + id}
                              data-mm-label={t('settings.tools.mirror')}
                              disabled={busy}
                              onClick={() => setConfirm({ id, action, mirror: state.mirrorVersion })}
                            >
                              {t('settings.tools.mirror')}
                            </button>
                          )}
                          <button
                            type="button"
                            className="model-tool-link"
                            data-mm-label={t('settings.autoSave.retry')}
                            onClick={() =>
                              missing && !invalid ? setConfirm({ id, action }) : void command('check', id)
                            }
                          >
                            {t(missing && !invalid ? 'settings.autoSave.retry' : 'settings.tools.detect')}
                          </button>
                          <button
                            type="button"
                            className="model-tool-link"
                            data-mm-label={t('settings.tools.website')}
                            onClick={() => void command(reason === 'node' ? 'node' : 'website', id)}
                          >
                            {reason === 'node' ? 'Node.js' : t('settings.tools.website')}
                          </button>
                        </div>
                      )}
                      {state?.notice &&
                        !busy &&
                        (config.enabled || (state.notice !== 'installed' && state.notice !== 'signedIn')) && (
                          <p className="model-tool-notice" role="status">
                            {t(`settings.tools.${state.notice}`)}
                          </p>
                        )}
                      {selected && (
                        <div className="model-tool-panel" id={'panel-' + id}>
                          <div className="model-tool-actions">
                            {signIn}
                            {!missing && config.enabled && id !== 'antigravity' && (
                              <button
                                className="btn btn-secondary btn-compact"
                                type="button"
                                data-mm-label={t('settings.tools.personal')}
                                onClick={() => (matches.length ? setPersonal(id) : add())}
                              >
                                {t('settings.tools.personal')}
                              </button>
                            )}
                            {(['inspect', 'releaseNotes', 'website'] as const).map((item) => (
                              <button
                                key={item}
                                type="button"
                                className="btn btn-ghost btn-compact"
                                data-mm-label={t(`settings.tools.${item}`)}
                                disabled={item === 'inspect' && busy}
                                onClick={() => void command(item, id)}
                              >
                                {t(`settings.tools.${item}`)}
                              </button>
                            ))}
                          </div>
                          {personal === id && matches.length > 0 && (
                            <p className="model-hint">
                              {t('settings.tools.personalHelp', {
                                tool: label,
                                names: matches.map((a) => a.name).join('、'),
                              })}
                            </p>
                          )}
                          {manual && !missing && (
                            <p className="model-hint">{t('settings.tools.manualHint')}</p>
                          )}
                          {!missing && state?.path && (
                            <p className="model-hint model-tool-path">
                              {t(`settings.tools.origin.${state.origin}`)} · {state.path}
                            </p>
                          )}
                          {missing && config.executablePath && (
                            <button
                              type="button"
                              className="model-tool-link"
                              data-mm-label={t('settings.tools.resetPath')}
                              data-tool-next="" data-testid={'reset-path-' + id}
                              disabled={updating}
                              onClick={() =>
                                applyCliUpdate(id, (prev) => ({ ...prev, executablePath: '' }), 'immediate', {
                                  discreteRollback: true,
                                })
                              }
                            >
                              {t('settings.tools.resetPath')}
                            </button>
                          )}
                          <details className="model-advanced">
                            <summary data-mm-label={t('settings.models.advanced')}>
                              {t('settings.models.advanced')}
                            </summary>
                            <fieldset disabled={updating}>
                              {Boolean(state?.copies?.length || config.executablePath) && (
                                <div
                                  className="model-copy-list"
                                  role="group"
                                  aria-label={t('settings.tools.copies')}
                                >
                                  <strong>{t('settings.tools.copies')}</strong>
                                  <label>
                                    <input
                                      type="radio"
                                      name={'copy-' + id}
                                      data-testid={'auto-' + id}
                                      data-mm-label={t('settings.tools.auto')}
                                      checked={!config.executablePath}
                                      onChange={() => pick('')}
                                    />
                                    {t('settings.tools.auto')}
                                  </label>
                                  {state?.copies?.map((copy) => (
                                    <label key={copy.path}>
                                      <input
                                        type="radio"
                                        name={'copy-' + id}
                                        checked={config.executablePath === copy.path}
                                        data-mm-label={label + ' ' + copy.path}
                                        disabled={!copy.version || copy.incompatible}
                                        onChange={() => pick(copy.path)}
                                      />
                                      <span>
                                        {[
                                          copy.version || t('settings.tools.broken'),
                                          t(`settings.tools.origin.${copy.origin}`),
                                          copy.incompatible && t('settings.tools.incompatible'),
                                          copy.recommended && t('settings.tools.recommended'),
                                          state.path === copy.path && t('settings.tools.current'),
                                        ]
                                          .filter(Boolean)
                                          .join(' · ')}
                                        <small className="model-tool-path">{copy.path}</small>
                                      </span>
                                    </label>
                                  ))}
                                </div>
                              )}
                              <CliBackendSettingsPanel
                                accountLabel={
                                  config.enabled ? t(`settings.tools.account.${account}`) : undefined
                                }
                                backendId={id}
                                config={config}
                                saveStatus={save.status}
                                saveMessage={save.message}
                                canRetry={save.canRetry}
                                onRetry={() => void autoSave.retry()}
                                onChangeImmediate={(updater, options) =>
                                  applyCliUpdate(id, updater, 'immediate', options)
                                }
                                onChangeDebounced={(updater) => applyCliUpdate(id, updater, 'debounced')}
                                onFlush={() => void autoSave.flush()}
                              />
                            </fieldset>
                          </details>
                        </div>
                      )}
                    </div>
                  )
                })}
            </div>
            {git && (
              <div className="settings-provider-list optional-tool" id="settings-git">
                <div className="model-tool" data-testid="tool-git" data-phase={git.phase}>
                  <div className="model-tool-heading">
                    <div className="model-tool-name">
                      <div className="model-tool-identity">
                        <strong>{t('settingsNav.git')}</strong>
                        <span className="model-tool-state">{t('settings.tools.gitShared')}</span>
                      </div>
                      <span className="model-tool-state" role="status" title={git.path}>
                        {gitBusy
                          ? t(`settings.tools.${git.phase}`) + (git.percent == null ? '' : ' ' + git.percent + '%')
                          : git.version
                            ? git.version + ' · ' + t(git.managed ? 'settings.tools.gitManaged' : 'settings.tools.gitSystem')
                            : t('settings.tools.origin.missing')}
                      </span>
                    </div>
                    <div className="model-tool-actions">
                      {git.installing ? (
                        <button type="button" className="btn btn-ghost btn-compact"
                          data-mm-label={t('settings.tools.cancel') + ' Git'}
                          onClick={() => void command('cancelGit')}>{t('settings.tools.cancel')}</button>
                      ) : (
                        <>
                          {!git.path && !gitBusy && (
                            <button type="button" className="btn btn-secondary btn-compact"
                              aria-label={t('settings.tools.install') + ' Git'} data-mm-label={t('settings.tools.install') + ' Git'}
                              onClick={() => void command('installGit')}>{t('settings.tools.install')}</button>
                          )}
                          <button type="button" className="btn btn-ghost btn-compact" disabled={gitBusy}
                            data-mm-label={t('settings.tools.inspect') + ' Git'}
                            onClick={() => void command('inspectGit')}>{t('settings.tools.inspect')}</button>
                        </>
                      )}
                    </div>
                  </div>
                  {git.problem && <div className="model-tool-notice" role="alert">
                    {t(git.problem === 'network' ? 'settings.tools.gitNetwork' : `settings.tools.error.${git.problem}`)}
                  </div>}
                </div>
              </div>
            )}
          </section>
          <dialog
            ref={dialog}
            className="settings-restart-dialog"
            aria-labelledby="tool-confirm-title"
            onCancel={() => setConfirm(undefined)}
          >
            {confirm && (
              <div className="settings-restart-dialog__panel">
                <h3 className="settings-restart-dialog__title" id="tool-confirm-title">
                  {t(`settings.tools.${confirm.action}`)} {backendDisplayName(confirm.id)}
                </h3>
                {confirm.mirror && (
                  <p className="settings-restart-dialog__body">
                    {t('settings.tools.mirrorHint', { version: confirm.mirror })}
                  </p>
                )}
                <p className="settings-restart-dialog__body">{t(`settings.tools.${confirm.action}Hint`)}</p>
                {confirm.id === 'deepseek-harness' && confirm.action === 'install' && (
                  <p className="model-hint">{t('settings.tools.runtime')}</p>
                )}
                {confirm.action === 'update' && (
                  <p className="model-hint model-tool-path">
                    {snapshot.tools[confirm.id]?.version} →{' '}
                    {confirm.mirror ?? snapshot.tools[confirm.id]?.latest} ·{' '}
                    {snapshot.tools[confirm.id]?.path}
                  </p>
                )}
                <div className="settings-restart-dialog__actions">
                  <button
                    type="button"
                    data-mm-label={t('settings.tools.cancel')}
                    className="btn btn-ghost"
                    onClick={() => setConfirm(undefined)}
                  >
                    {t('settings.tools.cancel')}
                  </button>
                  <button
                    type="button"
                    data-testid="tool-confirm"
                    data-mm-label={t(`settings.tools.${confirm.action}`)}
                    className="btn btn-primary"
                    onClick={() => {
                      setConfirm(undefined)
                      void command(
                        confirm.mirror
                          ? confirm.action === 'install'
                            ? 'mirrorInstall'
                            : 'mirrorUpdate'
                          : confirm.action,
                        confirm.id,
                      )
                    }}
                  >
                    {t(`settings.tools.${confirm.action}`)}
                  </button>
                </div>
              </div>
            )}
          </dialog>
        </>
      )}
    </ClaudeAgentSettingsPage>
  )
}
