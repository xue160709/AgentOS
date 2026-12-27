import type { ChatModelPick } from './claude-chat-types'

export type WxPrefs = { assistantMode?: boolean; tasks?: boolean; questions?: boolean; daily?: boolean; time?: string }
export type WxFile = { id: string; name: string }
export type WxLine = { role: 'phone' | 'desktop' | 'assistant' | 'outbound' | 'notice'; files?: WxFile[]; text: string; failed?: 'delivery' | 'model' }
export type WxState = {
  status: 'idle' | 'loading' | 'waiting' | 'scanned' | 'pin' | 'expired' | 'error' | 'online' | 'reconnecting' | 'storage' | 'bound'
  qr?: string
  canPush?: boolean
  prefs?: WxPrefs
  transfer?: boolean
  feedback?: 'sent' | 'delivery' | 'size' | 'clipboard' | 'saved' | 'missing' | 'download' | 'failure'
  model?: ChatModelPick
  busy?: boolean
  lines: WxLine[]
}
export type WxAction = { type: 'inbox' | 'read' | 'login' | 'refresh' | 'logout' } |
  { type: 'push'; text: string } | { type: 'files' | 'screenshot' } |
  { type: 'save'; id: string } | { type: 'prefs'; prefs: WxPrefs } |
  { type: 'model'; pick?: ChatModelPick } | { type: 'pin' | 'send'; text: string }
declare global {
  interface Window {
    weixin?: {
      invoke(action: WxAction): Promise<WxState>
      subscribe(cb: (state: WxState) => void): () => void
    }
  }
}
