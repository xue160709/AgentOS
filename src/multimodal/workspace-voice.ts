import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from 'react'
import type { WorkspaceBindings, VoiceHandlers, VoiceOwner, VoicePlan } from './workspace-bindings'

export const WorkspaceContext = createContext<WorkspaceBindings | null>(null)
export const useWorkspaceBindings = () => useContext(WorkspaceContext)

export function voiceVisible(node?: Element | null) {
  return !!node && node.isConnected && !node.closest('[hidden],[inert],[aria-hidden=true]') &&
    node.getClientRects().length > 0 && node.checkVisibility({ checkVisibilityCSS: true })
}
export function voiceShown(selector: string) {
  return Array.from(document.querySelectorAll(selector)).some(voiceVisible)
}
type Scope = string | RefObject<Element | null> | (() => Element | null | undefined)
export function activeModal() {
  const dialogs = Array.from(document.querySelectorAll('dialog[open],[role=dialog][aria-modal=true]')).filter(voiceVisible)
  return dialogs.findLast(node => node.matches(':modal')) ?? dialogs.at(-1) ?? null
}
function inScope(modal: Element | null, scope?: Scope) {
  if (!scope) return !modal
  const nodes = typeof scope === 'string' ? Array.from(document.querySelectorAll(scope)) :
    [typeof scope === 'function' ? scope() : scope.current]
  return nodes.some(node => node && voiceVisible(node) && (!modal || modal.contains(node)))
}

// Each mounted controller publishes only the latest committed handlers. A change
// of identity (including A → B → A) always invalidates a previous recording.
export function useWorkspaceVoice(identity: unknown, handlers: VoiceHandlers, scope?: Scope) {
  const store = useWorkspaceBindings()
  const enabled = identity !== false && identity != null
  const key = enabled ? JSON.stringify(identity) : ''
  const owner = useRef<VoiceOwner>({ handlers: {}, stamp: {}, visible: () => false })
  const keys = Object.keys(handlers).sort().join(',')
  useLayoutEffect(() => {
    owner.current.handlers = handlers
    owner.current.visible = modal => inScope(modal, scope)
  })
  useLayoutEffect(() => { owner.current.stamp = {} }, [key])
  useLayoutEffect(() => {
    if (store && enabled) return store.register(owner.current)
  }, [store, enabled, keys])
}

export function useVoiceState<T>(value: T) {
  const ref = useRef(value)
  useLayoutEffect(() => { ref.current = value })
  return ref
}
export function voicePlan(key: unknown, run: VoicePlan['run'], label?: string): VoicePlan {
  return { key: JSON.stringify(key), run, label }
}
export function voiceEdit(key: unknown, write: () => unknown, read: () => unknown, label?: string) {
  return voicePlan(key, async ({ wait }) => {
    if (await write() === false) return false
    return wait(read)
  }, label)
}

export function one<T>(items: readonly T[], match: (value: T, index: number) => boolean) {
  const matches = items.filter(match)
  if (matches.length === 1) return matches[0]
}
export function voiceName(value?: string) {
  return (value ?? '').trim().normalize('NFKC').replace(/\s+/gu, '').toLowerCase()
}
export function sameName(a?: string, b?: string) {
  return !!voiceName(a) && voiceName(a) === voiceName(b)
}
export function fileNamed(file?: string, name?: string) {
  const base = file?.split(/[/\\]/).at(-1)
  return sameName(base, name) || sameName(base?.replace(/\.[^./\\]+$/, ''), name)
}
export function voiceNumber(value: string) {
  if (/^\d+$/u.test(value)) return Number(value)
  const digits = '零一二三四五六七八九'
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 }
  let total = 0, previous = Infinity, digit = 0
  for (const c of value.replace(/两/g, '二').replace(/〇/g, '零')) {
    if (digits.includes(c)) {
      if (digit) return NaN
      digit = digits.indexOf(c)
    } else if (units[c] && units[c] < previous && (digit || c === '十')) {
      total += (digit || 1) * units[c]
      digit = 0
      previous = units[c]
    } else return NaN
  }
  return value ? total + digit : NaN
}

export function voiceOrdinal<T>(items: readonly T[], position: string) {
  if (position === '最后') return items.at(-1)
  return items[position === '最初' || position === '最早' ? 0 : voiceNumber(position.replace(/^第/, '')) - 1]
}
