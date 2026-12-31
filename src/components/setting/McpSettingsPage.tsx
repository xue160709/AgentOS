import { one, sameName, useWorkspaceVoice, voicePlan } from '../../multimodal/workspace-voice'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AgentMcpServerConfig as Server,
  AgentMcpGlobalSettings,
  McpAction,
  McpExampleItem,
} from '../../desktop-types'
import type { ClaudeAgentStatusSnapshot } from '../../claude-chat-types'
import { useAutoSave } from '../../hooks/useAutoSave'
import { useI18n } from '../../i18n/i18n'
import { IconInline } from '../../icon-inline'
import {
  canRememberMcpTool,
  enabledFor,
  MCP_PRESETS,
  mcpName,
  mcpDisplayName as display,
  mcpRisk,
  mcpConnectionView,
  mcpSupported,
  newMcpServer,
  needsMcpRepair,
  presetFor,
  type McpPreset,
} from '../../mcp-connections'
import { SaveStatusIndicator } from '../SaveStatusIndicator'
import type { AgentSettingsPanelId, WorkspaceProject } from '../types'
import { McpConnectionForm, McpImport } from './McpConnectionForm'
import '../../styles/mcp-connections.css'

type Props = {
  activeProject: WorkspaceProject
  projects: WorkspaceProject[]
  agentStatus: ClaudeAgentStatusSnapshot | null
  onOpenAgentSettings: (panel: AgentSettingsPanelId) => void
  onTryMcp: (prompt: string) => void
}
type Page =
  | { kind: 'list' | 'add' }
  | { kind: 'url' | 'json'; text?: string }
  | { kind: 'details'; id: string }
  | {
      kind: 'form'
      initial: Server
      imported?: Server[]
      preset?: McpPreset
      copied?: boolean
      replaceToken?: boolean
      origin?: { kind: 'url' | 'json'; text: string }
    }
type GlobalMcpOperation = 'idle' | 'saving' | 'testing' | 'login' | 'logout' | 'example'

function SymbolMark({ preset, local }: { preset?: McpPreset; local?: boolean }) {
  const paths: Record<string, React.ReactNode> = {
    learn: (
      <>
        <path fill="#f25022" d="M2 2h9.4v9.4H2z" />
        <path fill="#7fba00" d="M12.6 2H22v9.4h-9.4z" />
        <path fill="#00a4ef" d="M2 12.6h9.4V22H2z" />
        <path fill="#ffb900" d="M12.6 12.6H22V22h-9.4z" />
      </>
    ),
    deepwiki: (
      <g fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round">
        <path d="M2 4l10 4 10-4v13l-10 4-10-4zM12 8v13" />
        <path d="M6 2l6 2.5L18 2" />
      </g>
    ),
    notion: (
      <g stroke="currentColor" fill="none" strokeWidth="1.7" strokeLinejoin="round">
        <path d="M2 3l16-1 4 3v16L6 22l-4-4zM2 3l4 3v16M6 6l16-1" />
        <path d="M10 18V9l7 9V9" strokeWidth="2.1" />
      </g>
    ),
    github: (
      <path
        fill="currentColor"
        d="M12 1a11 11 0 0 0-3.5 21.4c.5.1.7-.2.7-.5v-2c-3 .6-3.7-1.3-3.7-1.3-.5-1.2-1.2-1.5-1.2-1.5-1-.7.1-.7.1-.7 1.1.1 1.7 1.1 1.7 1.1 1 1.7 2.6 1.2 3.2.9.1-.7.4-1.2.7-1.5-2.5-.3-5.1-1.2-5.1-5.4 0-1.2.4-2.2 1.1-3-.1-.3-.5-1.4.1-2.9 0 0 .9-.3 3.1 1.1a10.7 10.7 0 0 1 5.6 0c2.1-1.4 3-1.1 3-1.1.7 1.5.3 2.6.2 2.9.7.8 1.1 1.8 1.1 3 0 4.2-2.6 5.1-5.1 5.4.4.4.8 1 .8 2.1v2.9c0 .3.2.6.7.5A11 11 0 0 0 12 1"
      />
    ),
    aws: (
      <>
        <text x="1" y="13" fontSize="12" fontWeight="600" fill="currentColor">
          aws
        </text>
        <path d="M2 16q9 6 19 0m-4 0 4-1-1 4" stroke="#ed9414" strokeWidth="1.7" fill="none" strokeLinecap="round" />
      </>
    ),
    cloudflare: <path fill="#f6821f" d="M1 18a4 4 0 0 1 4-5 6.7 6.7 0 0 1 13.4-.9A4.8 4.8 0 0 1 23 18z" />,
  }
  return (
    <span aria-hidden="true" className={'mcp-mark is-' + (preset?.key ?? 'other')}>
      {preset ? <svg viewBox="0 0 24 24">{paths[preset.key]}</svg> : <IconInline name={local ? 'laptop' : 'globe'} />}
    </span>
  )
}

