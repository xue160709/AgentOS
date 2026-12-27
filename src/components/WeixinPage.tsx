import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useI18n } from '../i18n/i18n'
import type { WxAction, WxState } from '../weixin'
import './weixin.css'

const key = 'agentos.weixin.visible'
function subscribe(cb: () => void) {
  window.addEventListener(key, cb)
  return () => window.removeEventListener(key, cb)
}
export function useWeixinVisible() {
  return useSyncExternalStore(subscribe, () => localStorage.getItem(key) !== 'false')
}

export function WeixinPage({ settings = false }: { settings?: boolean }) {
  const { t } = useI18n()
  const visible = useWeixinVisible()
  const [state, setState] = useState<WxState>({ status: 'loading', lines: [] })
  const [text, setText] = useState('')
  const [pin, setPin] = useState('')
  const [failed, setFailed] = useState(false)
  const pendingText = useRef<string | undefined>(undefined)
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const api = window.weixin
    if (!api) { setFailed(true); return }
    let mounted = true
    const off = api.subscribe(setState)
    void api.invoke({ type: 'login' }).then(result => {
      if (mounted) setState(result)
    }).catch(() => setFailed(true))
    return () => { mounted = false; off() }
  }, [])
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [state.lines, state.busy])

  useEffect(() => {
    if (state.transfer || !pendingText.current) return
    const submitted = pendingText.current
    if (state.feedback === 'sent') setText(value => value === submitted ? '' : value)
    pendingText.current = undefined
  }, [state.transfer, state.feedback])
  async function act(action: WxAction) {
    setFailed(false)
    try {
      if (!window.weixin) throw Error()
      await window.weixin.invoke(action)
      if (action.type === 'send' || action.type === 'logout') setText('')
      setPin('')
    } catch { pendingText.current = undefined; setFailed(true) }
  }
  const online = state.status === 'online' || state.status === 'reconnecting'
  const locked = !state.canPush || state.transfer
  const feedback = <div role="status" className="wx-feedback">
    {state.transfer ? t('wx.transfer') : state.feedback ? t(`wx.${state.feedback}`) : !state.canPush ? t('wx.missing') : ''}
  </div>
  const model = state.model
  const status = <span role="status">{t(`wx.${state.status}`)}</span>
  const connection = online ? <div className="wx-account">
    {status}
    <button data-mm-label={t('wx.logout')} data-mm-sensitive="true" type="button" className="btn btn-ghost" onClick={() => {
      if (window.confirm(t('wx.confirm'))) void act({ type: 'logout' })
    }}>{t('wx.logout')}</button>
  </div> : <div className="wx-login">
    {state.qr && state.status !== 'pin' && <QRCodeSVG value={state.qr} size={184} marginSize={4} title={t('wx.waiting')} />}
    {status}
    {state.status === 'pin' && <form onSubmit={e => { e.preventDefault(); void act({ type: 'pin', text: pin }) }}>
      <input data-mm-label={t('wx.pin')} data-mm-sensitive="true" aria-label={t('wx.pin')} autoFocus autoComplete="off" inputMode="numeric" pattern="[0-9]{1,10}" required maxLength={10}
        value={pin} onChange={e => setPin(e.target.value)} />
      <button data-mm-label={t('wx.verify')} data-mm-sensitive="true" className="btn btn-primary">{t('wx.verify')}</button>
    </form>}
    {['expired','error','bound','idle','storage'].includes(state.status) &&
      <button data-mm-label={t('wx.refresh')} className="btn btn-ghost" onClick={() => void act({ type: 'refresh' })}>{t('wx.refresh')}</button>}
    <small>{t('wx.privacy')}</small>
  </div>
  const error = failed && <p role="alert">{t('wx.failure')}</p>
  if (settings) return <section className="app-main-inner settings-page settings-page--models">
    <header className="settings-page-header"><h1 className="app-main-heading">{t('wx.title')}</h1>
      <p className="settings-lede">{t('wx.about')}</p></header>
    <div className="settings-stack">
      <div className="settings-group">
        <label className="settings-switch-row">
          <span className="settings-field-row__meta"><span className="settings-field-row__label">{t('wx.visible')}</span>
            <span className="settings-field-row__hint">{t('wx.hideHint')}</span></span>
          <span className="settings-switch-control">
            <input data-mm-label={t('wx.visible')} type="checkbox" className="settings-switch-input" checked={visible} onChange={e => {
              localStorage.setItem(key, String(e.target.checked))
              window.dispatchEvent(new Event(key))
            }} />
            <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
          </span>
        </label>
      </div>
      <section className="settings-section"><h2 className="settings-section-heading">{t('wx.account')}</h2>
        <div className="settings-group">{connection}{error}</div>
      </section>
      {online && <section className="settings-section">
        <h2 className="settings-section-heading">{t('wx.pushSettings')}</h2>
        <div className="settings-group">
          {(['assistantMode','tasks','questions','daily'] as const).map(key => <label key={key} className="settings-switch-row">
            <span className="settings-field-row__meta"><span className="settings-field-row__label">{t(`wx.${key}`)}</span>
              <span className="settings-field-row__hint">{t(`wx.${key}Hint`)}</span></span>
            <span className="settings-switch-control">
              <input data-mm-label={t(`wx.${key}`)} data-mm-sensitive="true" type="checkbox" className="settings-switch-input" checked={!!state.prefs?.[key]} onChange={e =>
                void act({type:'prefs', prefs:{...state.prefs, [key]:e.target.checked}})} />
              <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
            </span>
          </label>)}
          {state.prefs?.daily && <label className="settings-switch-row">{t('wx.time')}
            <input data-mm-label={t('wx.time')} type="time" value={state.prefs.time ?? '20:00'} onChange={e => {
              if (e.target.value) void act({type:'prefs',prefs:{...state.prefs,time:e.target.value}})
            }} />
          </label>}
        </div>
        <button type="button" className="btn btn-ghost" data-mm-label={t('wx.inbox')} onClick={()=>void act({type:'inbox'})}>{t('wx.inbox')}</button>
        {feedback}
        <p className="settings-lede">{t('wx.limit')}</p>
      </section>}
    </div>
  </section>
  return <section className="wx-chat" aria-label={t('wx.title')}>
    {!online ? connection : <>
      <div className="wx-meta">{status} · {model ? (model.backendId ?? 'claude-code') + ' / ' + model.anthropicModel : t('wx.model')}</div>
      <div className="wx-log" ref={log} role="log">
        {!state.lines.length && <p className="wx-empty">{t('wx.empty')}</p>}
        {state.lines.map((line, i) => <div key={i} className={'wx-line wx-' + line.role}>
          <small>{t(`wx.${line.role}`)}</small>
          <div>{line.text}</div>
          {line.files?.map(file => <button data-mm-label={t('wx.save') + ' ' + file.name} data-mm-sensitive="true" className="btn btn-ghost wx-file" type="button" key={file.id} disabled={state.transfer}
            onClick={()=>void act({ type:'save', id:file.id })}>{t('wx.save')} · {file.name}</button>)}
          {line.role === 'assistant' && line.text && (line.failed === 'delivery' || state.lines[i-1]?.role === 'desktop') &&
            <button data-mm-label={t('wx.forward') + ' ' + (i+1)} data-mm-sensitive="true" className="btn btn-ghost" disabled={locked} onClick={()=>void act({type:'push', text:line.text})}>{t('wx.forward')}</button>}
          {line.failed && <small role="alert">{t(`wx.${line.failed}`)}</small>}
        </div>)}
        {state.busy && <small>{t('wx.busy')}</small>}
      </div>
      {feedback}
      <form className="wx-compose" onSubmit={e => { e.preventDefault(); if (!state.busy && model && text.trim()) void act({ type: 'send', text }) }}>
        <textarea data-mm-label={t('wx.placeholder')} data-mm-sensitive="true" rows={2} maxLength={8000} aria-label={t('wx.placeholder')} placeholder={t('wx.placeholder')}
          value={text} onChange={e => setText(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }} />
        <div className="wx-actions">
          <button data-mm-label={t('wx.file')} data-mm-sensitive="true" className="btn btn-ghost" type="button" disabled={locked} title={t('wx.fileHint')}
            onClick={()=>void act({ type:'files' })}>{t('wx.file')}</button>
          <button data-mm-label={t('wx.screen')} data-mm-sensitive="true" className="btn btn-ghost" type="button" disabled={locked} title={t('wx.screenHint')}
            onClick={()=>void act({ type:'screenshot' })}>{t('wx.screen')}</button>
          <button data-mm-label={t('wx.push')} data-mm-sensitive="true" className="btn btn-ghost wx-push" type="button" disabled={locked || !text.trim()}
            onClick={()=>{ pendingText.current=text; void act({ type:'push', text }) }}>{t('wx.push')}</button>
          <button data-mm-label={t('wx.ask')} data-mm-sensitive="true" disabled={!text.trim() || state.busy || !model} className="btn btn-primary">{t('wx.ask')}</button>
        </div>
      </form>
    </>}
    {error}
  </section>
}
