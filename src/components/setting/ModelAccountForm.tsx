import { useEffect, useRef, useState } from 'react'
import type { ClaudeAgentModelProvider, ClaudeAgentProviderTestResult, CliAgentBackendSettings, SharedModel } from '../../claude-chat-types'
import { useI18n } from '../../i18n/i18n'
import { backendDisplayName, providerSupportsImagesForModel } from '../../model-pick'
import { claudeModels, MAX_SHARED_MODELS, pairedService, supportedTools, validSharedModelId } from '../../shared-models'

type Provider = ClaudeAgentModelProvider
type Props = {
  initial: Provider
  editing: boolean
  accounts: Provider[]
  cli?: CliAgentBackendSettings
  onBack: () => void
  onClose: () => void
  onSave: (provider: Provider) => Promise<void>
}

export function accountDraft(source: Provider): Provider {
  const service = pairedService(source.baseUrl)
  const openai = source.presetId === 'openai' && source.baseUrl === 'https://api.openai.com/v1'
  const protocol = source.protocol ?? (source.baseUrl === service?.messages ? 'both' : openai ? 'responses' : 'anthropic')
  return {
    ...source, protocol,
    responsesBaseUrl: protocol === 'both' ? source.responsesBaseUrl ?? service?.responses ?? '' : '',
    sharedModels: source.sharedModels ?? claudeModels(source).map(id => ({
      id, protocols: [], supportsImages: providerSupportsImagesForModel(source, id, false),
    })),
  }
}

const protocolLabels = { anthropic:'Anthropic Messages', responses:'OpenAI Responses', chat:'Chat Completions' }

