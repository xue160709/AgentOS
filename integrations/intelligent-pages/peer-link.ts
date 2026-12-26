// The URL never supplies a project id or a filesystem path. Only the host can
// resolve one of these two destinations from the current, approved membership.
export function peerLink(url: unknown) {
  if (typeof url !== 'string') return
  const writer = /^\/writing(?:\?file=([0-9a-f]{64})(?:&post=([A-Za-z0-9_-]{1,128}))?)?$/.exec(url)
  if (writer) return { slug:'writing', url, documentId:writer[1], post:writer[2] } as const
  const followers = /^\/followers(?:\?post=([A-Za-z0-9_-]{1,128}))?$/.exec(url)
  if (followers) return { slug:'followers', url, post:followers[1] } as const
}
