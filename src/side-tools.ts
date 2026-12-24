export type TerminalRequest =
  | { kind: 'start'; id: string; project: string; folder?: string; cols: number; rows: number }
  | { kind: 'resize'; id: string; cols: number; rows: number }
  | { kind: 'input'; id: string; data: string }
  | { kind: 'close'; id: string }
export type TerminalEvent = { id: string; data: string; exited?: boolean }
declare global {
  interface Window {
    sideTerminal?: {
      send(request: TerminalRequest): Promise<void>
      listen(callback: (event: TerminalEvent) => void): () => void
    }
  }
}

export function browserUrl(input: string) {
  try {
    const value = input.trim()
    if (!value || /[\x00-\x20\\]/.test(value)) return
    const url = new URL(
      /^[\w.-]+:\d+(?:[/?#]|$)/.test(value)
        ? 'http://' + value
        : /^[a-z][\w+.-]*:/i.test(value)
          ? value
          : 'https://' + value,
    )
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href
  } catch {
    return
  }
}
