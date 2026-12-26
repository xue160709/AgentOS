// Adapted from IntelligentOS-APP (MIT), see LICENSE. No access outside the bound Library.
import {extname} from 'node:path'
// Read-only loader and real-time original verifier for D3 FutureOS intake records,
// their paired C3 discovery_ledger handoffs, and C3 problem version chains.
// Zero writes, zero rebuilds, zero caching across requests, zero private/draft reads.

import {createHash} from 'node:crypto'
const INTAKE_SCHEMA_VERSION = 1
const LEDGER_SCHEMA_VERSION = 2

const ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/
const VERSION_FILE_RE = /^(\d{8})\.json$/
const SHA256_RE = /^[a-f0-9]{64}$/
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const ISO_TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|z|([+-])(\d{2}):(\d{2}))$/
const FUTURE_ID_RE = /^F-(\d{2,})$/
const ABS_PATH_RE = /(?:\/(?:Users|home|private|var|tmp)\/[^\s，；。"'<>]+|[A-Za-z]:\\[^\s，；。"'<>]+)/g
const ABS_PATH_TEST_RE = /(?:\/(?:Users|home|private|var|tmp)\/[^\s，；。"'<>]+|[A-Za-z]:\\[^\s，；。"'<>]+)/
const MAX_JSON_BYTES = 4 * 1024 * 1024
const MAX_ORIGINAL_BYTES = 8 * 1024 * 1024
const SHORT_QUOTE_MAX = 240
const CONTEXT_RADIUS = 2
const CONTEXT_LINE_MAX = 160
const CONTEXT_SIDE_MAX = 64
const CONTEXT_TOTAL_MAX = 840
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000
const SENSITIVE_LINE_RE = new RegExp([
  '\\b(?:set-cookie|cookie|authorization|bearer|token|api[_-]?key|secret|password|passwd|private[_-]?key|client[_-]?secret|x-api-key|x-auth-token|session[_-]?id)\\b',
  '\\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,})\\b',
  '-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----',
  '(?:密钥|私钥|令牌|口令|私人笔记|私人资料|仅限个人|私有标记|私有数据|微信读书|个人书摘|个人台账|learningOS/personal|context/|\\.env\\b|PRIVATE\\s*ONLY|DO\\s*NOT\\s*SHARE|CONFIDENTIAL)',
].join('|'), 'i')

const EVIDENCE_ROOTS = ['raw', 'wiki/sources', 'researchOS/sources']
const PRIVATE_PREFIXES = ['context/', 'learningos/']
const PRIVATE_SEGS = new Set(['.env', 'personal', 'weread', '见机'])
const BLOCKED_PREFIXES = [
  'context/', 'learningos/', 'daily-reports/', 'cortexos/', 'worldos/', 'runs/',
  'archive/', 'projections/', 'memory/', 'futureos/', 'innovationos/', '.tmp/', '.git/',
  'wiki/entities/', 'wiki/topics/', 'wiki/analyses/', 'wiki/lenses/',
  'researchos/missions/', 'researchos/objects/',
]
const BINARY_EXTS = new Set([
  '.sqlite', '.sqlite3', '.db', '.wal', '.shm', '.png', '.jpg', '.jpeg', '.gif', '.webp',
  '.pdf', '.zip', '.gz', '.tar', '.bz2', '.xz', '.npz', '.npy', '.pyc', '.so', '.dylib',
  '.exe', '.bin', '.mp3', '.mp4', '.wav', '.mov', '.woff', '.woff2', '.ttf',
])

export const DECISION_ZH = {
  accept: '接收',
  reframe: '改题',
  wait: '等待',
  stop: '停止',
  to_research: '核实证据',
  to_explore: '先弄清问题',
  to_experiment: '做原型验证',
}

export const HANDOFF_STATUS = {
  accept: 'accepted',
  reframe: 'reframed',
  wait: 'waiting',
  stop: 'stopped',
  to_research: 'routed_to_research',
  to_explore: 'routed_to_explore',
  to_experiment: 'routed_to_experiment',
  close: 'closed',
}

export const STATUS_ZH = {
  open: '待接收',
  accepted: '已接收',
  reframed: '已改题',
  waiting: '等待中',
  stopped: '已停止',
  routed_to_research: '核实证据中',
  routed_to_explore: '正在弄清问题',
  routed_to_experiment: '原型验证中',
  closed: '已关闭',
}

export const ORIGIN_ZH = {
  observed: '现实观察',
  experience_backcast: '从体验倒推',
}

export const GAP_ZH = {
  evidence: '缺证据',
  understanding: '缺理解',
  capability: '缺能力',
  integration: '缺整合',
}

export const NEXT_STEP_ZH = {
  research: '核实证据',
  explore: '先弄清问题',
  experiment: '做原型验证',
}

export const OWNER_ZH = {
  evidence: '研究核实',
  understanding: '方向探索',
  capability: '原型与体验验证',
  integration: '集成验证',
}

export const EVIDENCE_ROLE_ZH = {
  first_evidence: '首次原件',
  supporting: '支撑原件',
  counter: '反证原件',
  context: '背景原件',
}

export const ALT_KIND_ZH = {
  world: '另一种现实解释',
  artifact: '口径或样本偏差',
}

export const ALT_STATUS_ZH = {
  open: '待排除',
  set_aside: '暂搁置',
  unchecked: '尚未核查',
}

export const HANDOFF_ACTION_ZH = {
  created: '核读交接',
  ...DECISION_ZH,
  close: '关闭',
}

const EVIDENCE_STATUS_ZH = {
  verified: '本次已核对',
  missing: '原件缺失',
  sha_mismatch: '原件已变动',
  line_mismatch: '行号已偏移',
  quote_mismatch: '引文未对齐',
  symlink_blocked: '符号链接已拦',
  invalid_text: '原件格式不符',
  disallowed_path: '非公开原件目录',
  private_path_blocked: '涉及私人路径已拒',
  path_traversal_blocked: '路径异常已拒',
  invalid_ref: '引用字段不完整',
}

const utf8Strict = new TextDecoder('utf-8', {fatal: true})

const sha256Hex = buf => createHash('sha256').update(buf).digest('hex')
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isNonEmptyText = v => typeof v === 'string' && v.trim().length > 0
const pad2 = n => String(n).padStart(2, '0')

export function isValidId(id) {
  return typeof id === 'string' && ID_RE.test(id)
}

export function isValidDate(value) {
  if (typeof value !== 'string') return false
  const m = DATE_RE.exec(value)
  if (!m) return false
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d
}

export function parseIsoTimestamp(value) {
  if (typeof value !== 'string') return null
  const m = ISO_TS_RE.exec(value.trim())
  if (!m) return null
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  const hh = Number(m[4]), mm = Number(m[5]), ss = m[6] ? Number(m[6]) : 0
  if (!isValidDate(`${m[1]}-${m[2]}-${m[3]}`)) return null
  if (hh > 23 || mm > 59 || ss > 59) return null
  let offsetMs = 0
  if (m[8]) {
    const oh = Number(m[9]), om = Number(m[10])
    if (oh > 23 || om > 59) return null
    const sign = m[8] === '+' ? 1 : -1
    offsetMs = sign * (oh * 60 + om) * 60 * 1000
  }
  return Date.UTC(y, mo - 1, d, hh, mm, ss) - offsetMs
}

export function formatShanghaiTime(value) {
  const ms = parseIsoTimestamp(value)
  if (ms === null) return null
  const bj = new Date(ms + SHANGHAI_OFFSET_MS)
  return `${bj.getUTCFullYear()}-${pad2(bj.getUTCMonth() + 1)}-${pad2(bj.getUTCDate())} ${pad2(bj.getUTCHours())}:${pad2(bj.getUTCMinutes())}`
}

// 三份登记链必须在同一个资料根目录内逐版匹配，拒绝缺版本、跳号或历史拼接。
function readSafeJson(library, segments) {
  const bytes = library.bytes(segments.join('/'), MAX_JSON_BYTES)
  if (!bytes) return null
  try {
    const record = JSON.parse(utf8Strict.decode(bytes))
    return isPlainObject(record) ? record : null
  } catch { return null }
}

function readVersionedChain(rootReal, baseSegments, idKey, expectedId, expectedSchema) {
  if (!isValidId(expectedId)) return null
  const vDirSegs = [...baseSegments, expectedId, 'versions']
  const entries = rootReal.entries(vDirSegs.join('/'))
  if (entries.some(e=>e.name.endsWith('.json') && !VERSION_FILE_RE.test(e.name))) return null
  const versionFiles = []
  for (const ent of entries) {
    const m = VERSION_FILE_RE.exec(ent.name)
    if (!m) continue
    // Fail closed if any version file is a symlink or non-regular file.
    if (ent.isSymbolicLink() || !ent.isFile()) return null
    const ver = Number(m[1])
    if (!Number.isInteger(ver) || ver < 1) return null
    versionFiles.push({ver, name: ent.name})
  }
  if (!versionFiles.length) return null
  versionFiles.sort((a, b) => a.ver - b.ver)

  const chain = []
  for (let i = 0; i < versionFiles.length; i++) {
    const {ver, name} = versionFiles[i]
    // Strictly require contiguous 1..N versions, known schema, and valid timestamp.
    if (ver !== i + 1) return null
    const env = readSafeJson(rootReal, [...vDirSegs, name])
    if (!env) return null
    if (env.schema_version !== expectedSchema) return null
    if (env.version !== ver) return null
    if (env.base_version !== ver - 1) return null
    if (parseIsoTimestamp(env.saved_at) === null) return null
    if (env[idKey] !== expectedId) return null
    if (!isPlainObject(env.record) || env.record[idKey] !== expectedId) return null
    chain.push(env)
  }
  return chain
}

export function classifyEvidencePath(relPath) {
  if (!isNonEmptyText(relPath)) return {ok: false, status: 'invalid_ref', norm: null, segments: null}
  const raw = relPath.trim()
  if (/[\x00-\x1f\\]/.test(raw) || raw.startsWith('/') || raw.startsWith('~') || /^[A-Za-z]:/.test(raw)) {
    return {ok: false, status: 'path_traversal_blocked', norm: null, segments: null}
  }
  const segs = raw.split('/').filter(Boolean)
  if (!segs.length || segs.some(s => s === '.' || s === '..')) {
    return {ok: false, status: 'path_traversal_blocked', norm: null, segments: null}
  }
  const norm = segs.join('/')
  const lowerNorm = norm.toLowerCase()
  for (const seg of segs) {
    const pl = seg.toLowerCase()
    if (pl === '.env' || pl.startsWith('.env.') || PRIVATE_SEGS.has(pl)) {
      return {ok: false, status: 'private_path_blocked', norm: null, segments: null}
    }
  }
  if (PRIVATE_PREFIXES.some(pre => lowerNorm.startsWith(pre))) {
    return {ok: false, status: 'private_path_blocked', norm: null, segments: null}
  }
  if (BLOCKED_PREFIXES.some(pre => lowerNorm.startsWith(pre))) {
    return {ok: false, status: 'disallowed_path', norm: null, segments: null}
  }
  if (!EVIDENCE_ROOTS.some(r => norm.startsWith(r + '/'))) {
    return {ok: false, status: 'disallowed_path', norm: null, segments: null}
  }
  if (BINARY_EXTS.has(extname(norm).toLowerCase()) || !/\.(?:md|txt)$/i.test(norm)) {
    return {ok: false, status: 'invalid_text', norm, segments: null}
  }
  return {ok: true, status: 'ok', norm, segments: segs}
}

function sliceCodePoints(text, start, end) {
  if (!/[\uD800-\uDFFF]/.test(text)) {
    if (start < 0 || end > text.length || start >= end) return null
    let lineStart = 1
    for (let i = 0; i < start; i++) if (text.charCodeAt(i) === 10) lineStart++
    let lineEnd = lineStart
    const lastIdx = Math.max(start, end - 1)
    for (let i = start; i < lastIdx; i++) if (text.charCodeAt(i) === 10) lineEnd++
    return {slice: text.slice(start, end), lineStart, lineEnd}
  }
  const chars = Array.from(text)
  if (start < 0 || end > chars.length || start >= end) return null
  let lineStart = 1
  for (let i = 0; i < start; i++) if (chars[i] === '\n') lineStart++
  let lineEnd = lineStart
  const lastIdx = Math.max(start, end - 1)
  for (let i = start; i < lastIdx; i++) if (chars[i] === '\n') lineEnd++
  return {slice: chars.slice(start, end).join(''), lineStart, lineEnd}
}

function truncateQuote(quote) {
  const chars = Array.from(quote)
  if (chars.length <= SHORT_QUOTE_MAX) return {short: quote, truncated: false}
  return {short: chars.slice(0, SHORT_QUOTE_MAX).join('') + '…', truncated: true}
}

function cleanText(value, max = 600) {
  if (typeof value !== 'string') return ''
  const cleaned = value.replace(ABS_PATH_RE, '').trim()
  return cleaned.length <= max ? cleaned : cleaned.slice(0, max - 1) + '…'
}

function isSensitiveContextLine(line) {
  if (!line) return false
  return SENSITIVE_LINE_RE.test(line) || ABS_PATH_TEST_RE.test(line)
}

function buildVerifiedContext(body, startExp, endExp, lineStart, lineEnd) {
  const chars = Array.from(body)
  const lineRanges = []
  let pos = 0
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === '\n') {
      lineRanges.push({start: pos, end: i})
      pos = i + 1
    }
  }
  if (pos < chars.length) {
    lineRanges.push({start: pos, end: chars.length})
  }
  const totalLines = lineRanges.length
  if (!totalLines) return null

  let budget = CONTEXT_TOTAL_MAX
  let skippedSensitive = 0
  let truncatedBefore = false
  let truncatedAfter = false
  const kept = new Map()

  for (let ln = lineStart; ln <= lineEnd; ln++) {
    const r = lineRanges[ln - 1]
    if (!r) break
    const lineChars = chars.slice(r.start, r.end)
    const cleanEnd = (lineChars.length > 0 && lineChars[lineChars.length - 1] === '\r')
      ? lineChars.length - 1 : lineChars.length
    const hlStart = Math.max(startExp, r.start) - r.start
    const hlEnd = Math.min(endExp, r.end) - r.start
    const matchChars = lineChars.slice(hlStart, hlEnd)
    if (budget <= 0) {
      truncatedAfter = true
      break
    }
    let matchStr, ellipsisEnd = false
    if (matchChars.length <= budget) {
      matchStr = matchChars.join('')
      budget -= matchChars.length
    } else {
      matchStr = matchChars.slice(0, budget).join('')
      budget = 0
      ellipsisEnd = true
      truncatedAfter = true
    }
    kept.set(ln, {
      line: ln,
      isQuote: true,
      beforeRaw: lineChars.slice(0, hlStart),
      afterRaw: lineChars.slice(hlEnd, cleanEnd > hlEnd ? cleanEnd : hlEnd),
      before: '',
      match: matchStr,
      after: '',
      ellipsisStart: false,
      ellipsisEnd,
    })
  }

  const firstQuoteRow = kept.get(lineStart)
  if (firstQuoteRow && firstQuoteRow.beforeRaw.length > 0) {
    const rawBeforeStr = firstQuoteRow.beforeRaw.join('')
    if (isSensitiveContextLine(rawBeforeStr)) {
      skippedSensitive++
      firstQuoteRow.ellipsisStart = true
    } else if (budget > 0) {
      const take = Math.min(CONTEXT_SIDE_MAX, budget, firstQuoteRow.beforeRaw.length)
      if (take < firstQuoteRow.beforeRaw.length) firstQuoteRow.ellipsisStart = true
      firstQuoteRow.before = firstQuoteRow.beforeRaw.slice(firstQuoteRow.beforeRaw.length - take).join('')
      budget -= take
    } else {
      firstQuoteRow.ellipsisStart = true
    }
  }

  const lastQuoteRow = kept.get(lineEnd)
  if (lastQuoteRow && !lastQuoteRow.ellipsisEnd && lastQuoteRow.afterRaw.length > 0) {
    const rawAfterStr = lastQuoteRow.afterRaw.join('')
    if (isSensitiveContextLine(rawAfterStr)) {
      skippedSensitive++
      lastQuoteRow.ellipsisEnd = true
    } else if (budget > 0) {
      const take = Math.min(CONTEXT_SIDE_MAX, budget, lastQuoteRow.afterRaw.length)
      if (take < lastQuoteRow.afterRaw.length) lastQuoteRow.ellipsisEnd = true
      lastQuoteRow.after = lastQuoteRow.afterRaw.slice(0, take).join('')
      budget -= take
    } else {
      lastQuoteRow.ellipsisEnd = true
    }
  }

  const candidates = []
  for (let d = 1; d <= CONTEXT_RADIUS; d++) {
    if (lineStart - d >= 1) candidates.push({ln: lineStart - d, side: 'before'})
    if (lineEnd + d <= totalLines) candidates.push({ln: lineEnd + d, side: 'after'})
  }
  for (const {ln, side} of candidates) {
    const r = lineRanges[ln - 1]
    if (!r) continue
    let lineChars = chars.slice(r.start, r.end)
    if (lineChars.length > 0 && lineChars[lineChars.length - 1] === '\r') {
      lineChars = lineChars.slice(0, lineChars.length - 1)
    }
    const rawStr = lineChars.join('')
    if (isSensitiveContextLine(rawStr)) {
      skippedSensitive++
      continue
    }
    if (budget <= 0) {
      if (side === 'before') truncatedBefore = true
      else truncatedAfter = true
      continue
    }
    const take = Math.min(CONTEXT_LINE_MAX, budget, lineChars.length)
    const ellipsisEnd = take < lineChars.length
    const text = lineChars.slice(0, take).join('')
    budget -= take
    kept.set(ln, {
      line: ln,
      isQuote: false,
      before: text,
      match: '',
      after: '',
      ellipsisStart: false,
      ellipsisEnd,
    })
  }

  const lines = [...kept.values()]
    .sort((a, b) => a.line - b.line)
    .map(({line, isQuote, before, match, after, ellipsisStart, ellipsisEnd}) => ({
      line, isQuote, before, match, after, ellipsisStart, ellipsisEnd,
    }))
  const windowStart = lines.length ? lines[0].line : lineStart
  const windowEnd = lines.length ? lines[lines.length - 1].line : lineEnd
  if (windowStart > 1) truncatedBefore = true
  if (windowEnd < totalLines) truncatedAfter = true
  const totalChars = lines.reduce(
    (n, row) => n + Array.from(row.before).length + Array.from(row.match).length + Array.from(row.after).length,
    0,
  )
  return {windowStart, windowEnd, totalLines, truncatedBefore, truncatedAfter, skippedSensitive, totalChars, lines}
}

function formatEventTime(raw) {
  if (!isNonEmptyText(raw)) return ''
  const s = raw.trim()
  if (s.toLowerCase() === 'unknown') return ''
  if (isValidDate(s)) return s
  const bj = formatShanghaiTime(s)
  return bj || cleanText(s, 32)
}

export function verifyEvidenceRef(root, ref) {
  const rootReal = root
  const role = Object.hasOwn(EVIDENCE_ROLE_ZH, ref?.role) ? ref.role : 'supporting'
  const roleZh = EVIDENCE_ROLE_ZH[role]
  const refId = isNonEmptyText(ref?.ref_id) ? ref.ref_id.trim() : 'e?'
  const sourceFamilyRaw = isNonEmptyText(ref?.source_family) ? ref.source_family.trim() : ''
  const sourceFamily = sourceFamilyRaw && sourceFamilyRaw.toLowerCase() !== 'unknown' ? sourceFamilyRaw : ''
  const eventTime = formatEventTime(ref?.event_time)
  const collectedAt = isNonEmptyText(ref?.collected_at) ? ref.collected_at.trim() : ''
  const expectedSha = typeof ref?.sha256 === 'string' && SHA256_RE.test(ref.sha256) ? ref.sha256 : null
  const lineStartExp = Number.isInteger(ref?.line_start) && ref.line_start >= 1 ? ref.line_start : null
  const lineEndExp = Number.isInteger(ref?.line_end) && lineStartExp && ref.line_end >= lineStartExp ? ref.line_end : null
  const startExp = Number.isInteger(ref?.start) && ref.start >= 0 ? ref.start : null
  const endExp = Number.isInteger(ref?.end) && startExp !== null && ref.end > startExp ? ref.end : null
  const quoteExp = isNonEmptyText(ref?.quote) ? ref.quote : null

  // Never expose quote or note (which may contain quotes) when original fails verification.
  const baseFail = (status, extra = {}) => ({
    refId,
    role,
    roleZh,
    note: '',
    sourceFamily,
    eventTime,
    collectedAt,
    verified: false,
    status,
    statusZh: EVIDENCE_STATUS_ZH[status] || '原件状态不明',
    shaMatched: false,
    lineMatched: false,
    quote: null,
    fullQuote: null,
    truncated: false,
    context: null,
    lineStart: lineStartExp,
    lineEnd: lineEndExp,
    expectedSha,
    actualSha: null,
    path: null,
    ...extra,
  })

  if (!isPlainObject(ref)) return baseFail('invalid_ref')
  const classified = classifyEvidencePath(ref.path)
  if (!classified.ok) {
    return baseFail(classified.status, {path: classified.status === 'invalid_text' ? classified.norm : null})
  }
  if (!expectedSha || !quoteExp || startExp === null || endExp === null || !lineStartExp || !lineEndExp) {
    return baseFail('invalid_ref', {path: classified.norm})
  }
  if (!rootReal) return baseFail('missing', {path: classified.norm})

  // 先验证来源目录，再由宿主打开常规文件并重新核对身份。
  const bytes = rootReal.bytes(classified.norm, MAX_ORIGINAL_BYTES)
  if (!bytes) return baseFail('missing', {path: classified.norm})
  if (bytes.includes(0) || bytes.subarray(0, 16).toString('ascii') === 'SQLite format 3\0') {
    return baseFail('invalid_text', {path: classified.norm})
  }

  const actualSha = sha256Hex(bytes)
  if (actualSha !== expectedSha) {
    return baseFail('sha_mismatch', {path: classified.norm, actualSha, shaMatched: false})
  }

  let body
  try {
    body = utf8Strict.decode(bytes)
  } catch {
    return baseFail('invalid_text', {path: classified.norm, actualSha, shaMatched: true})
  }

  const loc = sliceCodePoints(body, startExp, endExp)
  if (!loc || loc.slice !== quoteExp) {
    return baseFail('quote_mismatch', {path: classified.norm, actualSha, shaMatched: true, lineMatched: false})
  }
  if (loc.lineStart !== lineStartExp || loc.lineEnd !== lineEndExp) {
    return baseFail('line_mismatch', {path: classified.norm, actualSha, shaMatched: true, lineMatched: false})
  }

  const {short, truncated} = truncateQuote(quoteExp)
  const context = buildVerifiedContext(body, startExp, endExp, loc.lineStart, loc.lineEnd)
  return {
    refId,
    role,
    roleZh,
    note: cleanText(ref?.note || '', 300),
    sourceFamily,
    eventTime,
    collectedAt,
    verified: true,
    status: 'verified',
    statusZh: EVIDENCE_STATUS_ZH.verified,
    shaMatched: true,
    lineMatched: true,
    quote: short,
    fullQuote: quoteExp,
    truncated,
    context,
    lineStart: loc.lineStart,
    lineEnd: loc.lineEnd,
    expectedSha,
    actualSha,
    path: classified.norm,
  }
}

function evidenceFingerprint(ref) {
  if (!isPlainObject(ref)) return null
  if (!isNonEmptyText(ref.ref_id) || !isNonEmptyText(ref.path) || !isNonEmptyText(ref.quote)) return null
  if (typeof ref.sha256 !== 'string' || !SHA256_RE.test(ref.sha256)) return null
  if (!Number.isInteger(ref.start) || !Number.isInteger(ref.end) || ref.start < 0 || ref.end <= ref.start) return null
  if (!Number.isInteger(ref.line_start) || !Number.isInteger(ref.line_end) || ref.line_start < 1 || ref.line_end < ref.line_start) return null
  return JSON.stringify([
    ref.ref_id.trim(),
    ref.path.trim(),
    ref.sha256,
    ref.start,
    ref.end,
    ref.line_start,
    ref.line_end,
    ref.quote,
  ])
}

function collectEvidenceFingerprints(refs) {
  if (!Array.isArray(refs) || refs.length === 0) return null
  const seenIds = new Set()
  const fps = []
  for (const r of refs) {
    const fp = evidenceFingerprint(r)
    if (!fp) return null
    const rid = r.ref_id.trim()
    if (seenIds.has(rid)) return null
    seenIds.add(rid)
    fps.push(fp)
  }
  fps.sort()
  return fps
}

function evidenceSetsMatch(refsA, refsB) {
  const a = collectEvidenceFingerprints(refsA)
  const b = collectEvidenceFingerprints(refsB)
  if (!a || !b || a.length !== b.length) return false
  return a.every((v, i) => v === b[i])
}

function evidenceSubsetOf(subsetRefs, supersetRefs) {
  const sub = collectEvidenceFingerprints(subsetRefs)
  const sup = collectEvidenceFingerprints(supersetRefs)
  if (!sub || !sup || sub.length > sup.length) return false
  const supSet = new Set(sup)
  return sub.every(fp => supSet.has(fp))
}

function hasBlockedPrivateOrEscapeRef(refs) {
  for (const r of refs) {
    const cls = classifyEvidencePath(r?.path)
    if (cls.status === 'private_path_blocked' || cls.status === 'path_traversal_blocked') return true
  }
  return false
}

function validateIntakeVersion(env, expectedPid, expectedOrigQ, expectedFrozenDate, expectedFrozenSha) {
  const rec = env?.record
  if (!isPlainObject(rec)) return false
  if (rec.problem_id !== expectedPid) return false
  if (!Object.hasOwn(DECISION_ZH, rec.decision)) return false
  if (rec.status !== HANDOFF_STATUS[rec.decision]) return false
  if (!Object.hasOwn(ORIGIN_ZH, rec.origin_mode)) return false
  if (!Object.hasOwn(GAP_ZH, rec.gap_kind)) return false
  if (!isNonEmptyText(rec.original_question) || !isNonEmptyText(rec.current_question) || !isNonEmptyText(rec.reason)) return false
  if (!isValidDate(rec.frozen_as_of)) return false
  if (typeof rec.frozen_question_sha256 !== 'string' || !SHA256_RE.test(rec.frozen_question_sha256)) return false
  if (sha256Hex(Buffer.from(rec.original_question, 'utf8')) !== rec.frozen_question_sha256) return false
  if (expectedOrigQ !== null && rec.original_question !== expectedOrigQ) return false
  if (expectedFrozenDate !== null && rec.frozen_as_of !== expectedFrozenDate) return false
  if (expectedFrozenSha !== null && rec.frozen_question_sha256 !== expectedFrozenSha) return false
  if (!isValidId(rec.handoff_id)) return false
  if (!Number.isInteger(rec.problem_version) || rec.problem_version < 1) return false
  if (!Number.isInteger(rec.handoff_base_version) || rec.handoff_base_version < 1) return false
  if (!Number.isInteger(rec.handoff_version_after) || rec.handoff_version_after < rec.handoff_base_version) return false
  if (rec.decision !== 'stop' && !isValidDate(rec.next_review)) return false
  if (rec.next_review !== null && rec.next_review !== undefined) {
    if (!isValidDate(rec.next_review) || rec.next_review < rec.frozen_as_of) return false
  }
  if (rec.evidence_verification?.verified !== true) return false
  if (!Array.isArray(rec.evidence_verification.refs) || rec.evidence_verification.refs.length === 0) return false
  if (hasBlockedPrivateOrEscapeRef(rec.evidence_verification.refs)) return false
  return true
}

function validateProblemAtVersion(problemChain, pid, intakeRec) {
  if (!problemChain || intakeRec.problem_version > problemChain.length) return false
  const pEnv = problemChain[intakeRec.problem_version - 1]
  const pRec = pEnv.record
  if (pRec.problem_id !== pid) return false
  if (pRec.question_frozen !== true) return false
  if (pRec.question !== intakeRec.original_question) return false
  if (!isValidDate(pRec.frozen_as_of) || pRec.frozen_as_of !== intakeRec.frozen_as_of) return false
  if (typeof pRec.frozen_question_sha256 !== 'string' || pRec.frozen_question_sha256 !== intakeRec.frozen_question_sha256) return false
  if (pRec.degraded === true && pRec.degradation_cleared !== true) return false
  // Allow C3 to carry additional verified evidence refs, while every intake ref must exist verbatim in C3 at problem_version.
  if (!evidenceSubsetOf(intakeRec.evidence_verification.refs, pRec.evidence)) return false
  if (hasBlockedPrivateOrEscapeRef(pRec.evidence)) return false

  // Later C3 versions in the contiguous chain must preserve the frozen question invariants.
  for (let i = intakeRec.problem_version; i < problemChain.length; i++) {
    const later = problemChain[i].record
    if (later.problem_id !== pid) return false
    if (later.question_frozen !== true) return false
    if (later.question !== intakeRec.original_question) return false
    if (later.frozen_as_of !== intakeRec.frozen_as_of) return false
    if (later.frozen_question_sha256 !== intakeRec.frozen_question_sha256) return false
  }
  return true
}

function validateHandoffEventsTimestamps(raw) {
  if (!Array.isArray(raw)) return true
  for (const ev of raw) {
    if (!isPlainObject(ev)) return false
    if (ev.at !== undefined && parseIsoTimestamp(ev.at) === null) return false
    if (ev.next_review !== undefined && ev.next_review !== null && !isValidDate(ev.next_review)) return false
  }
  return true
}

function resolveDirectionLink(rootReal, fid) {
  const m = FUTURE_ID_RE.exec(fid || '')
  if (!m) return null
  const num = m[1]
  try {
    const files = rootReal.entries('futureOS')
      .filter(ent => ent.isFile() && ent.name.startsWith(fid + '-') && ent.name.endsWith('.md'))
    if (files.length !== 1) return null
    const bytes = rootReal.bytes('futureOS/'+files[0].name)
    if (!bytes) return null
    const head = bytes.toString('utf8').slice(0, 600)
    const h1 = /^#\s+F-\d{2,}\s+(.+?)\s*$/m.exec(head)
    const title = h1 ? h1[1].trim() : files[0].name.slice(fid.length + 1, -3)
    return {code: fid, href: '/read/future-' + num, title}
  } catch {
    return null
  }
}

function buildSameSourceMap(dedup) {
  const map = new Map()
  const groups = Array.isArray(dedup?.groups) ? dedup.groups : []
  for (const g of groups) {
    if (!Array.isArray(g) || g.length <= 1) continue
    for (const rid of g) map.set(String(rid), g.length)
  }
  return map
}

function countLiveIndependentSources(evidence, dedup) {
  const verified = evidence.filter(e => e.verified)
  if (!verified.length) return 0
  const groupOf = new Map()
  const groups = Array.isArray(dedup?.groups) ? dedup.groups : []
  groups.forEach((g, idx) => {
    if (!Array.isArray(g)) return
    for (const rid of g) groupOf.set(String(rid), `g:${idx}`)
  })
  const liveGroups = new Set()
  for (const ev of verified) {
    liveGroups.add(groupOf.get(ev.refId) || `sha:${ev.actualSha || ev.path || ev.refId}`)
  }
  return liveGroups.size
}

function normalizeAlternatives(raw) {
  if (!Array.isArray(raw)) return []
  return raw.filter(isPlainObject).map(a => {
    const kind = Object.hasOwn(ALT_KIND_ZH, a.kind) ? a.kind : 'world'
    const status = Object.hasOwn(ALT_STATUS_ZH, a.status) ? a.status : 'open'
    return {
      statement: cleanText(a.statement || '', 400),
      kind,
      kindZh: ALT_KIND_ZH[kind],
      status,
      statusZh: ALT_STATUS_ZH[status],
      why: cleanText(a.why || '', 400),
    }
  }).filter(a => a.statement)
}

function normalizeFalsification(raw) {
  if (!isPlainObject(raw)) return {observations: [], nextCheck: ''}
  const observations = Array.isArray(raw.observations)
    ? raw.observations.filter(isNonEmptyText).map(s => cleanText(s, 400))
    : []
  const nextCheck = cleanText(raw.next_check || '', 400)
  return {observations, nextCheck}
}

function normalizeStopConditions(intakeRec, handoffRec) {
  const src = Array.isArray(intakeRec.stop_conditions) && intakeRec.stop_conditions.length
    ? intakeRec.stop_conditions
    : (Array.isArray(handoffRec.stop_conditions) ? handoffRec.stop_conditions : [])
  return [...new Set(src.filter(isNonEmptyText).map(s => cleanText(s, 400)))]
}

function normalizeHandoffEvents(raw) {
  if (!Array.isArray(raw)) return []
  return raw.filter(isPlainObject).map(ev => ({
    at: formatShanghaiTime(ev.at) || '',
    action: typeof ev.action === 'string' ? ev.action : '',
    actionZh: HANDOFF_ACTION_ZH[ev.action] || '流转记录',
    reason: cleanText(ev.reason || '', 300),
    nextReview: isValidDate(ev.next_review) ? ev.next_review : null,
    reframedQuestion: isNonEmptyText(ev.reframed_question) ? cleanText(ev.reframed_question, 300) : null,
  }))
}

export function verifiedProblem(rootReal, pid, requestedVersion) {
  if (!rootReal || !isValidId(pid)) return null
  if (requestedVersion !== undefined) {
    if (!Number.isInteger(requestedVersion) || requestedVersion < 1) return null
  }

  const intakeChain = readVersionedChain(
    rootReal, ['runs', 'discovery', 'future_intake', 'intakes'], 'problem_id', pid, INTAKE_SCHEMA_VERSION,
  )
  if (!intakeChain) return null

  const problemChain = readVersionedChain(
    rootReal, ['runs', 'discovery', 'problems'], 'problem_id', pid, LEDGER_SCHEMA_VERSION,
  )
  if (!problemChain) return null
  if (problemChain.some(p => p.record.problem_id !== pid)) return null

  const handoffChains = new Map()
  const loadHandoffChain = hid => {
    if (handoffChains.has(hid)) return handoffChains.get(hid)
    const chain = readVersionedChain(rootReal, ['runs', 'discovery', 'handoffs'], 'handoff_id', hid, LEDGER_SCHEMA_VERSION)
    if (!chain || chain.some(h => h.record.problem_id !== pid)) {
      handoffChains.set(hid, null)
      return null
    }
    handoffChains.set(hid, chain)
    return chain
  }

  // Validate EVERY version in the intake chain against C3 problem and C3 handoff to prevent historical splicing.
  let origQ = null, frozenDate = null, frozenSha = null, prevProblemVersion = 0
  const pairedHandoffs = []
  for (const vEnv of intakeChain) {
    if (!validateIntakeVersion(vEnv, pid, origQ, frozenDate, frozenSha)) return null
    const vRec = vEnv.record
    if (origQ === null) {
      origQ = vRec.original_question
      frozenDate = vRec.frozen_as_of
      frozenSha = vRec.frozen_question_sha256
    }
    if (vRec.problem_version < prevProblemVersion) return null
    prevProblemVersion = vRec.problem_version

    if (!validateProblemAtVersion(problemChain, pid, vRec)) return null

    const hChain = loadHandoffChain(vRec.handoff_id)
    if (!hChain || vRec.handoff_version_after > hChain.length) return null
    const hEnv = hChain[vRec.handoff_version_after - 1]
    const hRec = hEnv.record
    if (hRec.problem_id !== pid) return null
    if (hRec.problem_version !== vRec.problem_version) return null
    if (hRec.original_question !== vRec.original_question) return null
    if (hRec.frozen_as_of !== vRec.frozen_as_of) return null
    if (!validateHandoffEventsTimestamps(hRec.disposition_events)) return null
    if (hRec.next_review !== null && hRec.next_review !== undefined && !isValidDate(hRec.next_review)) return null

    const vIntakeRef = isNonEmptyText(vEnv.intake_ref) ? vEnv.intake_ref.trim() : `future-intake:${pid}@${vEnv.version}`
    if (vRec.side_effects?.synced_c3_handoff === true) {
      if (hRec.status !== vRec.status) return null
      if (hRec.target_ref !== vIntakeRef) return null
    }
    if (!evidenceSetsMatch(vRec.evidence_verification.refs, hRec.verified_evidence)) return null
    pairedHandoffs.push(hEnv)
  }

  const latestVersion = intakeChain.length
  const targetVersion = requestedVersion ?? latestVersion
  if (targetVersion < 1 || targetVersion > latestVersion) return null
  const env = intakeChain[targetVersion - 1]
  const rec = env.record
  const hEnv = pairedHandoffs[targetVersion - 1]
  const hRec = hEnv.record
  const intakeRef = isNonEmptyText(env.intake_ref) ? env.intake_ref.trim() : `future-intake:${pid}@${env.version}`

  // Live-verify every evidence reference against disk originals.
  const sameSourceMap = buildSameSourceMap(rec.evidence_verification.dedup)
  const evidence = []
  for (const rawRef of rec.evidence_verification.refs) {
    const checked = verifyEvidenceRef(rootReal, rawRef)
    if (checked.status === 'private_path_blocked' || checked.status === 'path_traversal_blocked') {
      return null
    }
    evidence.push({
      ...checked,
      sameSourceCount: sameSourceMap.get(checked.refId) || 1,
    })
  }

  // Only emit /read/future-XX links for explicit related_directions with non-empty link_basis.
  const dirDedup = isPlainObject(rec.direction_dedup) ? rec.direction_dedup : {}
  const linkBasis = isNonEmptyText(dirDedup.link_basis) ? cleanText(dirDedup.link_basis, 400) : ''
  const rawRelDirs = Array.isArray(dirDedup.related_directions) ? dirDedup.related_directions : []
  const linkedDirections = []
  if (linkBasis && rawRelDirs.length > 0) {
    const seenDir = new Set()
    for (const fid of rawRelDirs) {
      if (typeof fid !== 'string' || seenDir.has(fid)) continue
      seenDir.add(fid)
      const resolvedDir = resolveDirectionLink(rootReal, fid)
      if (resolvedDir) linkedDirections.push(resolvedDir)
    }
  }
  const linkedCodes = new Set(linkedDirections.map(d => d.code))
  const retiredWarnings = Array.isArray(dirDedup.retired_path_warnings)
    ? dirDedup.retired_path_warnings
        .filter(w => isPlainObject(w) && linkedCodes.has(w.direction) && isNonEmptyText(w.warning))
        .map(w => ({direction: w.direction, warning: cleanText(w.warning, 240)}))
    : []

  const verifiedCount = evidence.filter(e => e.verified).length
  const driftedCount = evidence.length - verifiedCount
  const recordedIndependentSources = Number.isInteger(rec.evidence_verification.dedup?.independent_sources)
    ? rec.evidence_verification.dedup.independent_sources
    : evidence.length
  const liveIndependentSources = countLiveIndependentSources(evidence, rec.evidence_verification.dedup)

  const history = intakeChain.map(v => ({
    version: v.version,
    savedAt: formatShanghaiTime(v.saved_at) || '',
    decision: v.record.decision,
    decisionZh: DECISION_ZH[v.record.decision] || v.record.decision,
    status: v.record.status,
    statusZh: STATUS_ZH[v.record.status] || v.record.status,
    reason: cleanText(v.record.reason || '', 300),
    currentQuestion: cleanText(v.record.current_question || '', 300),
    nextReview: isValidDate(v.record.next_review) ? v.record.next_review : null,
    waitingCondition: isNonEmptyText(v.record.waiting_condition) ? cleanText(v.record.waiting_condition, 240) : null,
    handoffVersion: v.record.handoff_version_after,
  }))

  const alternatives = normalizeAlternatives(hRec.alternative_explanations)
  const falsification = normalizeFalsification(hRec.falsification)
  const stopConditions = normalizeStopConditions(rec, hRec)
  const handoffEvents = normalizeHandoffEvents(hRec.disposition_events)
  const nextStepKey = Object.hasOwn(NEXT_STEP_ZH, rec.next_step) ? rec.next_step : 'research'
  const isReframed = rec.current_question.trim() !== rec.original_question.trim()
  const activeTask = isReframed
    ? cleanText(rec.current_question, 500)
    : (falsification.nextCheck || '')
  const savedAtMs = parseIsoTimestamp(env.saved_at) ?? 0
  const savedAtDisplay = formatShanghaiTime(env.saved_at) || ''

  return {
    problemId: pid,
    version: env.version,
    latestVersion,
    savedAt: env.saved_at,
    savedAtMs,
    savedAtDisplay,
    intakeRef: cleanText(intakeRef, 200),
    problemVersion: rec.problem_version,
    problemLatestVersion: problemChain.length,
    handoffId: rec.handoff_id,
    handoffVersion: rec.handoff_version_after,
    frozenAsOf: rec.frozen_as_of,
    frozenQuestionSha256: rec.frozen_question_sha256,
    originalQuestion: cleanText(rec.original_question, 500),
    currentQuestion: cleanText(rec.current_question, 500),
    isReframed,
    activeTask,
    originMode: rec.origin_mode,
    originModeZh: ORIGIN_ZH[rec.origin_mode],
    gapKind: rec.gap_kind,
    gapKindZh: GAP_ZH[rec.gap_kind],
    decision: rec.decision,
    decisionZh: DECISION_ZH[rec.decision],
    status: rec.status,
    statusZh: STATUS_ZH[rec.status] || rec.status,
    reason: cleanText(rec.reason, 500),
    nextStep: nextStepKey,
    nextStepZh: NEXT_STEP_ZH[nextStepKey],
    owner: OWNER_ZH[rec.gap_kind] || '待分派',
    nextReview: isValidDate(rec.next_review) ? rec.next_review : null,
    waitingCondition: isNonEmptyText(rec.waiting_condition) ? cleanText(rec.waiting_condition, 300) : null,
    stopConditions,
    alternatives,
    falsification,
    evidence,
    verifiedEvidenceCount: verifiedCount,
    driftedEvidenceCount: driftedCount,
    totalEvidenceCount: evidence.length,
    hasEvidenceDrift: driftedCount > 0,
    recordedIndependentSources,
    liveIndependentSources,
    directions: {
      linked: linkedDirections,
      linkBasis: linkedDirections.length > 0 ? linkBasis : '',
      retiredWarnings,
    },
    history,
    handoffEvents,
    raw: {
      intakeRef: cleanText(intakeRef, 200),
      problemId: pid,
      intakeVersion: env.version,
      problemVersion: rec.problem_version,
      problemLatestVersion: problemChain.length,
      handoffId: rec.handoff_id,
      handoffVersion: rec.handoff_version_after,
      frozenAsOf: rec.frozen_as_of,
      frozenQuestionSha256: rec.frozen_question_sha256,
      dispatchAssignee: cleanText(rec.dispatch?.assignee || '', 120),
      handoffRecipient: cleanText(hRec.recipient || '', 120),
      evidenceRefs: evidence.map(e => ({
        ref_id: e.refId,
        path: e.path,
        line_start: e.lineStart,
        line_end: e.lineEnd,
        recorded_sha256: e.expectedSha,
        live_sha256: e.actualSha,
        status: e.status,
      })),
    },
  }
}

