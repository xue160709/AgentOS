import { hasTable, iso, sha, today } from '../library.mjs'
import { validId, visible } from '../link-records.mjs'
import { allowedOriginal } from '../originals.mjs'

const PAGE_SIZE = 12
const INBOX_LIMIT = 6
const INBOX_KIND_CAP = 2
const INBOX_WINDOW_DAYS = 7

const CANDIDATE_KINDS = ['topic', 'innovation', 'story', 'new', 'fresh', 'old', 'angle']
const VALID_STATES = new Set(['inbox', 'pool', 'selected', 'prep', 'done', 'declined'])
const ACTION_TO_STATE = { yes: 'selected', no: 'declined', done: 'done' }
const PITCH_PREFIX = /^pitch-\d{4}-\d{2}-\d{2}-(?=topic-)/

const EVENTS_PATH = 'learningOS/personal/events.jsonl'
const RECEIPTS_PATH = 'learningOS/personal/receipts.jsonl'
const RECOMMEND_PATH = 'learningOS/personal/参与/推荐.json'
const PREP_PATH = 'learningOS/personal/参与/备料.json'

const CANDIDATE_SQL = `
  SELECT
    id,
    kind,
    grp,
    title,
    lead,
    day,
    ord,
    CASE
      WHEN typeof(payload) = 'text' AND json_valid(payload)
      THEN CASE
        WHEN json_type(payload) = 'object' AND json_type(payload, '$.revision') IN ('text', 'integer', 'real')
        THEN json_extract(payload, '$.revision')
      END
    END AS revision
  FROM item
  WHERE kind IN (${CANDIDATE_KINDS.map(() => '?').join(', ')})
  ORDER BY day DESC, ord ASC, id ASC
`

const str = value => (typeof value === 'string' ? value.trim() : '')

const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const sourceKey = id => String(id || '').replace(PITCH_PREFIX, '')

function parsePage(raw) {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw >= 1 ? raw : 1
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed)
      if (Number.isSafeInteger(n) && n >= 1) return n
    }
  }
  return 1
}

function shiftDay(dayStr, deltaDays) {
  const ms = Date.parse(`${dayStr}T00:00:00Z`)
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10)
}

function parseObject(text) {
  if (typeof text !== 'string' || !text.trim()) return null
  try {
    const parsed = JSON.parse(text)
    return isPlainObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

function readJsonl(raw) {
  if (!raw) return []
  const text = Buffer.isBuffer(raw)
    ? raw.toString('utf8')
    : raw instanceof Uint8Array
      ? Buffer.from(raw).toString('utf8')
      : typeof raw === 'string'
        ? raw
        : ''
  if (!text) return []
  const out = []
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed)
      if (isPlainObject(parsed)) out.push(parsed)
    } catch {
      // Skip malformed JSONL lines safely.
    }
  }
  return out
}

function loadPersonalState(library) {
  const receiptRows = readJsonl(library?.bytes?.(RECEIPTS_PATH))
  const appliedIds = new Set()
  for (const r of receiptRows) {
    if (r.status === 'applied' && typeof r.event_id === 'string' && r.event_id) {
      appliedIds.add(r.event_id)
    }
  }

  const eventRows = readJsonl(library?.bytes?.(EVENTS_PATH))
  const retractedIds = new Set()
  for (const ev of eventRows) {
    if (
      ev.type === 'retract' &&
      typeof ev.event_id === 'string' &&
      appliedIds.has(ev.event_id) &&
      typeof ev.target?.id === 'string' &&
      ev.target.id
    ) {
      retractedIds.add(ev.target.id)
    }
  }

  const decisions = {
    pitch: new Map(), proof: new Map(), opening: new Map(), headline: new Map(), interest: new Map(),
  }
  for (const ev of eventRows) {
    if (
      ev.type !== 'desk.set' ||
      typeof ev.event_id !== 'string' ||
      !appliedIds.has(ev.event_id) ||
      retractedIds.has(ev.event_id) ||
      !isPlainObject(ev.value)
    ) {
      continue
    }
    const { kind, id } = ev.value
    if (typeof id !== 'string' || !id) continue
    if (typeof kind === 'string' && Object.hasOwn(decisions, kind)) decisions[kind].set(id, ev)
  }

  const recommend = library?.json?.(RECOMMEND_PATH) ?? null
  const prep = library?.json?.(PREP_PATH) ?? null

  return { decisions, recommend, prep }
}