function source(server: Server) {
  if (server.transport === 'stdio') return server.command
  try {
    return new URL(server.url).host
  } catch {
    return server.name
  }
}

export function GlobalMcpSettingsPage({ activeProject, projects, agentStatus, onOpenAgentSettings, onTryMcp }: Props) {
  const { t, locale } = useI18n()
  const [settings, setSettings] = useState<AgentMcpGlobalSettings>()
  const [page, setPage] = useState<Page>({ kind: 'list' })
  const [operation, setGlobalMcpOperation] = useState<GlobalMcpOperation>('idle')
  const [status, setGlobalMcpStatus] = useState('')
  const [error, setError] = useState('')
  const [example, setExample] = useState<McpExampleItem[]>([])
  useEffect(() => {
    if (example.length) document.querySelector('.mcp-result')?.scrollIntoView({ block: 'nearest' })
  }, [example])
  const revision = useRef<string | undefined>(undefined)
  const response = useRef<AgentMcpGlobalSettings | undefined>(undefined)
  const opId = useRef(0)
  const pending = useRef('')
  const heading = useRef<HTMLHeadingElement>(null)
  const root = activeProject.pathMissing ? '' : activeProject.path
  const servers = settings?.mcpServers ?? []
  const current = page.kind === 'details' ? servers.find((server) => server.id === page.id) : undefined
  const preset = current && presetFor(current)
  const viewFor = (server: Server) =>
    mcpConnectionView(server, root, settings?.mcpServerProbeCache[server.name], agentStatus)
  const currentView = current && viewFor(current)
  const probe = currentView?.probe
  const inlineTesting = page.kind === 'list' && operation === 'testing'
  const supported = mcpSupported(agentStatus)
  const active = (server: Server) => enabledFor(server, root)
  const busy = operation !== 'idle'
  const key = (text: string, vars?: Record<string, string | number>) => t(`settings.mcp.${text}`, vars)

  const adopt = useCallback((value: AgentMcpGlobalSettings) => {
    revision.current = value.revision
    setSettings(value)
  }, [])
  const load = useCallback(
    async (seq: number) => {
      const result = await window.desktop?.getGlobalMcpSettings?.()
      if (seq !== opId.current) return
      if (!result?.ok) throw Error(result?.message || t('settings.mcp.bridgeUnavailable'))
      adopt(result.settings)
      return result.settings
    },
    [adopt, t],
  )
  const reload = useCallback(() => {
    const seq = ++opId.current
    setError('')
    void load(seq).catch((e) => {
      if (seq === opId.current) setError(e.message)
    })
  }, [load])
  useEffect(() => {
    reload()
    return () => {
      ++opId.current
      if (pending.current) void window.desktop?.cancelMcpOperation?.(pending.current)
    }
  }, [reload])
  useEffect(() => {
    heading.current?.closest('section')?.scrollIntoView({ block: 'start' })
    if (page.kind !== 'url' && page.kind !== 'json') heading.current?.focus({ preventScroll: true })
  }, [page.kind])

  function go(next: Page) {
    save.reset()
    setError('')
    setGlobalMcpStatus('')
    setExample([])
    setPage(next)
  }
  const home = () => go({ kind: 'list' })
  const open = (s: Server) => go({ kind: 'details', id: s.id! })
  const changed = () => {
    window.dispatchEvent(new CustomEvent('agentos:project-agent-settings-changed', { detail: { projectPath: root } }))
    window.dispatchEvent(new CustomEvent('agentos:global-mcp-settings-changed'))
  }

  const save = useAutoSave<Server[]>({
    save: async (mcpServers) => {
      const result = await window.desktop?.saveGlobalMcpSettings?.({ mcpServers, revision: revision.current })
      if (!result?.ok) return { ok: false, error: result?.message || key('bridgeUnavailable') }
      response.current = result.settings
      adopt(result.settings)
      changed()
      return { ok: true }
    },
  })
  function cancel() {
    ++opId.current
    if (pending.current) void window.desktop?.cancelMcpOperation?.(pending.current)
    pending.current = ''
    setGlobalMcpOperation('idle')
    setGlobalMcpStatus(key('cancelled'))
    reload()
  }

  async function operate(server: Server, kind: 'test' | McpAction) {
    if (pending.current) return
    const seq = ++opId.current
    pending.current = server.id!
    setError('')
    setExample([])
    setGlobalMcpStatus('')
    try {
      if (kind !== 'test') {
        setGlobalMcpOperation(kind)
        setGlobalMcpStatus(
          kind === 'login' ? key('signingIn') : kind === 'example' ? key('exampleBusy') : key('savingShort'),
        )
        const result = await window.desktop?.mcpAction?.(kind, server, root)
        if (seq !== opId.current) return
        if (!result?.ok) throw Error(result?.message || key('bridgeUnavailable'))
        if (kind === 'example') {
          setExample(result.output ?? [])
          setGlobalMcpStatus('')
          return
        }
        const fresh = await load(seq)
        if (seq !== opId.current) return
        changed()
        if (kind === 'logout') {
          setGlobalMcpStatus('')
          return
        }
        const updated = fresh?.mcpServers.find((item) => item.id === server.id)
        if (!updated) throw Error(key('failed'))
        server = updated
      }
      setGlobalMcpOperation('testing')
      setGlobalMcpStatus(t('settings.mcp.testing', { name: display(server) }))
      const result = await window.desktop?.testGlobalMcpServer?.(server)
      if (seq !== opId.current) return
      if (!result) throw Error(key('bridgeUnavailable'))
      if (!result.ok && !result.snapshot) throw Error(result.message)
      await load(seq)
      if (seq !== opId.current) return
      setGlobalMcpStatus('')
      changed()
    } catch (e) {
      if (seq === opId.current) {
        setGlobalMcpStatus('')
        setError(e instanceof Error ? e.message : key('failed'))
      }
    } finally {
      if (seq === opId.current) {
        pending.current = ''
        setGlobalMcpOperation('idle')
      }
    }
  }

  async function persist(next: Server[], after?: (confirmed: Server[]) => void) {
    if (busy || pending.current) return
    const seq = ++opId.current
    setGlobalMcpOperation('saving')
    setError('')
    setGlobalMcpStatus('')
    setExample([])
    response.current = undefined
    await save.saveNow(next)
    if (seq !== opId.current) return
    setGlobalMcpOperation('idle')
    const confirmed = response.current as AgentMcpGlobalSettings | undefined
    if (!confirmed || save.getState().status === 'error') return
    after?.(confirmed.mcpServers)
  }

  function commit(items: Server[], login: boolean, saveOnly: boolean) {
    const isNew = !items[0].id
    const next = isNew ? [...servers, ...items] : servers.map((s) => (s.id === items[0].id ? items[0] : s))
    void persist(next, (saved) => {
      if (saveOnly) {
        home()
        setGlobalMcpStatus(key('added', { count: items.length }))
        return
      }
      const server = saved.find((s) => s.name === items[0].name)
      if (!server) return
      open(server)
      void operate(server, login ? 'login' : 'test')
    })
  }
  function scopeLabel(server: Server) {
    const exceptions = Object.entries(server.projectOverrides ?? {})
    if (!server.projectPaths) {
      const count = exceptions.filter(([, enable]) => !enable).length
      return count ? key('allExcept', { count }) : key('allShort')
    }
    const paths = new Set(server.projectPaths)
    for (const [path, enabled] of exceptions)
      if (enabled) paths.add(path)
      else paths.delete(path)
    if (!paths.size) return key('none')
    if (paths.size === 1) {
      const project = projects.find((p) => paths.has(p.path))
      if (project) return key('onlyNamed', { name: project.name })
    }
    return key('onlyCount', { count: paths.size })
  }
  async function switchProject(server: Server) {
    if (busy || !root) return
    const enabled = !active(server)
    if (enabled && server.transport === 'stdio' && !window.confirm(key('confirmRun', { name: server.command }))) return
    const seq = ++opId.current
    setGlobalMcpOperation('saving')
    setError('')
    setGlobalMcpStatus('')
    setExample([])
    try {
      const before = await window.desktop?.getAgentModeSettings?.(root)
      if (seq !== opId.current) return
      if (!before?.ok) throw Error(before?.message || key('bridgeUnavailable'))
      const version = before.mcpServerVersions?.[server.name]
      const target = before.settings.mcpServers.find((s) => s.id === server.id)
      if (!version || !target || target.configSignature !== server.configSignature || target.enabled === enabled)
        throw Error(key('refreshConflict'))
      const result = await window.desktop?.saveAgentModeSettings?.(root, {
        expectedMcpVersion: version,
        mcpServerOverrides: { [server.name]: { enabled } },
      })
      if (seq !== opId.current) return
      if (!result?.ok) throw Error(result?.message || key('bridgeUnavailable'))
      await load(seq)
      if (seq !== opId.current) return
      changed()
      setGlobalMcpStatus(key(enabled ? 'enabledHere' : 'disabledHere', { name: activeProject.name }))
    } catch (error) {
      if (seq === opId.current) setError(error instanceof Error ? error.message : key('failed'))
    } finally {
      if (seq === opId.current) setGlobalMcpOperation('idle')
    }
  }
  const toggle = (server: Server) => {
    if (!server.enabled && server.transport === 'stdio' && !window.confirm(key('confirmRun', { name: server.command })))
      return
    void persist(servers.map((s) => (s.id === server.id ? { ...s, enabled: !s.enabled } : s)))
  }
  const remove = (server: Server) => {
    if (!window.confirm(t('settings.mcp.deleteConfirm', { name: display(server) }))) return
    void persist(
      servers.filter((s) => s.id !== server.id),
      home,
    )
  }
  function duplicate(server: Server) {
    const initial = {
      ...newMcpServer(root, mcpName(server.name + '-copy', servers)),
      transport: server.transport,
      command: server.command,
      args: server.args.filter((v) => !v.includes('••••')),
      url: server.url.includes('••••') ? '' : server.url,
      cwd: server.cwd,
      alwaysLoad: server.alwaysLoad,
    }
    go({ kind: 'form', initial, copied: true })
  }
  const add = (p: McpPreset) =>
    go({ kind: 'form', initial: newMcpServer(root, mcpName(p.key, servers), p.url), preset: p })
  const edit = (server: Server, replaceToken: boolean) => go({ kind: 'form', initial: server, replaceToken })
  const manual = () => go({ kind: 'form', initial: { ...newMcpServer(root, '', ''), transport: 'http' } })

  function connectionSummary(server: Server, details = false) {
    const { kind, currentCount, probe: last } = viewFor(server)
    const testing = operation === 'testing' && pending.current === server.id
    const hasGuidance =
      details && (kind === 'testFailed' || kind === 'repair' || (kind === 'auth' && last?.status === 'needs-auth'))
    const help =
      kind === 'connected' && typeof currentCount === 'number'
        ? currentCount === 0
          ? key('loadedNone')
          : key('loadedCount', { count: currentCount })
        : key('stateHelp.' + kind)
    const history =
      last?.status === 'connected'
        ? key('lastPassed', { count: last.tools.length })
        : last?.status === 'failed'
          ? key('lastTestFailed')
          : last?.status === 'needs-auth'
            ? key('lastTestAuth')
            : undefined
    return (
      <div className="mcp-copy" role="status" aria-atomic="true">
        <div className="mcp-connection-title">
          {!details && <strong>{display(server)}</strong>}
          <span className="mcp-state" data-state={kind} data-testid={'mcp-state-' + server.name}>
            {key('state.' + kind)}
          </span>
          <small>
            {[server.enabled && scopeLabel(server), server.signedIn && key('signedIn')].filter(Boolean).join(' · ')}
          </small>
        </div>
        {!hasGuidance && <span className="mcp-state-help">{help}</span>}
        <small>
          {testing ? (
            key('testWait')
          ) : history && last ? (
            <>
              {history} ·{' '}
              <time dateTime={last.checkedAt}>
                {new Date(last.checkedAt).toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US')}
              </time>
            </>
          ) : (
            key('notTested')
          )}
          {!details && ' · ' + source(server)}
        </small>
      </div>
    )
  }

  function testButton(server: Server, inline = false) {
    if (!server.enabled || needsMcpRepair(server)) return null
    const canCancel = inlineTesting && inline && pending.current === server.id
    const label = inline
      ? key(canCancel ? 'cancelTest' : 'test')
      : operation === 'saving'
        ? t('settings.mcp.savingShort')
        : operation === 'testing'
          ? t('settings.mcp.testingShort')
          : key('test')
    const accessibleLabel = inline ? label + ' ' + display(server) : label
    return (
      <button
        type="button"
        data-mm-label={accessibleLabel}
        aria-label={accessibleLabel}
        data-mm-sensitive="true"
        className="btn btn-ghost btn-compact"
        data-testid={inline ? 'mcp-test-' + server.name : 'mcp-test'}
        data-testing={canCancel}
        disabled={busy && !canCancel}
        onClick={() => {
          if (canCancel) return cancel()
          if (server.transport !== 'stdio' || window.confirm(key('confirmRun', { name: server.command })))
            void operate(server, 'test')
        }}
      >
        {!canCancel && <IconInline name="refresh" />}
        {label}
      </button>
    )
  }
  const title =
    page.kind === 'list'
      ? key('pageTitle')
      : page.kind === 'details' && current
        ? display(current)
        : page.kind === 'form'
          ? page.replaceToken
            ? key('authRepair')
            : page.preset
              ? key('connectNamed', { name: page.preset.title })
              : page.initial.id
                ? key('edit')
                : page.imported
                  ? key('preview')
                  : key('byManual')
          : page.kind === 'url'
            ? key('byLink')
            : page.kind === 'json'
              ? key('byJson')
              : key('add')
  const lede =
    page.kind === 'list'
      ? key('pageLede', { name: activeProject.name })
      : page.kind === 'form' && page.preset
        ? key('preset.' + page.preset.key)
        : page.kind === 'url'
          ? key('linkHint')
          : page.kind === 'json'
            ? key('jsonHint')
            : page.kind === 'form' && !page.imported
              ? page.replaceToken
                ? key('tokenRepairHint', { name: display(page.initial) })
                : key('manualHint')
              : current
                ? source(current)
                : ''
  const remaining = MCP_PRESETS.filter((p) => !servers.some((s) => presetFor(s) === p))
  const choices = page.kind === 'add' ? MCP_PRESETS : remaining
  const enabled = current && active(current)
  const loginable =
    current?.transport !== 'stdio' &&
    !current?.signedIn &&
    !Object.keys(current?.headers ?? {}).some((h) => h.toLowerCase() === 'authorization')
  const hasTestedTools = probe?.status === 'connected' && probe.tools.length > 0
  const needsAuth =
    currentView?.kind === 'auth' ||
    (currentView?.kind !== 'connected' && probe?.status === 'needs-auth') ||
    (!!current?.requiresLogin && !current.signedIn)
  const showDemo =
    current &&
    preset?.demo &&
    canRememberMcpTool(current, preset.demo.name) &&
    probe?.tools.some((tool) => tool.name === preset.demo?.name)
  const hasError = currentView?.kind !== 'connected' && (probe?.status === 'failed' || probe?.status === 'needs-auth')
  const repairRequired = current && needsMcpRepair(current)
  const replaceToken = !!(
    current &&
    !repairRequired &&
    current.transport !== 'stdio' &&
    !loginable &&
    !current.signedIn &&
    (needsAuth ||
      (probe?.issue === 'env' &&
        Object.entries(current.headers).some(([k, v]) => k.toLowerCase() === 'authorization' && v.includes('${'))))
  )
  const editLabel = repairRequired ? key('fix') : replaceToken ? key('authRepair') : hasError ? key('fix') : key('edit')
  useEffect(() => {
    if (save.status === 'error' || error) heading.current?.closest('section')?.scrollIntoView({ block: 'start' })
  }, [save.status, error])
  const origin = page.kind === 'form' ? page.origin : undefined
  const back = page.kind === 'form' && page.initial.id ? () => open(page.initial) : origin ? () => go(origin) : home
  const tools = useRef<HTMLDetailsElement>(null)
  useWorkspaceVoice(!busy && (page.kind === 'list' || !!current) && [page.kind, current?.id, root], {
    mcpDetails: ([name]) => {
      const match = one(servers, item => sameName(item.name, name) || sameName(display(item), name))
      if (!match?.id || (current && current.id !== match.id)) return
      const last = viewFor(match).probe
      if (last?.status !== 'connected' || !last.tools.length) return
      return voicePlan([match.id, last.tools.map(tool => tool.name)], async ({ wait }) => {
        if (!current) open(match)
        if (!await wait(() => tools.current?.dataset.server === match.id)) return false
        const node = tools.current
        if (!node || node.dataset.server !== match.id) return false
        node.open = true
        node.scrollIntoView({ block: 'nearest' })
        return node.open && !!node.querySelector('.mcp-copy')
      })
    },
  }, '#panel-settings-mcp')
  const backLabel = origin ? key('changeInput') : key(page.kind === 'form' && page.initial.id ? 'backEdit' : 'back')
  return (
    <section
      className="app-main-inner settings-page settings-page--mcp mcp-center"
      id="panel-settings-mcp"
      data-testid="global-mcp-settings-page"
    >
      {page.kind !== 'list' && (
        <button
          data-mm-label={backLabel}
          type="button"
          className="btn btn-ghost btn-compact mcp-back"
          disabled={busy}
          onClick={back}
        >
          <IconInline name="back" />
          {backLabel}
        </button>
      )}
      <header className="settings-page-header mcp-header">
        <div>
          <h1 ref={heading} tabIndex={-1} className="app-main-heading">
            {title}
          </h1>
          {lede && <p className="settings-lede">{lede}</p>}
        </div>
        {page.kind === 'list' && (
          <button
            data-mm-label={key('add')}
            type="button"
            className="btn btn-primary"
            data-testid="mcp-add"
            disabled={!settings || busy}
            onClick={() => go({ kind: 'add' })}
          >
            <IconInline name="plus" />
            {key('add')}
          </button>
        )}
      </header>
      <div
        className="mcp-feedback"
        hidden={inlineTesting || (!!settings && !status && !error && save.status === 'idle')}
      >
        <SaveStatusIndicator status={save.status} message={save.message} testId="global-mcp-save-status" />
        {status && <p role="status">{status}</p>}
        {busy && operation !== 'saving' && (
          <button
            data-mm-label={key('cancel')}
            className="btn btn-ghost btn-compact"
            onClick={cancel}
            data-testid="mcp-cancel"
          >
            {key('cancel')}
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        {!settings && !error && <p role="status">{key('loading')}</p>}
        {((!settings && error) || save.status === 'error') && (
          <button
            data-mm-label={key('retry')}
            className="btn btn-ghost"
            onClick={() => {
              save.reset()
              home()
              reload()
            }}
          >
            {key('retry')}
          </button>
        )}
      </div>
      {activeProject.pathMissing && (
        <p className="mcp-warning" data-testid="mcp-settings-no-project-empty">
          {key('noProjectTitle')} · {key('noProjectBody')}
        </p>
      )}
      {settings && (
        <>
          {!supported && (
            <div className="mcp-warning">
              <strong>{key('unsupported')}</strong>
              <p>{key('useClaude')}</p>
              <a data-mm-label={key('models')} href="#settings/general/claude-code">
                {key('models')}
              </a>
            </div>
          )}
          {page.kind === 'list' && servers.length > 0 && (
            <section className="mcp-section">
              <div className="settings-section-header">
                <h2 className="settings-section-heading">
                  {key('connected')} · {servers.length}
                </h2>
                <button
                  data-mm-label={key('permissions')}
                  className="btn btn-ghost btn-compact"
                  onClick={() => onOpenAgentSettings('mcp')}
                  data-testid="mcp-project-permissions"
                  disabled={busy || !root}
                >
                  {key('permissions')}
                </button>
              </div>
              <div className="mcp-list" data-testid="mcp-connections">
                {servers.map((server) => (
                  <div className="mcp-line mcp-connection" key={server.id}>
                    <SymbolMark preset={presetFor(server)} local={server.transport === 'stdio'} />
                    {connectionSummary(server)}
                    <div className="mcp-connection-actions">
                      {testButton(server, true)}
                      <button
                        data-mm-label={key('manage') + ' ' + display(server)}
                        type="button"
                        className="btn btn-ghost btn-compact"
                        disabled={busy}
                        data-testid={'mcp-manage-' + server.name}
                        aria-label={key('manage') + ' ' + display(server)}
                        onClick={() => open(server)}
                      >
                        {key('manage')}
                        <IconInline name="forward" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
          {(page.kind === 'list' || page.kind === 'add') && (
            <>
              {page.kind === 'add' && (
                <div className="mcp-methods">
                  <button
                    data-mm-label={key('byLink')}
                    type="button"
                    onClick={() => go({ kind: 'url' })}
                    data-testid="mcp-link"
                  >
                    <IconInline name="link" />
                    {key('byLink')}
                  </button>
                  <button
                    data-mm-label={key('byJson')}
                    type="button"
                    onClick={() => go({ kind: 'json' })}
                    data-testid="mcp-json"
                  >
                    <IconInline name="code" />
                    {key('byJson')}
                  </button>
                  <button data-mm-label={key('byManual')} type="button" onClick={manual} data-testid="mcp-manual">
                    <IconInline name="settings" />
                    {key('byManual')}
                  </button>
                </div>
              )}
              {!!choices.length && (
                <section className="mcp-section">
                  <h2 className="settings-section-heading">{key('recommended')}</h2>
                  {servers.length === 0 && <p className="mcp-note">{key('recommendedHint')}</p>}
                  <div className="mcp-list mcp-presets">
                    {choices.map((item) => (
                      <div className="mcp-line" key={item.key}>
                        <SymbolMark preset={item} />
                        <div className="mcp-copy">
                          <strong>{item.title}</strong>
                          <span>{key('preset.' + item.key)}</span>
                        </div>
                        <small className="mcp-method">{key(item.auth ?? 'free')}</small>
                        <button
                          data-mm-label={key('connectNamed', { name: item.title })}
                          type="button"
                          className="btn btn-ghost btn-compact"
                          aria-label={key('connectNamed', { name: item.title })}
                          data-testid={'mcp-preset-' + item.key}
                          disabled={busy}
                          onClick={() => add(item)}
                        >
                          {key('connect')}
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
          {(page.kind === 'url' || page.kind === 'json') && (
            <McpImport
              kind={page.kind}
              root={root}
              existing={servers}
              text={page.text}
              onPreview={(items, text) =>
                go({
                  kind: 'form',
                  initial: items[0],
                  imported: items,
                  preset: page.kind === 'url' ? presetFor(items[0]) : undefined,
                  origin: { kind: page.kind, text },
                })
              }
            />
          )}
          {page.kind === 'form' && (
            <McpConnectionForm
              activeProject={activeProject}
              projects={projects}
              existing={servers}
              initial={page.initial}
              imported={page.imported}
              preset={page.preset}
              copied={page.copied}
              replaceToken={page.replaceToken}
              busy={busy}
              onCommit={commit}
            />
          )}
          {current && (
            <div className="mcp-details" data-testid="mcp-details">
              <div className="mcp-group">
                <div className="mcp-line mcp-connection">
                  <SymbolMark preset={preset} local={current.transport === 'stdio'} />
                  {connectionSummary(current, true)}
                  {testButton(current)}
                </div>
                {repairRequired && (
                  <div className="mcp-warning">
                    <p>{key('legacyRepair')}</p>
                  </div>
                )}
                {hasError && current.enabled && (
                  <div className="mcp-warning" data-testid="mcp-recovery-hint">
                    <p>
                      {probe.issue === 'protocol' && current.transport === 'stdio'
                        ? key('localCheck')
                        : probe.issue
                          ? key('issue.' + probe.issue)
                          : probe.error}
                    </p>
                    {probe.issue === 'env' && <code>{probe.error}</code>}
                  </div>
                )}
                <div className="mcp-actions">
                  {repairRequired ? null : !current.enabled ? (
                    <button
                      data-mm-label={key('enable')}
                      data-testid="mcp-enable"
                      data-mm-sensitive="true"
                      disabled={busy}
                      className="btn btn-primary"
                      onClick={() => toggle(current)}
                    >
                      {key('enable')}
                    </button>
                  ) : root ? (
                    <button
                      type="button"
                      data-testid="mcp-project-toggle"
                      data-mm-label={key(enabled ? 'disableHere' : 'enableHere')}
                      data-mm-sensitive="true"
                      disabled={busy}
                      className={enabled ? 'btn btn-ghost' : 'btn btn-primary'}
                      onClick={() => void switchProject(current)}
                    >
                      {key(enabled ? 'disableHere' : 'enableHere')}
                    </button>
                  ) : null}
                  {current.enabled &&
                    (loginable || current.signedIn) &&
                    (needsAuth || preset?.auth === 'oauth' || current.signedIn) && (
                      <button
                        data-testid="mcp-login"
                        data-mm-label={key(current.signedIn ? 'relogin' : 'login')}
                        data-mm-sensitive="true"
                        className={needsAuth ? 'btn btn-primary' : 'btn btn-ghost'}
                        disabled={busy}
                        onClick={() => void operate(current, 'login')}
                      >
                        {key(current.signedIn ? 'relogin' : 'login')}
                      </button>
                    )}
                  <button
                    data-mm-label={editLabel}
                    className={
                      repairRequired || (hasError && !(needsAuth && (loginable || current.signedIn)))
                        ? 'btn btn-primary'
                        : 'btn btn-ghost'
                    }
                    disabled={busy}
                    data-testid="mcp-edit"
                    onClick={() => edit(current, replaceToken)}
                  >
                    {editLabel}
                  </button>
                  <button
                    data-mm-label={key('permissions')}
                    className="btn btn-ghost"
                    disabled={busy || !root}
                    onClick={() => onOpenAgentSettings('mcp')}
                  >
                    {key('permissions')}
                  </button>
                </div>
              </div>
              {hasTestedTools && enabled && !needsAuth && (supported || showDemo) && (
                <div className="mcp-group">
                  <h2 className="settings-section-heading">
                    {key(!showDemo && agentStatus?.health === 'unconfigured' ? 'nextStep' : 'try')}
                  </h2>
                  {showDemo && preset && (
                    <>
                      <p className="mcp-note">
                        {preset.key === 'learn' ? key('learnHint') : key('demoHint', { name: preset.title })}
                      </p>
                      <div className="mcp-actions">
                        <button
                          data-mm-label={key('demo.' + preset.key)}
                          data-mm-sensitive="true"
                          className="btn btn-primary"
                          data-testid="mcp-example"
                          disabled={busy}
                          onClick={() => void operate(current, 'example')}
                        >
                          <IconInline name="play" />
                          {key('demo.' + preset.key)}
                        </button>
                      </div>
                      {example.length > 0 && (
                        <div className="mcp-result" role="status" data-testid="mcp-result">
                          <strong>{key('result')}</strong>
                          <ol>
                            {example.map((row, i) => (
                              <li key={i}>
                                {row.url ? (
                                  <a data-mm-label={row.title} href={row.url} target="_blank" rel="noreferrer noopener">
                                    {row.title}
                                  </a>
                                ) : (
                                  <span>{row.title}</span>
                                )}
                                {row.detail && <small>{row.detail}</small>}
                              </li>
                            ))}
                          </ol>
                        </div>
                      )}
                    </>
                  )}
                  {supported &&
                    (!agentStatus ? (
                      <p className="mcp-note">{key('statusUnknown')}</p>
                    ) : agentStatus.health === 'unconfigured' ? (
                      <a
                        data-testid="mcp-setup-model"
                        data-mm-label={key('noModel')}
                        href="#settings/general/claude-code"
                      >
                        {key('noModel')}
                      </a>
                    ) : (
                      <>
                        <div className="mcp-actions">
                          <button
                            data-mm-label={key('tryInChat')}
                            className="btn btn-ghost"
                            disabled={busy}
                            data-testid="mcp-chat"
                            onClick={() =>
                              onTryMcp(key('prompt.' + (preset?.key ?? 'custom'), { name: display(current) }))
                            }
                          >
                            <IconInline name="message" />
                            {key('tryInChat')}
                          </button>
                          <small>{key('draftOnly')}</small>
                        </div>
                      </>
                    ))}
                </div>
              )}
              {hasTestedTools && (
                <details ref={tools} data-server={current.id} className="mcp-group mcp-tools">
                  <summary data-mm-label={key('tools')}>
                    {key('tools')} · {probe.tools.length}
                  </summary>
                  {probe.tools.map((tool) => (
                    <div key={tool.name} className="mcp-copy">
                      <strong>{tool.name}</strong>
                      <span>{key('risk.' + (canRememberMcpTool(current, tool.name) ? 'read' : mcpRisk(tool)))}</span>
                      <small>{tool.description || key('noDescription')}</small>
                    </div>
                  ))}
                </details>
              )}
              <div className="mcp-actions">
                {current.enabled && (
                  <button
                    data-mm-label={key('disable')}
                    data-testid="mcp-disable"
                    data-mm-sensitive="true"
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={() => toggle(current)}
                  >
                    {key('disable')}
                  </button>
                )}
                {current.signedIn && (
                  <button
                    data-testid="mcp-logout"
                    data-mm-label={key('logout')}
                    data-mm-sensitive="true"
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(key('logoutConfirm'))) void operate(current, 'logout')
                    }}
                  >
                    {key('logout')}
                  </button>
                )}
                <button
                  data-mm-label={key('copy')}
                  data-testid="mcp-copy"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => duplicate(current)}
                >
                  {key('copy')}
                </button>
                <button
                  data-mm-label={key('remove')}
                  data-mm-sensitive="true"
                  className="btn btn-ghost mcp-remove"
                  disabled={busy}
                  data-testid="mcp-remove"
                  onClick={() => remove(current)}
                >
                  {key('remove')}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
