// The URL never supplies a project id or a filesystem path. Only the host can
// resolve one of these two destinations from the current, approved membership.
export function peerLink(url: unknown) {
  if (typeof url !== 'string') return
  const writer = /^\/writing(?:\?file=([0-9a-f]{64})(?:&post=([A-Za-z0-9_-]{1,128}))?)?$/.exec(url)
  if (writer) return { slug:'writing', url, documentId:writer[1], post:writer[2] } as const
  const followers = /^\/followers(?:\?post=([A-Za-z0-9_-]{1,128}))?$/.exec(url)
  if (followers) return { slug:'followers', url, post:followers[1] } as const
}

// 仅由宿主的“返回来源项目”控件调用。栏目名不是项目 ID，切换前主进程还会复核实际授权。
export function sourceDesk(url: unknown) {
  return typeof url === 'string' ? /^\/desk\?view=saved&source=([a-z]{1,24})$/.exec(url)?.[1] : undefined
}
