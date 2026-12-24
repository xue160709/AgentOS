import { browserUrl } from './side-tools'

const formats = {
  pdf: 'application/pdf',
  html: 'text/html',
  htm: 'text/html',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
} as const
export type Media = {
  kind: 'pdf' | 'html' | 'video' | 'audio'
  source: string
  title: string
  mime: string
  remote: boolean
}
export function workspaceMedia(value: string): Media | undefined {
  const raw = value.trim()
  if (!raw || raw.length > 8192 || /[\x00-\x1f]/.test(raw) || /^[/\\]{2}/.test(raw)) return
  const remote = /^https?:\/\//i.test(raw)
  if (!remote && /^[a-z][\w+.-]*:/i.test(raw) && !/^(?:file:\/\/\/|[a-z]:[\\/])/i.test(raw)) return
  try {
    const source = remote ? browserUrl(raw) : raw
    if (!source) return
    const path = remote || /^file:/i.test(source) ? new URL(source).pathname : source.split(/[?#]/)[0]
    const name = path.split(/[/\\]/).pop()!
    const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase()
    if (!ext || !Object.prototype.hasOwnProperty.call(formats, ext)) return
    const mime = formats[ext as keyof typeof formats]
    const kind =
      mime === 'application/pdf'
        ? 'pdf'
        : mime === 'text/html'
          ? 'html'
          : mime.startsWith('audio/')
            ? 'audio'
            : 'video'
    let title = name
    try {
      title = decodeURIComponent(name)
    } catch {}
    return { kind, source, title, remote, mime }
  } catch {
    return
  }
}

// Only convert actual file references. Keep surrounding prose, fenced code and ordinary links intact.
export function mediaParts(text: string) {
  if (!/\.(?:pdf|html?|mp[34]|m4[av]|webm|og[gv]|mov|wav|opus|flac|aac)\b/i.test(text)) return [{ text }]
  const result: { text: string; source?: string }[] = []
  const pattern =
    /\[([^\]\n]+)\]\((<[^>\n]+>|[^)\n]+)\)|(?:https?:\/\/|file:\/\/\/|(?:[A-Za-z]:)?[/\\]|\.{1,2}[/\\])[^\s<>"'`，。；！？、（）【】]+|[\p{L}\p{N}_@.~-]+(?:[/\\][\p{L}\p{N}_@.~-]+)*/giu
  let offset = 0
  for (const match of text.matchAll(pattern)) {
    const index = match.index!
    const value =
      match[2]?.replace(/\s+["'][^"']*["']$/, '').replace(/^<|>$/g, '') ?? match[0].replace(/[.,;:!?\])]+$/, '')
    if (!workspaceMedia(value)) continue
    if (index > offset) result.push({ text: text.slice(offset, index) })
    result.push({ text: match[1] || value, source: value })
    offset = index + (match[2] ? match[0].length : value.length)
  }
  if (offset < text.length) result.push({ text: text.slice(offset) })
  return result
}
export type FileTarget = { source: string; literal?: boolean; folder?: string }
export type FileAction = 'copy' | 'reveal'
declare global {
  interface Window {
    workspaceMedia?: {
      open(project: string, source: string, folder?: string): Promise<string>
      release(url: string): void
      act(project: string, target: FileTarget, action: FileAction): Promise<boolean>
    }
  }
}
