import { originalHref } from './research-board.mjs'
import { verifyEvidenceRef } from './research-evidence.mjs'
import { projectJudgment, projectQuestion } from '../entry-trace.mjs'
import { iso, today, sha, safeName } from '../library.mjs'

const EDITION_DIR = 'learningOS/personal/weread/研究选读'
const ALLOWED_SOURCE_ROOTS = ['raw/bodies/', 'raw/legacy/', 'wiki/sources/', 'researchOS/sources/']
const SOURCE_EXTS = ['', '.md', '.txt', '.json']
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,119}$/
const QID_RE = /^q-\d{8}-\d{1,6}$/
const HEX_SHA_RE = /^[a-f0-9]{12,64}$/i
const STORY_ID_RE = /^[^\s\\/\x00-\x1f]{1,160}$/

const PRIVATE_FLAG_KEYS = ['private', 'personal', 'is_private', 'is_personal']
const PRIVATE_LABEL_KEYS = ['privacy', 'visibility', 'scope', 'classification', 'access']
const PRIVATE_LABEL_VALUES = new Set(['personal', 'private', 'secret', 'restricted', 'local', 'local_only'])
const PRIVATE_PATH_MARKERS = [
  'learningos/personal/',
  'context/',
  '/personal/',
  '/private/',
  'personal/watch.json',
  'weread',
  '见机',
]
const PRIVATE_TEXT_PATTERNS = [
  /(?:^|[\s`"'(\[（])learningos\/(?:personal|knowledge|views)\//i,
  /(?:^|[\s`"'(\[（])context\/(?:关注|目标|不关注|日报偏好|strategy|trends)(?:\.md)?/i,
  /(?:^|[\s`"'(\[（])memory\/lessons\//i,
  /阅读站\.sqlite/i,
  /\bwatch:\S+/i,
  /\b(?:ANTHROPIC_AUTH_TOKEN|OPENAI_API_KEY|GEMINI_API_KEY|AWS_SECRET_ACCESS_KEY)\b/i,
  /(?:^|[\s`"'(\[（])(?:\.\/)?\.env(?:\.[A-Za-z0-9_-]+)?(?=\s*[:=]|\/|中的|里|文件|$)/i,
  /(?:^|\/)(?:personal|private|weread|见机)(?:\/|$)/i,
  /<!--\s*personal:/i,
]

const existsVersion = v => Number.isSafeInteger(v) && v > 0 && v < 100_000_000
const list = x => (Array.isArray(x) ? x : [])
const words = (x, max = 1200) => (typeof x === 'string' ? x.trim().slice(0, max) : '')
const localDay = stamp => {
  const ms = typeof stamp === 'string' && stamp.length <= 64 && iso(stamp.slice(0, 10)) ? Date.parse(stamp) : NaN
  return Number.isFinite(ms) ? new Date(ms + 8 * 3600_000).toISOString().slice(0, 10) : ''
}

function isPrivatePathLike(raw) {
  if (typeof raw !== 'string') return true
  const p = raw.replace(/\\/g, '/').trim().toLowerCase()
  if (!p) return false
  return (
    p.startsWith('personal/') ||
    p.startsWith('private/') ||
    /(?:^|\/)\.\.(?:\/|$)/.test(p) ||
    PRIVATE_PATH_MARKERS.some(m => p.includes(m))
  )
}

function containsPrivateLeak(value, depth = 0) {
  if (depth > 5 || value == null) return false
  if (typeof value === 'string') return PRIVATE_TEXT_PATTERNS.some(re => re.test(value))
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 60)) {
      if (containsPrivateLeak(item, depth + 1)) return true
    }
    return false
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'sources' || k === 'paths' || k === 'library_refs') continue
      if (containsPrivateLeak(v, depth + 1)) return true
    }
  }
  return false
}

function isPrivateRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  for (const scope of [raw, raw.metadata, raw.meta]) {
    if (!scope || typeof scope !== 'object' || Array.isArray(scope)) continue
    for (const k of PRIVATE_FLAG_KEYS) {
      const v = scope[k]
      if (v === true || v === 1) return true
      if (typeof v === 'string' && ['1', 'true', 'yes', 'personal', 'private'].includes(v.trim().toLowerCase())) {
        return true
      }
    }
    for (const k of PRIVATE_LABEL_KEYS) {
      const v = typeof scope[k] === 'string' ? scope[k].trim().toLowerCase() : ''
      if (v && (PRIVATE_LABEL_VALUES.has(v) || v.startsWith('personal') || v.startsWith('private'))) return true
    }
    if (typeof scope.actor === 'string' && scope.actor.trim().toLowerCase() === 'user') return true
    if (typeof scope.origin_kind === 'string' && scope.origin_kind.trim().toLowerCase() === 'user_private') return true
    const orig = scope.origin
    const op = typeof orig === 'string' ? orig : orig && typeof orig === 'object' && typeof orig.path === 'string' ? orig.path : ''
    if (op && (op.includes('#') || isPrivatePathLike(op))) return true
  }
  return containsPrivateLeak(raw)
}