export function ModelAccountForm({initial, editing, accounts, cli, onBack, onClose, onSave}: Props) {
  const {t} = useI18n()
  const [draft, setDraft] = useState(() => accountDraft(initial))
  const [savedModels] = useState(() => [...(draft.sharedModels ?? []), ...(draft.unselectedModels ?? [])])
  const [ids, setIds] = useState(() => savedModels.map(m => m.id).join(', '))
  const [result, setResult] = useState<ClaudeAgentProviderTestResult>()
  const [selected, setSelected] = useState<SharedModel[]>(() => initial.sharedModels ?? [])
  const [phase, setPhase] = useState<'edit' | 'testing' | 'review' | 'saving'>('edit')
  const [notice, setNotice] = useState('')
  const [reveal, setReveal] = useState(false)
  const [manual, setManual] = useState(!initial.presetId)
  const token = useRef(0)
  const pending = useRef(false)
  const activeTest = useRef<string | undefined>(undefined)
  const keyInput = useRef<HTMLInputElement>(null)
  const review = phase === 'review' || (phase === 'saving' && result?.ok)
  const busy = phase === 'testing' || phase === 'saving'
  const modelIds = [...new Set(ids.split(/[,，\n]/).map(v => v.trim()).filter(Boolean))]
  const reusable = Boolean(editing && initial.sharedModels && initial.hasStoredCredential && !draft.apiKey.trim() &&
    draft.protocol === initial.protocol && draft.authMode === initial.authMode &&
    draft.baseUrl === initial.baseUrl && (draft.responsesBaseUrl ?? '') === (initial.responsesBaseUrl ?? '') &&
    modelIds.length === savedModels.length && savedModels.every((m, i) => m.id === modelIds[i]))
  const savingModels = Boolean(review || reusable)
  const choices = review ? result?.models ?? [] : savedModels
  const removed = (initial.sharedModels ?? []).filter(m => {
    const enabled = selected.find(item => item.id === m.id)
    return !enabled || m.protocols.some(protocol => !enabled.protocols.includes(protocol))
  })
  const tools = supportedTools(selected).filter(id => id !== 'claude-code')
  const disabledTools = tools.filter(id => cli && !cli.backends[id].enabled && cli.backends[id].installed !== false)
  const missingTools = tools.filter(id => cli?.backends[id].installed === false)
  const name = draft.name.trim()
  const duplicate = accounts.some(a => a.id !== draft.id && a.name.trim().toLowerCase() === name.toLowerCase())
  const patch = (changes: Partial<Provider>) => {
    setDraft(old => ({...old,...changes}))
    setResult(undefined)
    setNotice('')
  }
  useEffect(() => {
    keyInput.current?.focus()
    return () => {
      token.current++
      if (activeTest.current) window.claudeChat?.cancelProviderTest?.(activeTest.current)
    }
  }, [])
  const targetChanged = Boolean(initial.hasStoredCredential) && (
    (initial.protocol ?? 'anthropic') !== draft.protocol || initial.authMode !== draft.authMode ||
    initial.baseUrl !== draft.baseUrl.trim() || (initial.responsesBaseUrl ?? '') !== (draft.responsesBaseUrl ?? '').trim()
  )
  const keepStoredKey = draft.hasStoredCredential && !targetChanged
  const configured = Boolean(keepStoredKey || draft.apiKey.trim()) && Boolean(name && draft.baseUrl.trim()) &&
    modelIds.length > 0 && modelIds.length <= MAX_SHARED_MODELS && modelIds.every(validSharedModelId) && (draft.protocol !== 'both' || Boolean(draft.responsesBaseUrl?.trim()))
  const verify = async () => {
    if (!configured || pending.current || duplicate) return
    const seq = ++token.current
    const requestId = crypto.randomUUID()
    activeTest.current = requestId
    pending.current = true
    setPhase('testing')
    setResult(undefined)
    setNotice('')
    setReveal(false)
    try {
      const response = await window.claudeChat?.testProvider({
        ...draft, discoverModels: !manual, model:modelIds[0], unselectedModels: [], sharedModels:modelIds.map(id => ({
          id, protocols: [], supportsImages: savedModels.find(m=>m.id===id)?.supportsImages ?? false,
        })),
      }, requestId)
      if (seq !== token.current) return
      if (!response) throw new Error()
      setResult(response)
      if (!response.ok || !response.models?.length) {
        setNotice(response.failures?.length ? t('settings.models.connectionFailed') : response.message)
        setPhase('edit')
        return
      }
      setSelected(response.models.filter(m => !initial.unselectedModels?.some(hidden => hidden.id === m.id)))
      setPhase('review')
    } catch {
      if (seq === token.current) {
        setNotice(t('settings.models.connectionFailed'))
        setPhase('edit')
      }
    } finally {
      if (seq === token.current) {
        activeTest.current = undefined
        pending.current = false
      }
    }
  }
  const finish = async () => {
    if (!selected.length || pending.current || duplicate || !configured || !savingModels) return
    pending.current = true
    setPhase('saving')
    setNotice('')
    try {
      const [first] = selected
      const tier = (value:string) => selected.some(m => m.id === value && m.protocols.includes('anthropic')) ? value : ''
      await onSave({
        ...draft, name, model:first.id, modelSupportsImages:first.supportsImages, sharedModels:selected,
        unselectedModels: choices.filter(m => !selected.some(item => item.id === m.id)),
        defaultHaikuModel:tier(draft.defaultHaikuModel), defaultSonnetModel:tier(draft.defaultSonnetModel),
        defaultOpusModel:tier(draft.defaultOpusModel),
        responsesBaseUrl:draft.protocol === 'both' ? draft.responsesBaseUrl : '',
      })
    } catch {
      setPhase(review ? 'review' : 'edit')
      setNotice(t('settings.models.saveFailedSafe'))
    } finally { pending.current = false }
  }

  const field = (key: 'name'|'baseUrl'|'responsesBaseUrl'|'defaultHaikuModel'|'defaultSonnetModel'|'defaultOpusModel', label:string, placeholder='') => (
    <label className="model-field">{label}
      <input className="settings-input" data-mm-label={label} value={draft[key] ?? ''} placeholder={placeholder}
        autoComplete="off" spellCheck={false} onChange={e=>patch({[key]:e.target.value})} />
    </label>
  )
  return (
    <form className="model-account" onSubmit={e=>{ e.preventDefault(); void (savingModels ? finish() : verify()) }}>
      <h3 id="claude-provider-preset-dialog-title" className="settings-restart-dialog__title">
        {review ? t('settings.models.selectModels') : editing ? t('settings.models.editAccount') : initial.name || t('settings.models.customProvider')}
      </h3>
      {!review ? (
        <fieldset className="model-account__fields" disabled={busy}>
          <div>
            <div className="model-account__label">
              <label htmlFor="new-model-key">API Key</label>
              {draft.apiKeyUrl && /^https:\/\//.test(draft.apiKeyUrl) && (
                <a data-mm-label={t('settings.models.getApiKey')} className="settings-api-key-link" href={draft.apiKeyUrl} target="_blank" rel="noreferrer"
                  onClick={e=>{e.preventDefault(); void window.desktop?.openExternal?.(draft.apiKeyUrl)}}>
                  {t('settings.models.getApiKey')} ↗
                </a>
              )}
            </div>
            <div className="model-key-input">
              <input id="new-model-key" ref={keyInput} className="settings-input" data-mm-sensitive="true" data-mm-label="API Key"
                autoComplete="off" spellCheck={false} type={reveal?'text':'password'} value={draft.apiKey}
                aria-describedby="model-key-hint" required={!keepStoredKey}
                placeholder={keepStoredKey?t('settings.models.storedKeyHint'):t('settings.models.pasteKey')}
                onChange={e=>patch({apiKey:e.target.value})} />
              <button type="button" data-mm-sensitive="true" data-mm-label={t(reveal?'settings.models.hideKey':'settings.models.showKey')} className="btn btn-ghost btn-compact" disabled={!draft.apiKey} aria-pressed={reveal}
                onClick={()=>setReveal(!reveal)}>{t(reveal?'settings.models.hideKey':'settings.models.showKey')}</button>
            </div>
            <p id="model-key-hint" className={targetChanged ? 'model-warning' : 'model-hint'} role="status">
              {t(targetChanged ? 'settings.models.reenterKey' : 'settings.models.privateKey')}
            </p>
          </div>
          {(editing || !draft.presetId) && field('name',t('settings.models.accountName'), t('settings.models.accountExample'))}
          <details open={(!initial.presetId && !editing) || undefined}>
            <summary data-mm-label={t('settings.models.advanced')}>{t('settings.models.advanced')}</summary>
            <div className="model-account__fields">
              {!editing && draft.presetId && field('name',t('settings.models.accountName'))}
              <label className="model-field">{t('settings.models.protocol')}
                <select data-mm-label={t('settings.models.protocol')} className="settings-input settings-select" value={draft.protocol} onChange={e=>{
                  const protocol = e.target.value as Provider['protocol']
                  const official = pairedService(draft.baseUrl)
                  const messages = protocol === 'anthropic' || protocol === 'both'
                  patch({
                    protocol, authMode: messages && !official ? 'apiKey' : 'authToken',
                    ...(official ? {
                      baseUrl: messages ? official.messages : official.responses,
                      responsesBaseUrl: protocol === 'both' ? official.responses : '',
                    } : {}),
                  })
                  setManual(true)
                }}>
                  {Object.entries(protocolLabels).map(([key,value])=><option key={key} value={key}>{value}</option>)}
                  <option value="both">Anthropic Messages + OpenAI Responses</option>
                </select>
              </label>
              {field('baseUrl', draft.protocol==='both'?'Anthropic Base URL':'Base URL','https://…')}
              {draft.protocol==='both' && field('responsesBaseUrl','Responses Base URL','https://…')}
              {(draft.protocol==='anthropic'||draft.protocol==='both') && (
                <label className="model-field">{t('settings.models.auth')}
                  <select data-mm-label={t('settings.models.auth')} className="settings-input settings-select" value={draft.authMode} onChange={e=>patch({authMode:e.target.value as Provider['authMode']})}>
                    <option value="apiKey">x-api-key</option><option value="authToken">Bearer token</option>
                  </select>
                </label>
              )}
              <label className="model-field">{t('settings.models.ids')}
                <input data-mm-label={t('settings.models.ids')} className="settings-input" value={ids} placeholder="model-a, model-b" spellCheck={false}
                  onChange={e=>{setManual(true);setIds(e.target.value);setResult(undefined);setNotice('')}}/>
              </label>
              {!modelIds.every(validSharedModelId) && <p className="model-warning" role="alert">{t('settings.models.invalidId')}</p>}
              {modelIds.length>MAX_SHARED_MODELS && <p role="alert">{t('settings.models.tooMany')}</p>}
              {(draft.protocol==='anthropic'||draft.protocol==='both') && (
                <details><summary data-mm-label={t('settings.models.tiers')}>{t('settings.models.tiers')}</summary>
                  <div className="model-account__fields">
                    {field('defaultHaikuModel','Haiku')}{field('defaultSonnetModel','Sonnet')}{field('defaultOpusModel','Opus')}
                  </div>
                </details>
              )}
            </div>
          </details>
          {duplicate && <p role="alert">{t('settings.models.duplicateName')}</p>}
          {!reusable && <p className="model-hint">{t('settings.models.probeCost', {name:name || t('settings.models.vendor')})}</p>}
        </fieldset>
      ) : <p className="model-hint">{t('settings.models.billedBy',{name})}</p>}
      {savingModels && (
        <>
          <div className="model-choices">
            {choices.map(m => {
              const chosen=selected.find(item=>item.id===m.id)
              return <div key={m.id} className="model-choice">
                <label><input type="checkbox" data-mm-label={m.id} disabled={busy} checked={Boolean(chosen)}
                  onChange={e=>setSelected(e.target.checked?[...selected,m]:selected.filter(item=>item.id!==m.id))}/>
                  <span>{m.id}<small>{supportedTools([m]).map(backendDisplayName).join(' · ')}</small></span>
                </label>
                {chosen && <label className="model-image-choice"><input type="checkbox" data-mm-label={m.id+' '+t('settings.models.imageInput')} checked={chosen.supportsImages} disabled={busy}
                  onChange={e=>setSelected(selected.map(item=>item.id===m.id?{...item,supportsImages:e.target.checked}:item))}/>
                  {t('settings.models.imageInput')}</label>}
              </div>
            })}
          </div>
          {removed.length > 0 && <p className="model-warning" role="status">
            {t('settings.models.removing', {names:removed.map(m=>m.id).join(' · ')})}
          </p>}
          {reusable && !review && <p className="model-hint">{t('settings.models.reuseVerified')}</p>}
          {disabledTools.length > 0 && <p className="model-hint">
            {t('settings.models.turnOnLater', {name: disabledTools.map(backendDisplayName).join(' · ')})}
          </p>}
          {missingTools.length > 0 && <p className="model-hint">
            {t('settings.models.installLater', {name: missingTools.map(backendDisplayName).join(' · ')})}
          </p>}
        </>
      )}
      {notice && <p role="alert" className="model-warning">{notice}</p>}
      {Boolean(result?.failures?.length) && <div className="model-warning" role="status">
        {result?.failures?.map(f=><div key={f.id+f.protocol}>{f.id} · {protocolLabels[f.protocol]} · {f.status || ''}
          {' '}{t(f.status===401||f.status===403?'settings.models.keyDenied':f.reason==='timeout'?'settings.models.timeout':f.reason==='network'?'settings.models.network':'settings.models.checkModel')}</div>)}
      </div>}
      <div className="settings-restart-dialog__actions">
        <button data-mm-label={t('settings.models.editorCancel')} className="btn btn-ghost" type="button" disabled={phase==='saving'} onClick={onClose}>{t('settings.models.editorCancel')}</button>
        {(!editing||review) && <button data-mm-label={t('settings.models.back')} className="btn btn-ghost" type="button" disabled={busy}
          onClick={()=>{if(!review)onBack();else {setPhase('edit');setNotice('');setResult(undefined);setSelected(initial.sharedModels ?? [])}}}>{t('settings.models.back')}</button>}
        {reusable && !review && <button className="btn btn-ghost" type="button" disabled={busy || !configured || duplicate}
          data-mm-label={t('settings.models.retest')} data-mm-sensitive="true" onClick={()=>void verify()}>
          {t('settings.models.retest')}
        </button>}
        <button className="btn btn-primary" type="submit" data-mm-sensitive="true" data-mm-label={t(review?'settings.models.finish':reusable?'settings.models.saveEdit':'settings.models.verify')} data-testid="model-account-submit"
          disabled={busy || !configured || duplicate || (savingModels && !selected.length)}>
          {t(phase==='testing'?'settings.models.verifying':phase==='saving'?'settings.models.saving':review?'settings.models.finish':reusable?'settings.models.saveEdit':'settings.models.verify')}
        </button>
      </div>
    </form>
  )
}
