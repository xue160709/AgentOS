// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import {hasTable, sha} from './library.mjs'
import {paperRecord} from './papers.mjs'
const digest = value => sha(JSON.stringify(value))
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/
const hashPattern = /^[0-9a-f]{64}$/
export const visible =
  "(kind<>'report' or instr('/'||upper(coalesce(json_extract(payload,'$.filename'),'')),'/EN/')=0)"
const fields = 'id,kind,grp,title,lead,day,payload'
const clean = (text) => (typeof text === 'string' ? text.trim().replace(/\s+/g, ' ') : '')
export const validId = (id) => typeof id === 'string' && idPattern.test(id) && !id.includes('..')
const refsFor = (db) =>
  db.prepare(
    'SELECT s.path,f.sha256,f.proof FROM source s JOIN source_file f USING(path) WHERE s.id=? ORDER BY s.path',
  )

// Capture the full passage, not a short display title. Moving an export line is
// harmless. Changing the passage, speaker, source version or wording is not.
export function readerHash(row, refs) {
  const payload = JSON.parse(row.payload)
  if (row.kind === 'note') {
    for (const block of payload.blocks || []) {
      if (/^本地导出第 \d+ 行$/.test(block.meta)) delete block.meta
    }
  }
  return digest([
    row.kind,
    row.grp,
    row.title,
    row.lead,
    row.day,
    payload,
    refs.map((r) => [r.path, r.sha256]),
  ])
}

export function bookHash(db, row) {
  return readerHash(row, refsFor(db).all(row.id))
}

function bookRow(row, refs) {
  if (!row || !validId(row.id)) return null
  const data = JSON.parse(row.payload)
  const pin = {
    space: 'read',
    id: row.id,
    kind: row.kind,
    group: row.grp,
    title: row.title,
    day: row.day,
    hash: readerHash(row, refs),
  }
  // These are preview/insert choices. Keep personal comments separate from quotations.
  const passages = []
  if (row.kind === 'note') {
    for (const b of data.blocks || []) {
      if (b.quote)
        passages.push({ label: '书中原文', text: clean(b.quote), by: clean(b.body), chapter: clean(b.title) })
      if (b.title === '我的想法' && b.body) passages.push({ label: '我的想法', text: clean(b.body) })
    }
  }
  // Keep a short comparison for explicit saves, never a copy of personal thoughts.
  const excerpt = row.kind === 'note' ? passages.find((p) => p.label === '书中原文')?.text : clean(row.lead)
  if (excerpt && excerpt !== row.title) pin.excerpt = excerpt.slice(0, 120)
  return { pin, refs, passages, row: { ...row, data } }
}

export function registry(library, db) {
  const queries = db && {
    byId: db.prepare('SELECT ' + fields + ' FROM item WHERE id=? AND ' + visible),
    refs: hasTable(db, 'source') && hasTable(db, 'source_file') ? refsFor(db) : { all: () => [] },
    same: db.prepare(
      'SELECT ' + fields + ' FROM item WHERE kind=? AND title=? AND day=? AND ' + visible + ' LIMIT 101',
    ),
  }
  return async (target) => {
    if (target?.space === 'paper') return paperRecord(library, target)
    if (
      !target ||
      !validId(target.id) ||
      (target.hash != null && (typeof target.hash !== 'string' || !hashPattern.test(target.hash)))
    )
      return { status: 'missing' }
    if (!queries || target.space !== 'read') return { status: 'missing' }
    const entry = bookRow(queries.byId.get(target.id), queries.refs.all(target.id))
    if (entry && target.version != null && entry.pin.version !== target.version) return { status: 'changed' }
    if (entry && (!target.hash || entry.pin.hash === target.hash)) return { status: 'ok', entry }
    // A renamed id must match the entire content and registered material versions.
    // Neither a duplicate nor a reused id may silently take over a saved reference.
    if (
      target.space === 'read' &&
      target.hash &&
      typeof target.title === 'string' &&
      target.title.length <= 512 &&
      typeof target.kind === 'string' &&
      typeof target.day === 'string'
    ) {
      const rows = queries.same.all(target.kind, target.title, target.day)
      if (rows.length > 100) return { status: 'ambiguous' }
      const matches = rows
        .map((row) => bookRow(row, queries.refs.all(row.id)))
        .filter((x) => x?.pin.hash === target.hash)
      if (matches.length > 1) return { status: 'ambiguous' }
      if (matches.length === 1) return { status: 'moved', entry: matches[0] }
    }
    return { status: entry ? 'changed' : 'missing' }
  }
}

export function resolved({ status, entry }) {
  if (!entry) return { status }
  const { pin, passages } = entry
  return { status, pin, passages: passages.filter((p) => p.text && p.text.length <= 5000).slice(0, 4) }
}