// Strict validation for paths under raw/bodies/, wiki/sources/, or researchOS/sources/.
// Rejects absolute paths, traversal segments, backslashes, control chars, dotfiles, and private paths.
function validateSourcePath(raw) {
  if (typeof raw !== 'string') return { ok: false, kind: 'empty', path: '' }
  const s = raw.trim()
  if (!s) return { ok: false, kind: 'empty', path: '' }
  if (s.length > 512 || s.startsWith('/') || s.includes('\\') || /[\x00-\x1f:]/.test(s)) {
    return { ok: false, kind: 'rejected', reason: '来源路径包含非法字符或绝对路径，已拒绝读取' }
  }
  const parts = s.split('/')
  if (parts.some(p => !p || p === '.' || p === '..' || !safeName(p))) {
    return { ok: false, kind: 'rejected', reason: '来源路径包含路径穿越或隐藏目录段，已拒绝读取' }
  }
  const normalized = parts.join('/')
  if (isPrivatePathLike(normalized)) {
    return { ok: false, kind: 'restricted', reason: '来源指向受限或个人目录，已隐藏' }
  }
  if (ALLOWED_SOURCE_ROOTS.some(root => normalized.startsWith(root))) {
    return { ok: true, kind: 'direct', path: normalized }
  }
  // Allow bare safe filename (no slashes) to be probed strictly inside the allowed roots.
  if (parts.length === 1 && safeName(parts[0])) {
    return { ok: true, kind: 'bare', path: parts[0] }
  }
  // Allow "sources/<file>" shorthand to be probed strictly inside wiki/sources/ and researchOS/sources/.
  if (parts[0] === 'sources' && parts.length >= 2) {
    return { ok: true, kind: 'sources_rel', path: parts.slice(1).join('/') }
  }
  return {
    ok: false,
    kind: 'rejected',
    reason: '来源路径不在 raw/bodies、raw/legacy、wiki/sources 或 researchOS/sources 核验范围内，已拒绝读取',
  }
}

function normalizeHash(raw) {
  if (typeof raw !== 'string') return ''
  const s = raw.trim().replace(/^sha256:/i, '').toLowerCase()
  return HEX_SHA_RE.test(s) ? s : ''
}

function digestMatches(actualSha, expectedHash) {
  if (!actualSha || !expectedHash) return false
  if (expectedHash.length === 64) return actualSha === expectedHash
  return actualSha.startsWith(expectedHash)
}

function sanitizeTests(rawTests) {
  const out = []
  for (const item of list(rawTests).slice(0, 6)) {
    if (Array.isArray(item) && item.length >= 2) {
      const label = words(item[0], 160)
      const desc = words(item[1], 800)
      if (label && desc && !containsPrivateLeak(label) && !containsPrivateLeak(desc)) {
        out.push([label, desc])
      }
    } else if (item && typeof item === 'object' && !isPrivateRecord(item)) {
      const label = words(item.label || item.name || item.hypothesis, 160)
      const desc = words(item.description || item.expect || item.text, 800)
      if (label && desc && !containsPrivateLeak(label) && !containsPrivateLeak(desc)) {
        out.push([label, desc])
      }
    }
  }
  return out
}

function sanitizeFigure(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || isPrivateRecord(raw)) return null
  const kind = words(raw.kind, 24)
  if (!['bars', 'split', 'handoff'].includes(kind)) return null
  const label = words(raw.label, 200)
  const note = words(raw.note, 400)
  const mark = words(raw.mark, 120)
  const rawItems = list(raw.items).slice(0, 12)
  if (!label || !rawItems.length) return null

  if (kind === 'bars') {
    const items = rawItems
      .filter(x => Array.isArray(x) && typeof x[0] === 'string' && Number.isFinite(Number(x[1])))
      .map(x => [words(x[0], 120), Number(x[1])])
      .filter(([k]) => k && !containsPrivateLeak(k))
    return items.length ? { kind, label, mark, note, items } : null
  }
  if (kind === 'split') {
    const items = rawItems
      .filter(x => Array.isArray(x) && x.length >= 2)
      .map(x => [words(String(x[0] ?? ''), 120), words(String(x[1] ?? ''), 80), words(String(x[2] ?? ''), 200)])
      .filter(row => row[0] && row[1] && !containsPrivateLeak(row))
    return items.length ? { kind, label, mark, note, items } : null
  }
  const items = rawItems
    .filter(x => Array.isArray(x) && x.length >= 2)
    .map(x => x.slice(0, 8).map(v => words(String(v ?? ''), 120)).filter(Boolean))
    .filter(row => row.length >= 2 && !containsPrivateLeak(row))
  return items.length ? { kind, label, mark, note, items } : null
}

function sanitizeMaterials(raw) {
  const out = []
  for (const item of list(raw).slice(0, 20)) {
    if (!item || typeof item !== 'object' || isPrivateRecord(item)) continue
    const title = words(item.title || item.name || item.label, 200)
    const kind = words(item.kind || item.type, 40)
    const id = words(item.id || item.ref, 120)
    if (!title || containsPrivateLeak(title)) continue
    out.push({ id, title, kind })
  }
  return out
}

