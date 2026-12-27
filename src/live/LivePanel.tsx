import { useEffect, useRef, useState } from 'react'
import { getInitialLocale, translate } from '../i18n/i18n'
import { IconInline } from '../icon-inline'
import { useLiveCall } from './use-live-call'
import './live.css'

const locale = getInitialLocale()
export const liveLabel = (key: string) => translate(locale, 'live.' + key)

function VoiceDots({ level, active }: { level: () => number; active: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const read = useRef(level)
  read.current = level
  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!ctx || !el) return
    const color = getComputedStyle(el).color
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0, amplitude = 0
    function draw(time: number) {
      if (!ctx) return
      ctx.clearRect(0, 0, 480, 112)
      ctx.fillStyle = color
      amplitude = Math.max(amplitude * 0.91, Math.min(1, read.current() * 3.2))
      const clock = reduced || !active ? 0 : time / 350
      for (let i = -22; i <= 22; i++) {
        const envelope = Math.cos(i * Math.PI / 46)
        const signal = 0.5 + 0.5 * Math.sin(i * 0.55 + clock) * Math.cos(i * 0.21 - clock)
        const height = 0.7 + envelope * (1.5 + signal * (active && !reduced ? 2 + amplitude * 5 : 5))
        for (let j = -5; j <= 5; j++) {
          ctx.globalAlpha = (0.35 + envelope * 0.65) * Math.max(0.09, Math.min(1, height - Math.abs(j)))
          ctx.beginPath()
          ctx.arc(240 + i * 10, 56 + j * 10, 3, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      if (active && !reduced) frame = requestAnimationFrame(draw)
    }
    draw(0)
    return () => cancelAnimationFrame(frame)
  }, [active])
  return <canvas width="480" height="112" className="live-dots" ref={canvas} aria-hidden />
}

const label = liveLabel

export function LivePanel({ exit }: { exit: () => void }) {
  const { state, key, start, finish, control, respond, compact, level, mute, type } = useLiveCall()
  const [workspace, setWorkspace] = useState(false)
  const [text, setText] = useState('')
  const [settingsError, setSettingsError] = useState(false)
  const transcript = useRef<HTMLDivElement>(null)
  const { phase, proposal, decision, executing, context } = state
  const idle = phase === 'idle'
  const ready = phase === 'listening'
  const reviewing = !!(proposal || decision)
  const notice = executing ? label('waiting') : state.notice
  const share = proposal?.tool === 'get_task_result' || proposal?.tool === 'get_conversation_summary'
  const error = settingsError ? 'unavailable' : key?.error || (!key?.configured && key ? 'missing' : state.error)
  const status = !ready ? phase : state.muted ? 'muted' : state.playing ? 'playing' : 'listening'
  const leave = () => { finish(); exit() }
  useEffect(() => {
    // 隐藏、断线、权限变化都会结束本次授权。重新拨号时不得沿用前一次的项目同意。
    if (idle) { setWorkspace(false); setText('') }
  }, [idle])
  useEffect(() => {
    const box = transcript.current
    if (box && !reviewing) box.scrollTop = box.scrollHeight
  }, [state.input, state.output, notice, reviewing])
  const actions = <>
    {ready && <button type="button" className="live-btn" onClick={mute} aria-pressed={!!state.muted}
      data-testid="live-mute" data-mm-label={label(state.muted ? 'unmute' : 'mute')}>
      <IconInline name="mic" />{label(state.muted ? 'unmute' : 'mute')}
    </button>}
    <button type="button" className="live-btn live-end" onClick={leave} data-mm-label={label('hangup')} data-testid="live-end">{label('hangup')}</button>
  </>
  const indicator = <span role="status" className="live-status" data-phase={status}>{label(status)}</span>

  if (state.compact) return <main className="voice-window live-panel live-compact">
    <button type="button" className="live-btn" data-testid="live-expand" onClick={() => compact(false)} data-mm-label={label('expand')}>{label('expand')}</button>
    {indicator}{actions}
  </main>

  return <main className="voice-window live-panel" data-testid="live-panel">
    <header className="live-header">
      {idle && <button type="button" className="voice-window__ghost" data-mm-label={label('back')} aria-label={label('back')} onClick={leave}><IconInline name="back" /></button>}
      <strong>Gemini Live</strong>
      {!idle && indicator}
      <span className="live-spacer" />
      {ready && !reviewing && <button type="button" className="live-btn" data-mm-label={label('collapse')}
        data-testid="live-collapse" onClick={() => compact(true)}>{label('collapse')}</button>}
      <button className="voice-window__ghost" type="button" aria-label={label('close')} data-mm-label={label('close')}
        onClick={() => { finish(); window.close() }}>×</button>
    </header>
    {idle ? <>
      <section className="live-intro">
        <VoiceDots active={false} level={level} />
        <h1>{label('title')}</h1>
        <p>{label('privacy')}</p>
        {key?.configured && <label className="live-access">
          <input type="checkbox" checked={workspace} data-testid="live-workspace" data-mm-label={label('workspace')}
            onChange={e => setWorkspace(e.target.checked)} />
          <span>{label('workspace')}<small>{label('workspaceHint')}</small></span>
        </label>}
        {error && <p className="live-error" role="alert">{label('errors.' + error)}</p>}
      </section>
      <footer className="live-actions">
        {(!key?.configured || error === 'invalid' || error === 'storage' || error === 'quota') && key &&
          <button type="button" className={key.configured ? 'live-btn' : 'live-btn live-primary'} data-testid="live-settings" data-mm-label={label('setup')}
            onClick={async () => {
              try {
                if (await window.desktop?.openGeminiLiveSettings?.()) return leave()
              } catch { /* 保持本机命令入口可用 */ }
              setSettingsError(true)
            }}>{label('setup')}</button>}
        {(!key || key.configured) && <button type="button" disabled={!key} className="live-btn live-primary"
          data-testid="live-start" data-mm-label={label('start')} onClick={() => { setSettingsError(false); start(workspace) }}>
          <IconInline name="mic" />{label(!key ? 'checking' : error ? 'retry' : 'start')}
        </button>}
      </footer>
    </> : <>
      {context && !proposal && <div className="live-target" title={[context.project, context.thread, context.backend].join(' · ')}>
        {context.project ? [context.project, context.thread, context.backend, label('phase.' + context.phase)].filter(Boolean).join(' · ') : label('changed')}
      </div>}
      {!reviewing && <VoiceDots active={ready && (!state.muted || !!state.playing)} level={level} />}
      <section className="live-body" ref={transcript}>
        {proposal ? <div className="live-review" data-testid="live-review">
          <strong>{label(proposal.tool)}</strong>
          <small>{proposal.target}</small>
          <p>{proposal.content}</p>
        </div> : decision ? <p>{decision.message}</p> : <>
          {ready && !state.input && !state.output && !notice && <p className="live-empty">{label(state.muted ? 'muted' : 'say')}</p>}
          {state.input && <p data-testid="live-input-caption"><b>{label('you')}</b> {state.input}</p>}
          {state.output && <p data-testid="live-output-caption"><b>Gemini</b> {state.output}</p>}
          {notice && <p className="live-notice" role="status">{notice}</p>}
        </>}
      </section>
      {proposal && <div className="live-decisions">
        <button className="live-btn" data-mm-label={label('decline')} data-testid="live-decline"
          onClick={() => control({ type: 'decision', token: proposal.token, approve: false })}>{label('decline')}</button>
        <button className="live-btn live-primary" data-mm-sensitive="true" data-mm-label={label(share ? 'share' : 'approve')}
          data-testid="live-approve" onClick={() => control({ type: 'decision', token: proposal.token, approve: true })}>{label(share ? 'share' : 'approve')}</button>
      </div>}
      {decision && <div className="live-decisions" data-testid="live-confirm">
        <button className="live-btn" data-mm-label={label('cancel')} onClick={() => void respond('cancel')}>{label('cancel')}</button>
        {decision.status === 'needs_confirmation'
          ? <button className="live-btn live-primary" data-mm-sensitive="true" data-mm-label={label('approve')} onClick={() => void respond('confirm')}>{label('approve')}</button>
          : decision.candidates?.map(item => <button className="live-btn" data-mm-label={item.label}
              key={item.id} onClick={() => void respond('choose', item.id)}>{item.label}</button>)}
      </div>}
      <footer className="live-actions">
        {ready && !reviewing && <form onSubmit={event => {
          event.preventDefault()
          if (executing || !text.trim()) return
          type(text)
          setText('')
        }}>
          <input aria-label={label('type')} data-mm-label={label('type')} data-mm-sensitive="true" placeholder={label('type')} value={text}
            maxLength={4096} onChange={event => setText(event.target.value)} data-testid="live-text" />
          <button type="submit" disabled={executing || !text.trim()} data-mm-label={label('send')} aria-label={label('send')}><IconInline name="send" /></button>
        </form>}
        {actions}
      </footer>
    </>}
  </main>
}
