import type { AppData } from '../../electron/project-app/data'
import { digest } from '../../electron/project-app/source'

// A key narrower than the host's get/set capability: keep the per-source suffix for private drafts.
type Data = Record<string, unknown>
type Imported = { key: string; sources: { id: string }[]; local: AppData; page: 'reports' | 'calendar' }
const savedKey = 'reader.saved.v1'
const shelfKey = 'reader.shelf.v1'
const decisionsKey = 'reader.decisions.v1'
const participationKey = 'reader.participation.v1'
const pitchesKey = 'reader.pitches.v1'
const auditKey = 'reader.audit.v1'
const submitted = [decisionsKey, participationKey, pitchesKey, auditKey]
const corrupt = '有一份本机记录格式异常，已停止关联以保护原记录。'

export function commonKey(key: unknown) {
  if (key === shelfKey || key === savedKey) return key
  if (typeof key !== 'string') return
  return /^(reader\.(?:decisions|participation|pitches|audit)\.v1)\.[\w.-]{1,100}$/.exec(key)?.[1]
}

function row(value: unknown): Data {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(corrupt)
  return value as Data
}
function rows(value: unknown) {
  if (!Array.isArray(value)) throw Error(corrupt)
  return value.map(row)
}
function read(data: AppData, key: string) { return data.call('preferences.get', [key]) }
function write(data: AppData, key: string, value: unknown) { return data.call('preferences.set', [key, value]) }

function combine(left: Data[], right: Data[]) {
  const seen = new Set(left.map(digest))
  for (const record of right) {
    if (seen.has(digest(record))) continue
    seen.add(digest(record))
    left.push(record)
  }
  return left
}
function time(value: Data, key: string) {
  if (typeof value[key] !== 'string') return 0
  return Date.parse(value[key]) || 0
}
function latest(rows: Data[], field: string) {
  const unique = new Map<string, Data>()
  for (const item of rows) {
    const id = item[field]
    if (typeof id !== 'string' || !id) throw Error(corrupt)
    const old = unique.get(id)
    if (!old || Math.max(time(item, 'at'), time(item, 'revoked_at')) > Math.max(time(old, 'at'), time(old, 'revoked_at'))) unique.set(id, item)
  }
  return Array.from(unique.values()).sort((a,b) => time(b, 'at') - time(a, 'at'))
}

function joinRecords(key: string, prior: unknown, next: unknown): Data {
  if (key === auditKey) {
    const result = { ...row(prior ?? {}) }
    for (const [id, entry] of Object.entries(row(next))) {
      if (['__proto__', 'constructor', 'prototype'].includes(id)) throw Error(corrupt)
      if (!Object.hasOwn(result,id) || time(row(entry),'time') > time(row(result[id]),'time')) result[id] = row(entry)
    }
    return result
  }
  function list(value: unknown) {
    if (value == null) return []
    if (key === decisionsKey && Array.isArray(value)) return rows(value)
    const source = row(value)
    if (source.version !== 1) throw Error(corrupt)
    return rows(key === pitchesKey ? source.notes : source.records)
  }
  const all = [...list(prior), ...list(next)]
  if (key === pitchesKey) return { version:1, notes:latest(all,'id') }
  const records = latest(all, key === decisionsKey ? 'event' : 'event_id')
  return key === decisionsKey ? { version:1, updatedAt: records[0]?.at ?? '', records } : { version:1, records }
}

// Import only newly confirmed members. Never restore a removed shared bookmark
// merely because a user reconnects. Original per-project copies remain intact.
export async function seedDesk(members: Imported[], shared: AppData) {
  const prior = await read(shared,'imported.v1') ?? []
  if (!Array.isArray(prior) || !prior.every(s => typeof s === 'string')) throw Error(corrupt)
  const add = members.filter(m => !prior.includes(m.key))
  if (!add.length) return
  const saved = rows(await read(shared, savedKey) ?? [])
  const shelf = row(await read(shared, shelfKey) ?? { materials: [], uses: [], posts: [], relations: [] })
  const updates = new Map<string, Data>()
  for (const member of add) {
    const {local,page} = member
    for (const source of member.sources) {
      const key = 'reader.' + page + '.' + source.id.replace(/[^\w.-]/g, '_').slice(-70) + '.settings'
      const prefs = row(await read(local, key) ?? {})
      if (prefs.saved != null) combine(saved, rows(prefs.saved))
      for (const name of submitted) {
        const records = await read(local, name + '.' + source.id)
        if (records == null) continue
        const current = updates.get(name) ?? await read(shared,name)
        updates.set(name, joinRecords(name,current,records))
      }
    }
    const materials = await read(local,shelfKey)
    if (materials != null) for (const name of ['materials','uses','posts','relations']) {
      shelf[name] = combine(rows(shelf[name]), rows(row(materials)[name]))
    }
  }
  const seen = new Set<string>()
  for (const mark of saved) {
    if (typeof mark.id !== 'string') throw Error(corrupt)
    const key = String(mark.slot ?? mark.id)
    if (seen.has(key)) mark.slot = mark.id + '@' + digest(mark)
    seen.add(String(mark.slot ?? mark.id))
  }
  for (const [key,value] of updates) await write(shared,key,value)
  await write(shared,savedKey,saved)
  await write(shared,shelfKey,shelf)
  await write(shared,'imported.v1',[...prior, ...add.map(member => member.key)])
}

// A participation record contains both unsent drafts and explicitly submitted
// replies. A draft never enters the shared file, including on first association.
export async function sharedPreference(shared: AppData, local: AppData, key: string,
  action: 'get' | 'set', args: unknown[], check: () => void) {
  check()
  if (key !== participationKey) {
    const result = action === 'get' ? await read(shared,key) : await write(shared,key,args[1])
    check()
    return result
  }
  const original = args[0] as string
  const personal = row(await read(local,original) ?? { version:1, drafts:[], records:[] })
  check()
  if (personal.version !== 1) throw Error(corrupt)
  const current = row(await read(shared,key) ?? { version:1, records:[] })
  if (current.version !== 1) throw Error(corrupt)
  check()
  if (action === 'get') return { version:1, drafts:rows(personal.drafts), records:rows(current.records) }
  const next = row(args[1])
  if (next.version !== 1) throw Error(corrupt)
  const drafts = rows(next.drafts)
  const records = rows(next.records)
  if (digest(records) !== digest(current.records)) await write(shared,key,{version:1,records})
  check()
  if (digest(drafts) !== digest(personal.drafts)) await write(local,original,{...personal,drafts})
}
