// A bookmark can only open a single catalog record. It never carries a host,
// search terms, a filesystem path, a project, an external URL or an action.
export const OPEN_RECORD_CHANNEL = 'desktop:reader:open-record'
const prefix = 'intelligentos-reader://read/'
const valid = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(id) && !id.includes('..')

export function recordLink(id: unknown) {
  return valid(id) ? prefix + id : null
}

export function parseRecordLink(raw: unknown) {
  if (typeof raw !== 'string' || !raw.startsWith(prefix)) return null
  const id = raw.slice(prefix.length)
  return valid(id) ? id : null
}
