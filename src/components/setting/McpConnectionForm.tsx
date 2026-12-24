import { useState, type FormEvent } from 'react'
import type { AgentMcpServerConfig as Server } from '../../desktop-types'
import { useI18n } from '../../i18n/i18n'
import {
  importMcp,
  mcpName,
  newMcpServer,
  presetFor,
  validMcpName,
  validMcpUrl,
  type McpPreset,
} from '../../mcp-connections'
import type { WorkspaceProject } from '../types'

type Props = {
  activeProject: WorkspaceProject
  projects: WorkspaceProject[]
  existing: Server[]
  initial: Server
  preset?: McpPreset
  copied?: boolean
  replaceToken?: boolean
  busy: boolean
  onCommit: (servers: Server[], login: boolean, saveOnly: boolean) => void
}
type Draft = { server: Server; args: string; headers: string; env: string; selected: boolean }
type Scope = 'current' | 'some' | 'all'
const lines = (fields: Record<string, string>) =>
  Object.entries(fields)
    .map(([k, v]) => k + '=' + v)
    .join('\n')
const draftOf = (server: Server): Draft => ({
  server,
  args: server.args.join('\n'),
  headers: lines(server.headers),
  env: lines(server.env),
  selected: true,
})
function parseFields(text: string) {
  const entries = new Map<string, string>()
  for (const row of text.split(/\r?\n/)) {
    if (!row.trim()) continue
    const eq = row.indexOf('=')
    const key = row.slice(0, eq).trim()
    if (eq < 1 || !key || entries.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) return null
    entries.set(key, row.slice(eq + 1).trim())
  }
  return Object.fromEntries(entries)
}

export function McpImport({
  kind,
  root,
  existing,
  onPreview,
  text: initialText,
}: {
  kind: 'url' | 'json'
  root: string
  existing: Server[]
  text?: string
  onPreview: (servers: Server[], text: string) => void
}) {
  const { t } = useI18n()
  const [text, setText] = useState(initialText ?? '')
  const [error, setError] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    try {
      if (kind === 'json') onPreview(importMcp(text, root), text)
      else {
        if (!validMcpUrl(text.trim())) throw Error('address')
        const url = new URL(text.trim())
        const address = text.includes('${') ? text.trim() : url.href
        const server = newMcpServer(root, mcpName(url.hostname.replace(/^(?:mcp|api)\./, ''), existing), address)
        const preset = presetFor(server)
        if (preset) server.name = mcpName(preset.key, existing)
        if (/\/sse\/?$/i.test(url.pathname)) server.transport = 'sse'
        onPreview([server], text)
      }
    } catch (err) {
      setError(t(`settings.mcp.issue.${err instanceof Error ? err.message : 'shape'}`))
    }
  }
  const label = kind === 'url' ? t('settings.mcp.address') : t('settings.mcp.jsonTitle')
  const props = {
    autoFocus: true,
    className: 'settings-input',
    spellCheck: false,
    value: text,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setError('')
      setText(e.target.value)
    },
  }
  return (
    <form className="mcp-form" onSubmit={submit} data-testid="mcp-import">
      <label>
        {label}
        {kind === 'url' ? (
          <input
            data-mm-label={label}
            data-mm-sensitive="true"
            {...props}
            placeholder="https://example.com/mcp"
            autoComplete="off"
          />
        ) : (
          <textarea
            data-mm-label={label}
            data-mm-sensitive="true"
            {...props}
            rows={8}
            placeholder={'{\n  "mcpServers": {\n    "docs": { "url": "https://example.com/mcp" }\n  }\n}'}
          />
        )}
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="mcp-actions">
        <button
          className="btn btn-primary"
          disabled={!text.trim()}
          type="submit"
          data-mm-label={t('settings.mcp.preview')}
        >
          {t('settings.mcp.preview')}
        </button>
      </div>
    </form>
  )
}

