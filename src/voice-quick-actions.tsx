import { useEffect, useMemo, useRef, useState } from 'react'
import type { VoiceCommandMode } from './desktop-types'
import { getInitialLocale, translate } from './i18n/i18n'
import { quickActions } from './voice-actions'

const locale = getInitialLocale()
export const voiceLabel = (key: string) => translate(locale, 'commandWindow.' + key)

export function useQuickActions(query: string, mode: VoiceCommandMode, token: string | undefined, pick: (text: string) => void) {
  const [skills, setSkills] = useState<{ token: string; titles: string[] | null }>()
  const [cursor, setCursor] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const open = !dismissed && mode !== 'chat' && /^\/[^/\n]*$/.test(query)
  const loading = open && token && token !== skills?.token
  useEffect(() => {
    if (!open || !token) { setSkills(undefined); return }
    let active = true
    const finish = (titles: string[] | null) => { if (active) setSkills({ token, titles }) }
    const request = window.desktop?.listVoiceSkills?.(token)
    if (request) void request.then(finish, () => finish(null))
    else finish(null)
    return () => { active = false }
  }, [open, token])

  const items = useMemo(() => open
    ? quickActions(locale, skills?.token === token ? skills?.titles ?? [] : [], query)
      .filter(item => mode === 'auto' || item.kind !== 'answer')
    : [], [open, skills, token, query, mode])
  const selected = Math.min(cursor, Math.max(0, items.length - 1))
  const activeId = items.length ? 'voice-action-' + selected : undefined
  useEffect(() => {
    if (activeId) list.current?.querySelector('#' + activeId)?.scrollIntoView({ block: 'nearest' })
  }, [activeId, query])
  const reset = () => { setDismissed(false); setCursor(0) }
  function keyDown(event: KeyboardEvent) {
    if (!open) return false
    if (event.key === 'Escape') {
      if (query === '/') pick('')
      else setDismissed(true)
    }
    else if (event.key === 'Enter') {
      if (!event.repeat && items[selected]) pick(items[selected].text)
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const step = event.key === 'ArrowUp' ? -1 : 1
      if (items.length) setCursor((selected + step + items.length) % items.length)
    } else return false
    event.preventDefault()
    return true
  }

  const panel = open && <section className="voice-quick" data-testid="voice-quick">
    <div className="voice-quick__heading"><span>{voiceLabel('quick')} · {items.length}</span><span>{voiceLabel('pickHint')}</span></div>
    <div ref={list} id="voice-action-list" role="listbox" aria-label={voiceLabel('quick')}>
      {items.map((item, i) => <button type="button" key={item.id} id={'voice-action-' + i}
        role="option" tabIndex={-1} aria-selected={i === selected} data-mm-label={item.label}
        onMouseDown={event => event.preventDefault()} onClick={() => pick(item.text)}>
        <span>{item.label}</span><small>{voiceLabel(item.kind + 'Tag')}</small>
      </button>)}
    </div>
    {loading ? <p role="status">{voiceLabel('loadingSkills')}</p>
      : skills?.titles === null ? <p role="status">{voiceLabel('skillsUnavailable')}</p>
      : !items.length && <p role="status">{voiceLabel('noMatches')}</p>}
  </section>
  return { open, panel, activeId, keyDown, reset }
}
