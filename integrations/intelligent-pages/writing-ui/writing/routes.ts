export const WRITING_PATH = '/writing'
export function writingURL(id?: string) {
  return id ? WRITING_PATH + '?file=' + encodeURIComponent(id) : WRITING_PATH
}
export function fileFromURL(url: string) {
  return new URL(url, 'file:///').searchParams.get('file') || undefined
}

// Only application routes can cross from a queued excerpt back to the reader.
export function internalRoute(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\/(?!\/)[^\0\\\r\n]{0,4096}$/.test(value)) return false
  try {
    const path = decodeURIComponent(value.split(/[?#]/, 1)[0])
    return !/^\/\//.test(path) && !/[\x00-\x1f\x7f\\]/.test(path)
      && !path.split('/').some(part => part === '..' || part === '.')
  } catch { return false }
}