function lookupPrep(prep, eventId) {
  if (!eventId || !isPlainObject(prep)) return null
  if (Object.hasOwn(prep, eventId) && isPlainObject(prep[eventId])) {
    return prep[eventId]
  }
  if (
    Object.hasOwn(prep, 'packets') &&
    isPlainObject(prep.packets) &&
    Object.hasOwn(prep.packets, eventId) &&
    isPlainObject(prep.packets[eventId])
  ) {
    return prep.packets[eventId]
  }
  return null
}

function proofRevisionMatches(proofEv, revision) {
  const rev = proofEv?.value?.revision
  if (rev === undefined || rev === null || rev === '') return true
  return revision !== undefined && revision !== null && revision === rev
}

function sanitizePacket(raw) {
  if (!isPlainObject(raw)) return null
  return {
    counter: typeof raw.counter === 'string' ? raw.counter : '',
    gap: typeof raw.gap === 'string' ? raw.gap : '',
    next: typeof raw.next === 'string' ? raw.next : '',
    guest: typeof raw.guest === 'string' ? raw.guest : '',
  }
}

function sanitizeBlocks(raw) {
  if (!Array.isArray(raw)) return undefined
  const blocks = []
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue
    const block = {}
    for (const key of ['title', 'body', 'quote', 'meta']) {
      if (typeof entry[key] === 'string' && entry[key]) {
        block[key] = entry[key]
      }
    }
    if (Object.keys(block).length) blocks.push(block)
  }
  return blocks.length ? blocks : undefined
}

function projectItem(row, payload, packet) {
  const item = {
    id: typeof row.id === 'string' ? row.id : String(row.id ?? ''),
    kind: typeof row.kind === 'string' ? row.kind : '',
    grp: typeof row.grp === 'string' ? row.grp : '',
    title: typeof row.title === 'string' ? row.title : '',
    lead: typeof row.lead === 'string' ? row.lead : '',
    day: typeof row.day === 'string' ? row.day : '',
  }

  if (isPlainObject(payload)) {
    const blocks = sanitizeBlocks(payload.blocks)
    if (blocks) item.blocks = blocks
    for (const key of ['code', 'ask', 'guest', 'growth']) {
      if (typeof payload[key] === 'string' && payload[key]) {
        item[key] = payload[key]
      }
    }
  }

  if (packet) item.packet = packet
  return item
}

function buildRankMap(recommend) {
  const ranks = new Map()
  const list = isPlainObject(recommend) && Array.isArray(recommend.pitches) ? recommend.pitches : []
  for (let i = 0; i < list.length; i++) {
    const entry = list[i]
    const id = typeof entry === 'string'
      ? entry
      : isPlainObject(entry) && typeof entry.id === 'string'
        ? entry.id
        : ''
    if (id && !ranks.has(id)) ranks.set(id, i)
  }
  return ranks
}

function loadPayloads(db, ids) {
  const payloads = new Map()
  if (!ids.length) return payloads
  const sql = `SELECT id, payload FROM item WHERE id IN (${ids.map(() => '?').join(', ')})`
  const rows = db.prepare(sql).all(...ids)
  for (const row of rows) {
    const id = typeof row.id === 'string' ? row.id : String(row.id ?? '')
    payloads.set(id, parseObject(row.payload))
  }
  return payloads
}