function extractExcerpt(text, quote, lineStart, lineEnd) {
  const lines = text.split(/\r?\n/)
  const totalLines = lines.length
  const safeStart = Number.isSafeInteger(lineStart) && lineStart >= 1 && lineStart <= totalLines ? lineStart : 0
  const safeEnd =
    Number.isSafeInteger(lineEnd) && lineEnd >= safeStart && lineEnd <= totalLines
      ? Math.min(lineEnd, safeStart + 8)
      : safeStart

  let quoteMatched = null
  let matchedLine = safeStart || 0
  let excerpt = ''

  if (quote) {
    const compactText = text.replace(/\s+/g, ' ')
    const compactQuote = quote.replace(/\s+/g, ' ').trim()
    const probe = compactQuote.slice(0, 80)
    if (probe.length >= 6) {
      const idx = compactText.indexOf(probe)
      quoteMatched = idx >= 0
      if (quoteMatched) {
        const start = Math.max(0, idx - 40)
        excerpt = compactText.slice(start, start + 300).trim()
        if (!matchedLine) {
          const prefix = text.slice(0, Math.min(text.length, idx + 120))
          const lineIdx = lines.findIndex(l => l.includes(probe.slice(0, 24)))
          if (lineIdx >= 0) matchedLine = lineIdx + 1
          else matchedLine = Math.max(1, prefix.split(/\r?\n/).length)
        }
      }
    }
  }

  if (!excerpt && safeStart > 0) {
    const slice = lines.slice(safeStart - 1, Math.min(totalLines, Math.max(safeEnd, safeStart + 2)))
    excerpt = slice.join('\n').trim().slice(0, 320)
  }
  if (!excerpt) {
    excerpt = lines
      .map(l => l.trim())
      .filter(Boolean)
      .slice(0, 4)
      .join(' ')
      .slice(0, 260)
  }

  if (containsPrivateLeak(excerpt)) {
    return { quoteMatched, matchedLine, totalLines, excerpt: '', excerptHidden: true }
  }
  return { quoteMatched, matchedLine, totalLines, excerpt, excerptHidden: false }
}