export function McpConnectionForm({
  activeProject,
  projects,
  existing,
  initial,
  preset,
  copied,
  replaceToken,
  busy,
  onCommit,
  imported,
}: Props & { imported?: Server[] }) {
  const { t } = useI18n()
  const root = activeProject.pathMissing ? '' : activeProject.path
  const [drafts, setDrafts] = useState(() => (imported ?? [initial]).map(draftOf))
  const [scope, setScope] = useState<Scope>(() =>
    !initial.projectPaths
      ? 'all'
      : initial.projectPaths.length === 1 && initial.projectPaths[0] === root
        ? 'current'
        : 'some',
  )
  const [paths, setPaths] = useState(() => initial.projectPaths ?? (root ? [root] : []))
  const [trusted, setTrusted] = useState(false)
  const [error, setError] = useState('')
  const [token, setToken] = useState('')
  const [tokenOnly, setTokenOnly] = useState(!!replaceToken)
  const [auth, setAuth] = useState<'oauth' | 'token' | 'none' | 'keep'>(
    replaceToken ? 'token' : (preset?.auth ?? (initial.signedIn ? 'keep' : initial.requiresLogin ? 'oauth' : 'none')),
  )
  const selected = drafts.filter((d) => d.selected)
  const local = selected.some((d) => d.server.transport === 'stdio')
  const variables = [
    ...new Set(
      selected.flatMap(({ server, args, env, headers }) => {
        const activeHeaders =
          drafts.length === 1 && (auth === 'oauth' || auth === 'token')
            ? headers
                .split('\n')
                .filter((h) => !/^\s*Authorization\s*=/i.test(h))
                .join('\n')
            : headers
        const fields =
          server.transport === 'stdio'
            ? [server.command, server.cwd, args, env]
            : [server.url, activeHeaders, auth === 'token' ? token : '']
        return fields.flatMap((text) =>
          Array.from(text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g), (match) => match[1]),
        )
      }),
    ),
  ]
  const [trustVariables, setTrustVariables] = useState(false)
  const needsConsent = (local && !trusted) || (variables.length > 0 && !trustVariables)
  const single = drafts.length === 1
  const hasSource = !!initial.id
  const interactive = single && !local
  function patch(index: number, values: Partial<Draft>, server?: Partial<Server>) {
    setTrusted(false)
    setTrustVariables(false)
    setError('')
    if (server?.url !== undefined) {
      setToken('')
      if (server.url !== initial.url && auth === 'keep') setAuth('none')
    }
    setDrafts((ds) => ds.map((d, i) => (i === index ? { ...d, ...values, server: { ...d.server, ...server } } : d)))
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!selected.length || needsConsent) return
    const projectPaths = scope === 'all' ? undefined : scope === 'current' ? (root ? [root] : []) : paths
    if (projectPaths && !projectPaths.length) return setError(t('settings.mcp.noProject'))
    const taken = new Set(existing.filter((s) => !initial.id || s.id !== initial.id).map((s) => s.name))
    const servers: Server[] = []
    for (const draft of selected) {
      const s = draft.server
      const name = s.name.trim()
      if (!name) return setError(t('settings.mcp.nameRequired'))
      if (!validMcpName(name)) return setError(t('settings.mcp.badName'))
      if (taken.has(name)) return setError(t('settings.mcp.nameDuplicate', { name }))
      taken.add(name)
      const stdio = s.transport === 'stdio'
      if (stdio && !s.command.trim()) return setError(t('workspace.agentSettingsMcpMissingCommand', { name }))
      if (!stdio && !validMcpUrl(s.url.trim())) return setError(t('settings.mcp.issue.address'))
      const env = stdio ? parseFields(draft.env) : {}
      const headers = stdio ? {} : parseFields(draft.headers)
      if (!env || !headers) return setError(t('settings.mcp.issue.fields'))
      if (interactive && auth === 'token') {
        if (!token.trim()) return setError(t('settings.mcp.requiredToken'))
        for (const key of Object.keys(headers)) if (key.toLowerCase() === 'authorization') delete headers[key]
        headers.Authorization = 'Bearer ' + token.trim().replace(/^Bearer\s+/i, '')
        if (presetFor(s)?.key === 'github') headers['X-MCP-Readonly'] = 'true'
      }
      if (interactive && auth === 'oauth')
        for (const key of Object.keys(headers)) if (key.toLowerCase() === 'authorization') delete headers[key]
      servers.push({
        ...s,
        enabled: true,
        requiresLogin:
          !stdio &&
          interactive &&
          (auth === 'oauth' || (auth === 'keep' && !!s.signedIn && initial.url === s.url.trim())),
        name,
        projectPaths,
        command: stdio ? s.command.trim() : '',
        cwd: stdio ? s.cwd.trim() : '',
        args: stdio
          ? draft.args
              .split(/\r?\n/)
              .map((x) => x.trim())
              .filter(Boolean)
          : [],
        env,
        headers,
        url: stdio ? '' : s.url.trim(),
      })
    }
    onCommit(servers, interactive && auth === 'oauth', !single)
  }
  const submitLabel =
    interactive && auth === 'oauth'
      ? t('settings.mcp.login')
      : !single
        ? t('settings.mcp.saveBatch', { count: selected.length })
        : t(
            hasSource
              ? initial.enabled
                ? 'settings.mcp.saveChange'
                : 'settings.mcp.enableAndTest'
              : 'settings.mcp.saveTest',
          )
  return (
    <form className="mcp-form" data-testid="mcp-connection-form" onSubmit={submit} onInput={() => setError('')}>
      <fieldset disabled={busy} className="mcp-fields">
        {imported && <p className="mcp-note">{t('settings.mcp.unchangedInput')}</p>}
        {copied && <p className="mcp-note">{t('settings.mcp.copyNote')}</p>}
        {!single && <h2 className="settings-section-heading">{t('settings.mcp.select')}</h2>}
        {drafts.map(({ server: s, env, args, headers, selected: checked }, i) => {
          const stdio = s.transport === 'stdio'
          const field = (key: 'name' | 'url' | 'command' | 'cwd', label: string, placeholder: string) => (
            <label>
              {label}
              <input
                className="settings-input"
                value={s[key]}
                placeholder={placeholder}
                data-mm-label={label}
                data-mm-sensitive={key !== 'name' ? 'true' : undefined}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => patch(i, {}, { [key]: e.target.value })}
                data-testid={'mcp-' + key}
              />
            </label>
          )
          const area = (key: 'args' | 'env' | 'headers', value: string, placeholder: string) => (
            <label>
              {t(`settings.mcp.${key === 'env' ? 'vars' : key}`)}
              <textarea
                rows={2}
                className="settings-input"
                value={value}
                spellCheck={false}
                placeholder={placeholder}
                data-mm-sensitive="true"
                data-mm-label={t(`settings.mcp.${key === 'env' ? 'vars' : key}`)}
                onChange={(e) => patch(i, { [key]: e.target.value })}
                data-testid={'mcp-' + key}
              />
            </label>
          )
          const name = field('name', t('settings.mcp.name'), 'my-tools')
          return (
            <div key={i} className="mcp-group">
              {!single && (
                <label className="mcp-choice">
                  <input
                    data-mm-label={s.name}
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => patch(i, { selected: e.target.checked })}
                  />
                  {s.name}
                </label>
              )}
              {checked && (
                <>
                  {preset || tokenOnly ? (
                    <div className="mcp-source">
                      <strong>{t('settings.mcp.source')}</strong>
                      <code>{preset?.url ?? s.url}</code>
                    </div>
                  ) : (
                    <>
                      {name}
                      <div
                        className="mcp-segment"
                        role="group"
                        aria-label={t('workspace.agentSettingsMcpTransportLabel')}
                      >
                        {(['http', 'stdio', 'sse'] as const).map((k) => (
                          <button
                            data-mm-label={t(`settings.mcp.${{ stdio: 'program', http: 'remote', sse: 'legacy' }[k]}`)}
                            type="button"
                            key={k}
                            aria-pressed={s.transport === k}
                            onClick={() => {
                              patch(i, {}, { transport: k })
                              setToken('')
                              setAuth('none')
                            }}
                          >
                            {t(`settings.mcp.${{ stdio: 'program', http: 'remote', sse: 'legacy' }[k]}`)}
                          </button>
                        ))}
                      </div>
                      {stdio ? (
                        <>
                          {field('command', t('workspace.agentSettingsMcpCommand'), 'npx')}
                          {area('args', args, '-y\n@publisher/package')}
                        </>
                      ) : (
                        field('url', t('settings.mcp.address'), 'https://example.com/mcp')
                      )}
                    </>
                  )}
                  {interactive && !preset && !tokenOnly && (
                    <label>
                      {t('settings.mcp.authType')}
                      <select
                        data-mm-label={t('settings.mcp.authType')}
                        className="settings-input settings-select"
                        value={auth}
                        onChange={(e) => {
                          setTrustVariables(false)
                          setAuth(e.target.value as typeof auth)
                        }}
                      >
                        {s.signedIn && s.url === initial.url && (
                          <option value="keep">{t('settings.mcp.keepLogin')}</option>
                        )}
                        <option value="none">
                          {s.signedIn && s.url === initial.url
                            ? t('settings.mcp.dropLogin')
                            : t(headers ? 'settings.mcp.keepAuth' : 'settings.mcp.authNone')}
                        </option>
                        <option value="oauth">{t('settings.mcp.oauth')}</option>
                        <option value="token">{t('settings.mcp.useToken')}</option>
                      </select>
                    </label>
                  )}
                  {interactive && auth === 'token' && (
                    <label>
                      {t('settings.mcp.token')}
                      <input
                        type="password"
                        data-mm-label={t('settings.mcp.token')}
                        autoComplete="new-password"
                        className="settings-input"
                        data-mm-sensitive="true"
                        value={token}
                        onChange={(e) => {
                          setTrustVariables(false)
                          setToken(e.target.value)
                        }}
                      />
                      <small>
                        {t(presetFor(s)?.key === 'github' ? 'settings.mcp.tokenHint' : 'settings.mcp.authHelp')}
                      </small>
                      {presetFor(s)?.key === 'github' && (
                        <a
                          data-mm-label={t('settings.mcp.tokenLink')}
                          href="https://github.com/settings/personal-access-tokens/new"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {t('settings.mcp.tokenLink')}
                        </a>
                      )}
                    </label>
                  )}
                  {interactive && auth === 'oauth' && <p className="mcp-note">{t('settings.mcp.loginHint')}</p>}
                  {tokenOnly ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-compact"
                      data-mm-label={t('settings.mcp.alternativeAuth')}
                      onClick={() => {
                        setTokenOnly(false)
                        setToken('')
                        setAuth('none')
                        setTrustVariables(false)
                      }}
                    >
                      {t('settings.mcp.alternativeAuth')}
                    </button>
                  ) : (
                    <details open={(!!imported && !preset) || hasSource || undefined}>
                      <summary data-mm-label={t('settings.mcp.advanced')}>{t('settings.mcp.advanced')}</summary>
                      <div className="mcp-fields">
                        {preset && name}
                        {stdio ? (
                          <>
                            {field('cwd', t('workspace.agentSettingsMcpCwd'), '~/workspace')}
                            {area('env', env, 'TOKEN=${TOKEN}')}
                          </>
                        ) : (
                          (!interactive || auth === 'none') && area('headers', headers, 'Authorization=Bearer ${TOKEN}')
                        )}
                        {hasSource && <small>{t('settings.mcp.sensitive')}</small>}
                        <label className="mcp-choice">
                          <input
                            data-mm-label={t('workspace.agentSettingsMcpAlwaysLoad')}
                            type="checkbox"
                            checked={s.alwaysLoad}
                            onChange={(e) => patch(i, {}, { alwaysLoad: e.target.checked })}
                          />
                          {t('workspace.agentSettingsMcpAlwaysLoad')}
                        </label>
                      </div>
                    </details>
                  )}
                </>
              )}
            </div>
          )
        })}
        <fieldset className="mcp-scope">
          <legend>{t('settings.mcp.selectScope')}</legend>
          {(['current', 'some', 'all'] as const).map((k) => (
            <div key={k}>
              <label className="mcp-choice">
                <input
                  data-mm-label={t(`settings.mcp.${k}`, { name: activeProject.name })}
                  type="radio"
                  name="mcp-scope"
                  value={k}
                  checked={scope === k}
                  disabled={k === 'current' && !root}
                  onChange={() => setScope(k)}
                />
                {t(`settings.mcp.${k}`, { name: activeProject.name })}
              </label>
              {k === 'some' && scope === 'some' && (
                <div className="mcp-projects">
                  {projects.map((p) => (
                    <label className="mcp-choice" key={p.id}>
                      <input
                        data-mm-label={p.name}
                        type="checkbox"
                        checked={paths.includes(p.path)}
                        disabled={p.pathMissing}
                        onChange={(e) =>
                          setPaths(e.target.checked ? [...paths, p.path] : paths.filter((v) => v !== p.path))
                        }
                      />
                      <span>
                        {p.name}
                        <small>{p.path}</small>
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          ))}
          {Object.keys(initial.projectOverrides ?? {}).length > 0 && <small>{t('settings.mcp.resetScope')}</small>}
        </fieldset>
        {local && (
          <div className="mcp-warning">
            <p>{t('settings.mcp.localWarning')}</p>
            {selected
              .filter((d) => d.server.transport === 'stdio')
              .map((d, i) => (
                <code data-mm-sensitive="true" key={i}>
                  {d.server.command} {d.args.split('\n').join(' ')}
                </code>
              ))}
            <label className="mcp-choice">
              <input
                data-mm-label={t('settings.mcp.trust')}
                data-mm-sensitive="true"
                type="checkbox"
                checked={trusted}
                onChange={(e) => setTrusted(e.target.checked)}
                data-testid="mcp-trust"
              />
              {t('settings.mcp.trust')}
            </label>
          </div>
        )}
        {variables.length > 0 && (
          <div className="mcp-warning">
            <p>{t('settings.mcp.variableWarning')}</p>
            <code>{variables.join(', ')}</code>
            <label className="mcp-choice">
              <input
                type="checkbox"
                data-mm-sensitive="true"
                data-mm-label={t('settings.mcp.trustVariables')}
                data-testid="mcp-trust-variables"
                checked={trustVariables}
                onChange={(e) => setTrustVariables(e.target.checked)}
              />
              {t('settings.mcp.trustVariables')}
            </label>
          </div>
        )}
        <p className="mcp-note">{t(single ? 'settings.mcp.security' : 'settings.mcp.batchHint')}</p>
        {error && <p role="alert">{error}</p>}
        <div className="mcp-actions">
          <button
            className="btn btn-primary"
            type="submit"
            data-mm-sensitive="true"
            data-mm-label={submitLabel}
            data-testid="mcp-connect"
            disabled={!selected.length || needsConsent}
          >
            {submitLabel}
          </button>
        </div>
      </fieldset>
    </form>
  )
}