function selectInbox(poolCandidates, recommend) {
  const todayStr = today()
  const cutoffStr = shiftDay(todayStr, -(INBOX_WINDOW_DAYS - 1))
  const recent = poolCandidates.filter(
    c => iso(c.day) && c.day >= cutoffStr && c.day <= todayStr
  )
  if (!recent.length) return []

  const ranks = buildRankMap(recommend)
  const ordered = recent.slice().sort((a, b) => {
    const ra = ranks.has(a.id) ? ranks.get(a.id) : Infinity
    const rb = ranks.has(b.id) ? ranks.get(b.id) : Infinity
    if (ra !== rb) return ra - rb
    if (a.day !== b.day) return a.day > b.day ? -1 : 1
    const ai = a.kind === 'innovation' ? 0 : 1
    const bi = b.kind === 'innovation' ? 0 : 1
    if (ai !== bi) return ai - bi
    if (a.ord !== b.ord) return a.ord - b.ord
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  const picked = []
  const pickedIds = new Set()
  const seenSources = new Set()
  const kindCounts = new Map()

  for (const c of ordered) {
    if (picked.length >= INBOX_LIMIT) break
    const src = sourceKey(c.id)
    if (seenSources.has(src)) continue
    const kCount = kindCounts.get(c.kind) || 0
    if (kCount >= INBOX_KIND_CAP) continue
    picked.push(c)
    pickedIds.add(c.id)
    seenSources.add(src)
    kindCounts.set(c.kind, kCount + 1)
  }

  if (picked.length < INBOX_LIMIT) {
    for (const c of ordered) {
      if (picked.length >= INBOX_LIMIT) break
      if (pickedIds.has(c.id)) continue
      const src = sourceKey(c.id)
      if (seenSources.has(src)) continue
      picked.push(c)
      pickedIds.add(c.id)
      seenSources.add(src)
    }
  }

  return picked
}

function matchesQuery(row, needle) {
  if (!needle) return true
  return `${row.title} ${row.grp} ${row.lead}`.toLowerCase().includes(needle)
}

function summarizeGroups(candidates) {
  const map = new Map()
  for (const c of candidates) {
    const grp = c.grp
    if (!grp) continue
    map.set(grp, (map.get(grp) || 0) + 1)
  }
  return Array.from(map.entries())
    .map(([grp, n]) => ({ grp, n }))
    .sort((a, b) => b.n - a.n || (a.grp < b.grp ? -1 : a.grp > b.grp ? 1 : 0))
}

function emptyCounts() {
  return { inbox: 0, pool: 0, selected: 0, prep: 0, done: 0, declined: 0 }
}

// 兼容书库已有的精简投影。只有选题栏目需要原件、评价与本地状态叠加。
export function browsePitches(library, params = {}) {
  return browse(library, params, false)
}

export function pitchQueries(library) {
  return {
    'columnPitches.browse': params => browse(library, params, true),
    'columnPitches.item': id => {
      if (!validId(id)) return null
      const db = library?.book?.()
      if (!hasTable(db, 'item')) return null
      const row = db.prepare(`SELECT id,kind,grp,title,lead,day,payload FROM item WHERE id=?
        AND kind IN (${CANDIDATE_KINDS.map(() => '?').join(',')})`).get(id, ...CANDIDATE_KINDS)
      if (!row) return null
      const payload = parseObject(row.payload)
      const state = loadPersonalState(library)
      const packet = sourcePacket(state, id, payload?.revision)
      return enrich(db, projectItem(row, payload, sanitizePacket(packet)), payload, state, packet)
    },
  }
}

function sourcePacket({ decisions, prep }, id, revision) {
  for (const event of [decisions.pitch.get(id), decisions.proof.get(id)]) {
    if (!event || !proofRevisionMatches(event, revision)) continue
    const packet = lookupPrep(prep, event.event_id)
    if (!packet || (packet.id && packet.id !== id) || (packet.event_id && packet.event_id !== event.event_id)) continue
    if (packet.revision != null && packet.revision !== revision) continue
    return packet
  }
  return null
}

function version(value) {
  return typeof value === 'number' || typeof value === 'string' ? value : ''
}

function sourceChoices(decisions, id) {
  const out = {}
  for (const [kind, events] of Object.entries(decisions)) {
    const value = events.get(id)?.value
    if (!value || !['yes','no','reset','done','known','miss'].includes(value.action)) continue
    out[kind] = { action: value.action, reason: str(value.reason).slice(0, 240), version: version(value.revision) }
  }
  return out
}

// 路径及链接只来自阅读站的登记表。备料内的任意链接、文件路径均不交给页面。
// 相关原件必须精确匹配完整摘要，打开时 data.originalDocument 再校验文件和授权。
function evidence(db, id, packet) {
  const originals = [], leads = [], seen = new Set()
  const declared = key => Array.isArray(packet?.[key]) ? packet[key].slice(0, 100) : []
  const refs = [...declared('originals'), ...declared('leads')]
  if (!hasTable(db, 'source') || !hasTable(db, 'source_file')) {
    return { originals, leads, unresolved: refs.length }
  }
  const fields = 'SELECT s.id AS owner, s.path, f.sha256, f.proof, i.title FROM source s JOIN source_file f USING(path) JOIN item i ON i.id=s.id'
  const own = db.prepare(fields + ' WHERE s.id=? ORDER BY s.path LIMIT 100').all(id)
  const add = (rows, entry, title) => {
    if (!validId(entry?.owner) || !allowedOriginal(entry.owner, entry)) return
    if (seen.has(entry.sha256)) return
    seen.add(entry.sha256)
    const ref = sha(entry.path).slice(0,20)
    rows.push({
      key: entry.sha256,
      title: str(title).slice(0, 220) || str(entry.title).slice(0, 160) + ' · ' + entry.sha256.slice(0,8),
      url: '/original/' + encodeURIComponent(entry.owner) + '?ref=' + ref + '&digest=' + entry.sha256,
    })
  }
  const digest = r => typeof r === 'string' ? r : str(r?.sha256 || r?.sha)
  const titles = new Map(declared('originals').map(r => [digest(r),r?.title]))
  for (const entry of own) add(originals, entry, titles.get(entry.sha256))
  const wanted = [...new Set(refs.map(digest).filter(d => /^[0-9a-f]{64}$/.test(d) && !seen.has(d)))]
  if (wanted.length) {
    const matching = db.prepare(fields + ' WHERE f.sha256 IN (' + wanted.map(() => '?').join(',') +
      ') AND ' + visible + ' ORDER BY i.day DESC,s.id,s.path LIMIT 1000').all(...wanted)
    for (const ref of refs) {
      const hit = matching.find(row => row.sha256 === digest(ref) && validId(row.owner) && allowedOriginal(row.owner, row))
      if (hit) add(titles.has(hit.sha256) ? originals : leads, hit, ref?.title)
    }
  }
  return { originals, leads, unresolved: refs.filter(r => !seen.has(digest(r))).length }
}

function enrich(db, item, payload, state, packet) {
  const excerpts = [], seen = new Set()
  const add = (label, raw) => {
    const text = str(raw).slice(0, 2000)
    if (!text || seen.has(text) || excerpts.length >= 24) return
    seen.add(text)
    excerpts.push({ key: sha('excerpt:' + text), label: str(label).slice(0,100), text })
  }
  // 写作侧会按原文逐字核对，引文只取阅读详情实际使用的正文。手记与补查意见不作为引文。
  if (str(payload?.md)) {
    for (const part of payload.md.split(/\n\s*\n/)) add('原文段落 ' + (excerpts.length + 1), part)
  } else {
    add('导语', item.lead)
    for (const block of item.blocks || []) {
      add(block.title || '原文', block.body)
      add(block.title ? block.title + ' · 引文' : '引文', block.quote)
    }
  }
  const revision = version(payload?.revision)
  const materials = evidence(db, item.id, packet)
  const fingerprint = sha(JSON.stringify([item.id,item.kind,item.grp,item.title,item.day,item.lead,revision,payload,
    materials.originals.map(original => original.key)]))
  // 摘录已包含可选用的正文片段，不把长篇 blocks 重新发送一遍。
  delete item.blocks
  return {
    ...item, ...materials, excerpts, revision, fingerprint,
    source: sourceChoices(state.decisions,item.id),
    packetDay: iso(packet?.day) ? packet.day : '',
  }
}

function browse(library, params, enhanced) {
  const opts = isPlainObject(params) ? params : {}
  const q = str(opts.q)
  const group = str(opts.group)
  const rawDay = str(opts.day)
  const day = iso(rawDay) ? rawDay : ''
  const facet = str(opts.facet)
  const tab = str(opts.tab)
  const rawState = str(opts.state)
  const state = VALID_STATES.has(rawState) ? rawState : 'inbox'
  const requestedPage = parsePage(opts.page)

  const db = library?.book?.()
  if (!db || !hasTable(db, 'item')) {
    return {
      available: false,
      count: 0,
      page: 1,
      pages: 0,
      rows: [],
      groups: [],
      q,
      group,
      day,
      facet,
      tab,
      state,
      counts: emptyCounts(),
    }
  }

  const rawRows = db.prepare(CANDIDATE_SQL).all(...CANDIDATE_KINDS)
  const personal = loadPersonalState(library)
  const { decisions, recommend } = personal

  // 在筛选、推荐和分页前叠加本机记录，只接收 ID/动作，不传递私人备料或理由。
  const local = new Map()
  if (enhanced && Array.isArray(opts.local)) {
    for (const pair of opts.local) {
      if (Array.isArray(pair) && validId(pair[0]) &&
          ['yes','no','done','reset'].includes(pair[1])) local.set(pair[0], pair[1])
    }
  }
  const localPrep = new Set(enhanced && Array.isArray(opts.localPrep) ? opts.localPrep.filter(validId) : [])
  const actionFor = id => local.get(id) ?? decisions.pitch.get(id)?.value.action
  const decidedSources = new Set()
  for (const { id } of rawRows) {
    if (Object.hasOwn(ACTION_TO_STATE, actionFor(id))) decidedSources.add(sourceKey(id))
  }

  const lanes = {
    inbox: [],
    pool: [],
    selected: [],
    prep: [],
    done: [],
    declined: [],
  }

  const needle = q.toLowerCase()

  for (const row of rawRows) {
    const id = typeof row.id === 'string' ? row.id : String(row.id ?? '')
    if (enhanced && !validId(id)) continue
    const action = actionFor(id)
    const decidedLane = Object.hasOwn(ACTION_TO_STATE, action) ? ACTION_TO_STATE[action] : ''

    const duplicate = !decidedLane && decidedSources.has(sourceKey(id))
    if (duplicate && !localPrep.has(id)) continue

    const candidate = {
      id,
      kind: typeof row.kind === 'string' ? row.kind : '',
      grp: typeof row.grp === 'string' ? row.grp : '',
      title: typeof row.title === 'string' ? row.title : '',
      lead: typeof row.lead === 'string' ? row.lead : '',
      day: typeof row.day === 'string' ? row.day : '',
      ord: Number.isFinite(Number(row.ord)) ? Number(row.ord) : 0,
      packet: null,
    }

    if (needle && !matchesQuery(candidate, needle)) {
      continue
    }

    candidate.rawPacket = sourcePacket(personal, id, row.revision)
    candidate.packet = sanitizePacket(candidate.rawPacket)

    if (decidedLane) {
      lanes[decidedLane].push(candidate)
    } else if (!duplicate) {
      lanes.pool.push(candidate)
    }

    if (candidate.packet || localPrep.has(id)) {
      lanes.prep.push(candidate)
    }
  }

  lanes.inbox = selectInbox(lanes.pool, recommend)

  const counts = {
    inbox: lanes.inbox.length,
    pool: lanes.pool.length,
    selected: lanes.selected.length,
    prep: lanes.prep.length,
    done: lanes.done.length,
    declined: lanes.declined.length,
  }

  let active = lanes[state]
  if (day) active = active.filter(c => c.day === day)
  const groups = summarizeGroups(active)
  if (group) active = active.filter(c => c.grp === group)

  const count = active.length
  const pages = count > 0 ? Math.ceil(count / PAGE_SIZE) : 0
  const page = pages > 0 ? Math.min(requestedPage, pages) : 1
  const start = (page - 1) * PAGE_SIZE
  const pageSlice = active.slice(start, start + PAGE_SIZE)
  const payloads = loadPayloads(db, pageSlice.map(c => c.id))
  const rows = pageSlice.map(c => {
    const payload = payloads.get(c.id)
    const item = projectItem(c, payload, c.packet)
    return enhanced ? enrich(db, item, payload, personal, c.rawPacket) : item
  })

  return {
    available: true,
    count,
    page,
    pages,
    rows,
    groups,
    q,
    group,
    day,
    facet,
    tab,
    state,
    counts,
  }
}