export function todayQueries(library, readBoard, readJudgments) {
  let remainingBytes = 32 * 1024 * 1024
  const bytesCache = new Map()
  const dirCache = new Map()
  const jsonCache = new Map()

  function readBytesCached(relPath, limit = 4 * 1024 * 1024) {
    if (bytesCache.has(relPath)) return bytesCache.get(relPath)
    const buf = library.bytes(relPath, Math.min(limit, remainingBytes))
    if (buf) remainingBytes -= buf.length
    bytesCache.set(relPath, buf || null)
    return buf || null
  }

  function readJsonCached(relPath, limit = 4 * 1024 * 1024) {
    if (jsonCache.has(relPath)) return jsonCache.get(relPath)
    const obj = library.json(relPath, limit)
    jsonCache.set(relPath, obj || null)
    return obj || null
  }

  function listEntriesCached(relDir) {
    if (dirCache.has(relDir)) return dirCache.get(relDir)
    const items = library.entries(relDir).slice(0, 500)
    dirCache.set(relDir, items)
    return items
  }

  function resolveSourceBytes(pathCheck, expectedHash) {
    // 1. Direct path inside allowed root
    if (pathCheck.ok && pathCheck.kind === 'direct') {
      if (pathCheck.path.startsWith('raw/legacy/') && expectedHash.length !== 64) return null
      const buf = readBytesCached(pathCheck.path)
      return buf ? { path: pathCheck.path, bytes: buf } : null
    }
    // 2. Bare filename probed inside allowed roots
    if (pathCheck.ok && pathCheck.kind === 'bare') {
      for (const root of ALLOWED_SOURCE_ROOTS) {
        if (root === 'raw/legacy/') continue
        const candidate = root + pathCheck.path
        const buf = readBytesCached(candidate)
        if (buf) return { path: candidate, bytes: buf }
      }
    }
    // 3. sources/<rel> probed inside wiki/sources/ and researchOS/sources/
    if (pathCheck.ok && pathCheck.kind === 'sources_rel') {
      for (const root of ['wiki/sources/', 'researchOS/sources/']) {
        const candidate = root + pathCheck.path
        const buf = readBytesCached(candidate)
        if (buf) return { path: candidate, bytes: buf }
      }
    }
    // 4. Hash-based lookup strictly inside allowed roots
    if (expectedHash) {
      const prefix2 = expectedHash.slice(0, 2)
      const directCandidates = []
      for (const ext of SOURCE_EXTS) {
        directCandidates.push('raw/bodies/' + expectedHash + ext)
        directCandidates.push('raw/bodies/' + prefix2 + '/' + expectedHash + ext)
        directCandidates.push('wiki/sources/' + expectedHash + ext)
        directCandidates.push('researchOS/sources/' + expectedHash + ext)
      }
      for (const candidate of directCandidates) {
        const buf = readBytesCached(candidate)
        if (buf) return { path: candidate, bytes: buf }
      }
      // Bounded directory prefix match when hash is a shortened digest or suffixed filename
      const scanDirs = ['raw/bodies', 'raw/bodies/' + prefix2, 'wiki/sources', 'researchOS/sources']
      for (const dir of scanDirs) {
        const entries = listEntriesCached(dir)
        for (const entry of entries) {
          if (!entry.isFile()) continue
          const lower = entry.name.toLowerCase()
          if (lower.startsWith(expectedHash)) {
            const candidate = dir + '/' + entry.name
            if (isPrivatePathLike(candidate)) continue
            const buf = readBytesCached(candidate)
            if (buf) return { path: candidate, bytes: buf }
          }
        }
      }
    }
    return null
  }

  function verifySourceItem(rawSource, index) {
    const src =
      typeof rawSource === 'string'
        ? { path: rawSource }
        : rawSource && typeof rawSource === 'object' && !Array.isArray(rawSource)
          ? rawSource
          : null

    if (!src) {
      return {
        index,
        title: `来源 #${index + 1}`,
        status: 'unverifiable',
        reason: '来源条目结构无效，无法核验',
        expectedHash: '',
        actualHash: '',
        verifiedPath: '',
        root: '',
        quote: '',
        lineStart: 0,
        lineEnd: 0,
        quoteMatched: null,
        excerpt: '',
        url: '',
      }
    }

    if (isPrivateRecord(src)) {
      return {
        index,
        title: `来源 #${index + 1}（已隐藏）`,
        status: 'restricted',
        reason: '命中个人或私密保护规则，已隐藏来源详情',
        expectedHash: '',
        actualHash: '',
        verifiedPath: '',
        root: '',
        quote: '',
        lineStart: 0,
        lineEnd: 0,
        quoteMatched: null,
        excerpt: '',
        url: '',
      }
    }

    const rawPath = words(src.path || src.file || src.source_path || src.rel_path || src.body_path || src.ref, 512)
    const expectedHash = normalizeHash(src.sha256 || src.hash || src.sha || src.digest || src.content_sha || '')
    const title = words(src.title || src.name || src.source_title || src.label, 200) || `来源 #${index + 1}`
    const passage = src.quote || src.excerpt || src.text || src.snippet
    const quote = typeof passage === 'string' ? passage.slice(0,1601) : ''
    const lineStart = Number.isSafeInteger(Number(src.lineStart ?? src.line_start ?? src.line))
      ? Number(src.lineStart ?? src.line_start ?? src.line)
      : 0
    const lineEnd = Number.isSafeInteger(Number(src.lineEnd ?? src.line_end))
      ? Number(src.lineEnd ?? src.line_end)
      : lineStart
    // The verified header below is the only external link target. Never
    // activate a URL or repeat an unverified quotation from the manifest.
    const url = ''
    const pathCheck = validateSourcePath(rawPath)

    if (pathCheck.kind === 'restricted') {
      return {
        index,
        title: `来源 #${index + 1}（已隐藏）`,
        status: 'restricted',
        reason: pathCheck.reason,
        expectedHash: '',
        actualHash: '',
        verifiedPath: '',
        root: '',
        quote: '',
        lineStart: 0,
        lineEnd: 0,
        quoteMatched: null,
        excerpt: '',
        url: '',
      }
    }

    if (pathCheck.kind === 'rejected') {
      return {
        index,
        title,
        status: 'rejected',
        reason: pathCheck.reason,
        expectedHash,
        actualHash: '',
        verifiedPath: '',
        root: '',
        quote: '',
        lineStart,
        lineEnd,
        quoteMatched: null,
        excerpt: '',
        url,
      }
    }

    if (!pathCheck.ok && !expectedHash) {
      return {
        index,
        title,
        status: 'unverifiable',
        reason: '未提供可定位的来源路径或摘要，仅提示无法核验',
        expectedHash: '',
        actualHash: '',
        verifiedPath: '',
        root: '',
        quote: '',
        lineStart,
        lineEnd,
        quoteMatched: null,
        excerpt: '',
        url,
      }
    }

    const found = resolveSourceBytes(pathCheck, expectedHash)
    if (!found) {
      return {
        index,
        title,
        status: 'missing',
        reason: '未在 raw/bodies、raw/legacy、wiki/sources 或 researchOS/sources 下找到对应原件，仅提示未核验',
        expectedHash,
        actualHash: '',
        verifiedPath: pathCheck.kind === 'direct' ? pathCheck.path : '',
        root: pathCheck.kind === 'direct' ? ALLOWED_SOURCE_ROOTS.find(r => pathCheck.path.startsWith(r)) || '' : '',
        quote: '',
        lineStart,
        lineEnd,
        quoteMatched: null,
        excerpt: '',
        url,
      }
    }

    const actualHash = sha(found.bytes)
    const root = ALLOWED_SOURCE_ROOTS.find(r => found.path.startsWith(r)) || ''
    const isBinary = found.bytes.subarray(0, 1024).includes(0)
    const rawText = isBinary ? '' : found.bytes.toString('utf8')

    if (rawText && containsPrivateLeak(rawText.slice(0, 16000))) {
      return {
        index,
        title: `${title}（已隐藏）`,
        status: 'restricted',
        reason: '原件内容命中私密或个人资料保护规则，已隐藏详情',
        expectedHash: '',
        actualHash: '',
        verifiedPath: '',
        root,
        quote: '',
        lineStart: 0,
        lineEnd: 0,
        quoteMatched: null,
        excerpt: '',
        url: '',
      }
    }

    const excerptInfo = rawText
      ? extractExcerpt(rawText, quote, lineStart, lineEnd)
      : { quoteMatched: null, matchedLine: lineStart, totalLines: 0, excerpt: '', excerptHidden: false }

    if (!expectedHash) {
      return {
        index,
        title,
        status: 'unverifiable',
        reason: '已定位原件并计算实测摘要，但选读未提供预期摘要，无法完成一致性比对',
        expectedHash: '',
        actualHash,
        verifiedPath: found.path,
        root,
        quote: '',
        lineStart: excerptInfo.matchedLine || lineStart,
        lineEnd,
        quoteMatched: null,
        excerpt: '',
        url,
      }
    }

    if (!digestMatches(actualHash, expectedHash)) {
      return {
        index,
        title,
        status: 'mismatch',
        reason: '原件实测 SHA-256 摘要与选读登记摘要不一致，原件可能已变更',
        expectedHash,
        actualHash,
        verifiedPath: found.path,
        root,
        quote: '',
        lineStart: excerptInfo.matchedLine || lineStart,
        lineEnd,
        quoteMatched: null,
        excerpt: '',
        url,
      }
    }

    // A valid file digest alone does not authenticate an excerpt or its line.
    const proof = quote && verifyEvidenceRef(library, { ...src, path:found.path, sha256:actualHash, quote,
      ...(lineStart ? {line:lineStart} : {}) }, new Map())
    const quoteMatched = quote ? !!proof : null
    const line = proof?.line || (quote ? 0 : lineStart)
    return {
      index, title, status: quoteMatched === false ? 'mismatch' : 'verified',
      reason:quoteMatched === false ? '文件摘要一致，但摘录未能在指定正文位置核对。' : '原件摘要已在授权目录完成核验。',
      expectedHash, actualHash, verifiedPath:found.path, root,
      quote:proof?.quote || '', lineStart:line, lineEnd:proof ? line + quote.split('\n').length - 1 : lineEnd,
      quoteMatched, excerpt:proof?.quote || '', url:proof?.url || url,
      href:proof ? originalHref(library,found.path,actualHash,line) : '',
    }
  }

  function verifyJudgmentRef(story) {
    const jObj = story.judgment && typeof story.judgment === 'object' ? story.judgment : null
    const id = words(typeof story.judgment === 'string' ? story.judgment : jObj?.id, 120)
    const rawVersion = story.version ?? jObj?.version
    const version = Number.isSafeInteger(Number(rawVersion)) ? Number(rawVersion) : null
    const versionSha = normalizeHash(story.versionSha || story.version_sha || jObj?.versionSha || jObj?.version_sha || '')

    if (!id && version == null && !versionSha) {
      return {
        status: 'unlinked',
        id: '',
        version: null,
        expectedSha: '',
        actualSha: '',
        reason: '该篇未附判断版本引用',
        headline: '',
        lifecycle: '',
        outcome: '',
        savedDay: '',
      }
    }

    if (!id || !SLUG_RE.test(id) || !existsVersion(version)) {
      return {
        status: 'invalid',
        id: SLUG_RE.test(id) ? id : '',
        version: existsVersion(version) ? version : null,
        expectedSha: versionSha,
        actualSha: '',
        reason: '判断标识或版本号格式无效，无法核验',
        headline: '',
        lifecycle: '',
        outcome: '',
        savedDay: '',
      }
    }

    const relFile = 'cortexOS/judgments/' + id + '/versions/' + String(version).padStart(8, '0') + '.json'
    const rawBytes = readBytesCached(relFile, 2 * 1024 * 1024)
    if (!rawBytes) {
      return {
        status: 'missing',
        id,
        version,
        expectedSha: versionSha,
        actualSha: '',
        reason: '未收录对应的判断版本记录，仅提示无法核验',
        headline: '',
        lifecycle: '',
        outcome: '',
        savedDay: '',
      }
    }

    const actualSha = sha(rawBytes)
    let parsed = null
    try {
      parsed = JSON.parse(rawBytes.toString('utf8'))
    } catch {
      parsed = null
    }

    if (!parsed || parsed.id !== id || parsed.version !== version) {
      return {
        status: 'invalid',
        id,
        version,
        expectedSha: versionSha,
        actualSha,
        reason: '判断版本文件内容与引用编号不一致',
        headline: '',
        lifecycle: '',
        outcome: '',
        savedDay: '',
      }
    }

    if (isPrivateRecord(parsed) || isPrivateRecord(parsed.record)) {
      return {
        status: 'restricted',
        id,
        version,
        expectedSha: '',
        actualSha: '',
        reason: '关联判断属于私密或个人记录，已隐藏详情',
        headline: '',
        lifecycle: '',
        outcome: '',
        savedDay: '',
      }
    }

    const rec = parsed.record || {}
    const summary = {
      headline: words(rec.headline || rec.statement, 240),
      lifecycle: words(rec.lifecycle, 40),
      outcome: words(rec.revision?.outcome, 80),
      savedDay: localDay(parsed.saved_at),
    }

    if (!projectJudgment(parsed,id,version)) {
      return { status:'invalid',id,version,expectedSha:versionSha,actualSha,
        reason:'引用的判断正文不完整或不可公开核对。', headline:'',lifecycle:'',outcome:'',savedDay:'' }
    }
    if (!versionSha) {
      return {
        status: 'unverifiable',
        id,
        version,
        expectedSha: '',
        actualSha,
        reason: '已找到判断版本文件，但选读未附 versionSha，无法比对版本摘要',
        ...summary,
      }
    }

    if (actualSha !== versionSha) {
      return {
        status: 'mismatch',
        id,
        version,
        expectedSha: versionSha,
        actualSha,
        reason: '依据判断版本摘要（versionSha）与现存记录不一致，需重新核实',
        ...summary,
      }
    }

    return {
      status: 'verified',
      id,
      version,
      expectedSha: versionSha,
      actualSha,
      reason: '依据判断版本与 versionSha 核验一致',
      ...summary,
    }
  }

  function days() {
    const entries = library.entries(EDITION_DIR)
    const now = today()
    const out = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      const d = entry.name.slice(0, -5)
      if (iso(d) && d <= now) out.push(d)
    }
    return {
      ok: true,
      days: [...new Set(out)].sort().reverse(),
      available: entries.length > 0,
      missingNotice: entries.length === 0 ? '未收录研究选读目录或尚无选读存档' : '',
    }
  }

  function edition(day) {
    if (!iso(day)) {
      return {
        ok: false,
        status: 'invalid_day',
        day: '',
        stories: [],
        hiddenCount: 0,
        hasMismatch: false,
        hasUnverified: false,
        notice: '日期参数无效，必须为合法的 YYYY-MM-DD。',
      }
    }
    if (day > today()) {
      return {
        ok: false,
        status: 'future_day',
        day,
        stories: [],
        hiddenCount: 0,
        hasMismatch: false,
        hasUnverified: false,
        notice: '所选日期晚于当前日期，暂无选读资料。',
      }
    }

    const raw = readJsonCached(`${EDITION_DIR}/${day}.json`, 4 * 1024 * 1024)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {
        ok: true,
        status: 'missing',
        day,
        stories: [],
        hiddenCount: 0,
        hasMismatch: false,
        hasUnverified: false,
        notice: `当日（${day}）未收录研究选读，以下继续展示已核报告、主线与底稿。`,
      }
    }

    const {stories:_stories, ...editionMeta} = raw
    if (isPrivateRecord(editionMeta)) {
      return { ok:true, status:'restricted',day,stories:[],hiddenCount:list(raw.stories).length,
        hasMismatch:false,hasUnverified:true,notice:'这份选读包含私密记录，已暂停展示。' }
    }
    if (raw.day !== day) {
      return {
        ok: true,
        status: 'date_mismatch',
        day,
        stories: [],
        hiddenCount: 0,
        hasMismatch: true,
        hasUnverified: true,
        notice: `选读文件日期字段（${words(String(raw.day), 32)}）与请求日期（${day}）不符，暂停展示。`,
      }
    }

    const rawStories = list(raw.stories).slice(0, 24)
    const stories = []
    let hiddenCount = 0
    let hasMismatch = false
    let hasUnverified = false
    const seenIds = new Set()

    for (let i = 0; i < rawStories.length; i++) {
      const item = rawStories[i]
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      if (isPrivateRecord(item)) {
        hiddenCount++
        continue
      }

      const rawId = words(item.id, 160) || `story-${i + 1}`
      const id = STORY_ID_RE.test(rawId) ? rawId : `story-${i + 1}`
      if (seenIds.has(id) || rawStories.filter(s => words(s?.id, 160) === id).length > 1) continue
      seenIds.add(id)

      const title = words(item.title, 260)
      if (!title) continue

      const verifiedSources = list(item.sources)
        .slice(0, 30)
        .map((s, idx) => verifySourceItem(s, idx))
      const judgmentCheck = verifyJudgmentRef(item)

      const sourceStats = {
        total: verifiedSources.length,
        verified: verifiedSources.filter(s => s.status === 'verified').length,
        mismatch: verifiedSources.filter(s => s.status === 'mismatch' || s.status === 'rejected').length,
        missing: verifiedSources.filter(s => s.status === 'missing').length,
        unverifiable: verifiedSources.filter(s => s.status === 'unverifiable').length,
        restricted: verifiedSources.filter(s => s.status === 'restricted').length,
        uniqueMaterials: new Set(
          verifiedSources
            .map(s => s.verifiedPath || s.actualHash || s.expectedHash || `idx:${s.index}`)
            .filter(Boolean),
        ).size,
      }

      const storyHasMismatch =
        sourceStats.mismatch > 0 || judgmentCheck.status === 'mismatch' || judgmentCheck.status === 'invalid'
      const storyHasUnverified =
        sourceStats.total === 0 ||
        sourceStats.missing > 0 ||
        sourceStats.unverifiable > 0 ||
        judgmentCheck.status === 'missing' ||
        judgmentCheck.status === 'unverifiable' || judgmentCheck.status === 'restricted'

      if (storyHasMismatch) hasMismatch = true
      if (storyHasUnverified) hasUnverified = true

      let verificationState = 'verified'
      if (storyHasMismatch) verificationState = 'mismatch'
      else if (sourceStats.total === 0) verificationState = 'unverified'
      else if (sourceStats.verified === 0) verificationState = 'unverified'
      else if (sourceStats.verified < sourceStats.total || storyHasUnverified) verificationState = 'partial'

      const qid = typeof item.question === 'string' && QID_RE.test(item.question) ? item.question : ''
      const linked = qid && projectQuestion(readJsonCached('cortexOS/pending/' + qid + '.json'),qid)
      const blocked = !SLUG_RE.test(item.id || '') || !sourceStats.total ||
        sourceStats.total !== item.sources.length || verifiedSources.some(ref =>
          ref.status !== 'verified' || ref.quoteMatched !== true || ref.expectedHash.length !== 64) ||
        !['unlinked','verified'].includes(judgmentCheck.status) || (item.question != null && !linked)
      if (blocked) {
        hasUnverified = true
        // Keep the evidence audit available, not the unverified editorial body.
        stories.push({id,title,short:'',blocked:true,sources:verifiedSources,sourceStats,
          verificationState:storyHasMismatch ? 'mismatch' : 'unverified',judgment:judgmentCheck})
        continue
      }
      stories.push({
        id, blocked:false, fingerprint:sha(JSON.stringify(item)), question:linked ? {id:linked.id, title:linked.title, status:linked.status} : null,
        title,
        short: words(item.short, 140),
        type: words(item.type, 80) || '研究选读',
        lens: words(item.lens, 80),
        lead: words(item.lead, 1600),
        finding: words(item.finding, 2400),
        action: words(item.action, 1600),
        why: words(item.why, 2000),
        counter: words(item.counter, 2000),
        next: words(item.next, 1600),
        method: words(item.method, 1600),
        figure: sanitizeFigure(item.figure),
        tests: sanitizeTests(item.tests),
        materials: sanitizeMaterials(item.materials),
        sources: verifiedSources,
        sourceStats,
        judgment: judgmentCheck,
        verificationState,
      })
    }

    return {
      ok: true,
      status: stories.length ? 'ok' : 'empty',
      day,
      stories,
      hiddenCount,
      hasMismatch,
      hasUnverified,
      notice: !stories.length
        ? hiddenCount > 0
          ? '当日选读条目因私密保护策略未展示，以下继续展示已核报告与底稿。'
          : `当日（${day}）选读文件不含可展示条目。`
        : '',
    }
  }

  function evidence(day, storyId) {
    if (!iso(day) || day > today()) {
      return { ok: false, day: '', storyId: '', found: false, notice: '日期参数无效。' }
    }
    const cleanId = typeof storyId === 'string' && STORY_ID_RE.test(storyId.trim()) ? storyId.trim() : ''
    const ed = edition(day)
    if (!ed.ok || !ed.stories.length) {
      return {
        ok: ed.ok,
        day,
        storyId: cleanId,
        found: false,
        notice: ed.notice || '当日未收录可回查的选读来源。',
        sources: [],
        judgment: null,
      }
    }
    const target = (cleanId ? ed.stories.find(s => s.id === cleanId) : ed.stories[0]) || null
    if (!target) {
      return {
        ok: true,
        day,
        storyId: cleanId,
        found: false,
        notice: '未找到指定选读条目，无法进行证据回查。',
        sources: [],
        judgment: null,
      }
    }
    return {
      ok: true,
      day,
      storyId: target.id,
      title: target.title,
      found: true,
      verificationState: target.verificationState,
      sourceStats: target.sourceStats,
      sources: target.sources,
      judgment: target.judgment,
      notice: '',
    }
  }

  function overview(day) {
    if (!iso(day) || day > today()) {
      return {
        ok: false,
        day: '',
        missing: ['日期参数无效'],
        board: { available: false, notice: '日期参数无效' },
        judgments: { available: false, total: 0, dayUpdates: [], notice: '日期参数无效' },
        questions: { available: false, activeCount: 0, dayActive: [], notice: '日期参数无效' },
        pipeline: { available: false, startedAt: '', stages: [], notice: '日期参数无效' },
        delivery: { available: false, updatedAt: '', verifiedCount: 0, totalCount: 0, notice: '日期参数无效' },
      }
    }

    const missing = []

    // 1. Multi-disciplinary research board summary (read-only JSON, never fabricated)
    const findings = readBoard(day).filter(row => !row.inactive)
    const insights = findings.filter(r => r.id.includes('-ins-'))
    const board = {
      available: findings.length > 0, complete: findings.length > 0,
      isCarryOnly: findings.length > 0 && findings.every(item => item.isCarried),
      questions:findings.filter(r => r.id.includes('-obs-')).slice(0,3).map(r => ({id:r.id,title:r.title,summary:r.description})),
      insightsCount: insights.length, questionsCount: findings.length - insights.length,
      insights: insights.slice(0,3).map(r => ({ id:r.id, title:r.title, lens:r.tags.slice(1).join(' · '), summary:r.description })),
      notice: findings.length ? '' : '本日暂无可核对的多学科研究板。',
    }
    if (!board.available) missing.push('当日多学科研究板未收录')
    const publicRows = readJudgments()
    const dayUpdates = publicRows.filter(r => r.day === day).slice(0,6)
      .map(r => ({ id:r.id, version:r.version, title:r.title, stage:r.status, outcome:r.tags[2] ?? '', day:r.day }))
    const judgments = {
      available: publicRows.length > 0, total: publicRows.length, dayUpdates,
      notice: dayUpdates.length ? '' : '当日未收录新的公开判断或修订。',
    }
    if (!judgments.available) missing.push('判断索引未收录')

    // 3. Pending questions summary (cortexOS/pending/q-*.json, bounded read <= 30 files)
    const pendingEntries = library
      .entries('cortexOS/pending')
      .filter(e => e.isFile() && e.name.endsWith('.json') && QID_RE.test(e.name.slice(0, -5)))
      .sort((a, b) => b.name.localeCompare(a.name))
    let questions
    if (!pendingEntries.length) {
      missing.push('待查问题档案（cortexOS/pending）未收录')
      questions = {
        available: false,
        activeCount: 0,
        scannedCount: 0,
        dayActive: [],
        notice: '未收录待查问题档案。',
      }
    } else {
      const active = []
      const sample = pendingEntries.filter(e => e.name.slice(2,10) <= day.replaceAll('-', '')).slice(0, 30)
      for (const entry of sample) {
        const q = readJsonCached('cortexOS/pending/' + entry.name, 512 * 1024)
        if (!q || q.id !== entry.name.slice(0,-5) || typeof q !== 'object' || isPrivateRecord(q) || isPrivateRecord(q.condition) || isPrivateRecord(q.origin)) {
          continue
        }
        const status = words(q.status, 40)
        if (!['open', 'partial'].includes(status)) continue
        const expires = iso(q.expires) ? q.expires : ''
        if (expires && expires < day) continue
        const events = list(q.events).filter(e => e && typeof e === 'object' && !isPrivateRecord(e))
        const lastEventDay = events
          .map(e => localDay(e.at))
          .filter(Boolean)
          .sort()
          .at(-1)
        const qDay = lastEventDay || (iso(q.since) ? q.since : '')
        if (qDay > day) continue
        const facets = list(q.facets).filter(f => f && typeof f === 'object' && !isPrivateRecord(f))
        const unresolved = facets.filter(f => f.status !== 'answered').length
        active.push({
          id: entry.name.slice(0, -5),
          title: words(q.question, 220),
          status,
          day: qDay,
          since: iso(q.since) ? q.since : '',
          remaining: words(q.remaining, 180),
          facetTotal: facets.length,
          facetUnresolved: unresolved,
          isDayMatch: qDay === day,
        })
      }
      active.sort((a, b) => Number(b.isDayMatch) - Number(a.isDayMatch) || b.day.localeCompare(a.day))
      questions = {
        available: true,
        activeCount: active.length,
        scannedCount: sample.length,
        dayActive: active.slice(0, 4),
        notice: active.length ? '' : '近期抽样待查档案中暂无进行中的公开问题。',
      }
    }

    // 4. Pipeline timeline & delivery manifest for day
    const analysis = readJsonCached(`runs/pipeline/${day}/analysis.json`, 512 * 1024)
    const statusRaw = readJsonCached(`runs/pipeline/${day}/status.json`, 256 * 1024)
    const stageKeys = ['ontology', 'maintenance', 'views', 'signal', 'judgment', 'daily', 'wiki']
    const stageLabels = {
      ontology: '本体归类',
      maintenance: '维护校验',
      views: '视图投影',
      signal: '信号提取',
      judgment: '判断更新',
      daily: '日报生成',
      wiki: '知识入库',
    }
    let pipeline
    if (analysis?.date === day && analysis.stages && typeof analysis.stages === 'object') {
      pipeline = {
        available: true,
        startedAt: statusRaw?.collection_date === day ? words(statusRaw.started_at, 64) : '',
        stages: stageKeys.map(key => ({
          key,
          label: stageLabels[key],
          status: words(analysis.stages[key]?.status, 40) || 'pending',
          at: words(analysis.stages[key]?.at, 64),
        })),
        notice: '',
      }
    } else {
      missing.push(`当日流水线阶段记录（${day}）未收录`)
      pipeline = {
        available: false,
        startedAt: statusRaw?.collection_date === day ? words(statusRaw.started_at, 64) : '',
        stages: [],
        notice: '当日流水线阶段记录未收录。',
      }
    }

    const manifest = readJsonCached(`runs/delivery/${day}/manifest.json`, 512 * 1024)
    let delivery
    if (manifest?.schema_version === 2 && manifest.date === day && manifest.sources && typeof manifest.sources === 'object') {
      const entries = Object.values(manifest.sources)
      const verifiedCount = entries.filter(s => s?.checked === true && !s.stale_cache && !s.retained_last_good).length
      delivery = {
        available: true,
        updatedAt: words(manifest.updated_at, 64),
        verifiedCount,
        totalCount: entries.length,
        notice: '',
      }
    } else {
      missing.push(`当日交付清单（${day}）未收录`)
      delivery = {
        available: false,
        updatedAt: '',
        verifiedCount: 0,
        totalCount: 0,
        notice: '当日交付清单未收录。',
      }
    }

    return {
      ok: true,
      day,
      missing,
      board,
      judgments,
      questions,
      pipeline,
      delivery,
    }
  }

  return {
    'columnResearch.today.days': days,
    'columnResearch.today.edition': edition,
    'columnResearch.today.overview': overview,
    'columnResearch.today.evidence': evidence,
  }
}
