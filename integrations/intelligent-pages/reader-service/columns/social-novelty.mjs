// Adapted from IntelligentOS-APP (MIT). All archive access passes through the host's read-only Library.
import { sanitizeExternalUrl } from '../matches.mjs'
import { readOriginal } from '../originals.mjs'
import { ReaderLimit } from '../library.mjs'
const MAX_DAILY_BYTES = 512 * 1024;
const MAX_QUOTE_CHARS = 800;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLUG_RE = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;
const BODY_PATH_RE = /^raw\/bodies\/(\d{4}-\d{2}-\d{2})\/([0-9a-f]{16})-([0-9a-f]{16})\.md$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const ARXIV_RE = /^\/(?:abs|pdf)\/((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7}))(?:v\d+)?(?:\.pdf)?$/i;
export const CATEGORY_LABELS = { thing: '新事物', view: '新观点', signal: '新信号' };
export const REL_LABELS = { new: '首次收录', update: '进展更新', counter: '反证', correction: '更正' };
export const NOVELTY_LABELS = { system_first: '系统首见', material_change: '实质变化', world_first: '世界首次' };
const LEVELS = new Set(['高', '中', '低']);
const EVIDENCE_STATES = new Set(['单源线索', '多源材料']);
const ANALYSIS_KEYS = ['what', 'past', 'whats_new', 'why_now', 'challenges', 'impact', 'next'];

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function nonEmptyStr(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

export function getLocalToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function isValidDate(str) {
  if (typeof str !== 'string') return false;
  const m = DATE_RE.exec(str);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthZh(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${y}年${m}月`;
}

export function formatDateZh(day) {
  const [y, m, d] = day.split('-').map(Number);
  return `${y}年${m}月${d}日`;
}

export function extractArxivId(urlObj) {
  const host = urlObj.hostname.toLowerCase();
  if (host !== 'arxiv.org' && host !== 'www.arxiv.org') return null;
  const m = ARXIV_RE.exec(urlObj.pathname);
  return m ? m[1].toLowerCase() : null;
}

function normalizeForCompare(urlObj) {
  const host = urlObj.hostname.toLowerCase().replace(/^www\./, '');
  const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';
  const entries = [...urlObj.searchParams.entries()]
    .filter(([k]) => !/^utm_/i.test(k))
    .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  const query = new URLSearchParams(entries).toString();
  return `${host}:${urlObj.port}${pathname}${query ? `?${query}` : ''}`;
}

export function sameSourceUrl(urlA, urlB) {
  const safeA = sanitizeExternalUrl(urlA);
  const safeB = sanitizeExternalUrl(urlB);
  if (!safeA || !safeB) return false;
  const a = new URL(safeA);
  const b = new URL(safeB);
  const arxivA = extractArxivId(a);
  const arxivB = extractArxivId(b);
  if (arxivA && arxivB) {
    const version = (u) => u.pathname.match(/v(\d+)(?:\.pdf)?$/i)?.[1];
    return arxivA === arxivB && (!version(a) || !version(b) || version(a) === version(b));
  }
  return normalizeForCompare(a) === normalizeForCompare(b);
}

const SENSITIVE_PARAM_RE = /(?:token|secret|signature|ticket|session|cookie|jwt|bearer|passwd|password|credential|xsec|csrf|xsrf|apikey|api[_-]?key|access[_-]?key|private[_-]?key|auth(?:orization)?(?![a-z])|auth[_-]|(?<![a-z])(?:key|sig|sign|sid|pwd|pass|uin|chksm)(?![a-z]))/i
const EMAIL_RE = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/
const CTRL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/
const CRED_RE = /(?:eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|(?:sk|pk)[-_](?:live|test|ant|proj)?[-_A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|A(?:K|S)IA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[0-9A-Za-z-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}|\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|id[_-]?token|secret[_-]?key|client[_-]?secret|password|passwd|pwd|private[_-]?key|xsec[_-]?token|cookie|authorization)\s*[:=]\s*['"]?[^\s'"`,;]{4,}|\btoken\s*[:=]\s*['"]?[^\s'"`,;]{6,}|[a-z][a-z0-9+.-]*:\/\/[^/\s@]+:[^/\s@]+@)/i
const tryUrl = s => { try { return new URL(s) } catch { return null } }
const skipBlank = (lines, i) => {
  while (i < lines.length && !lines[i].trim()) i++
  return i
}
const unwrapUrl = raw => {
  const m = raw.trim().match(/^\[[^\]]*\]\(([^)]+)\)$/)
  const s = (m ? m[1] : raw).trim()
  return /^<.*>$|^".*"$|^'.*'$/.test(s) ? s.slice(1, -1).trim() : s
}
const hasSensitiveUrl = u => (
  Boolean(u.username || u.password) || EMAIL_RE.test(u.href) || CRED_RE.test(u.href)
  || [...u.searchParams].some(([k, v]) => SENSITIVE_PARAM_RE.test(k) || EMAIL_RE.test(v) || CRED_RE.test(v))
  || u.hash.slice(1).split(/[&;]/).some(p => SENSITIVE_PARAM_RE.test(p.split('=')[0]))
)

function publicHeaderLink(str) {
  const u = tryUrl(str)
  if (!u || u.username || u.password || str.includes('\\') || CTRL_RE.test(str)) return null
  if (u.origin === 'https://www.xiaohongshu.com' && /^\/search_result\/[0-9a-fA-F]{24}$/.test(u.pathname)) {
    u.search = u.hash = ''
  }
  return sanitizeExternalUrl(u.href)
}


function parseDocument(rawText) {
  const lines = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const rawUrls = []
  const yamlEnd = lines[0]?.trim() === '---' ? lines.slice(1, 50).findIndex(l => l.trim() === '---') + 1 : 0
  if (yamlEnd > 1 && lines.slice(1, yamlEnd).every(l => !l.trim() || /^\s|^#|^[A-Za-z0-9_-]+\s*:/.test(l))) {
    for (const l of lines.slice(1, yamlEnd)) {
      const m = l.match(/^\s*(?:url|source_url)\s*:\s*(.+)$/i)
      if (m) rawUrls.push(unwrapUrl(m[1]))
    }
    return { lines, bodyStart: skipBlank(lines, yamlEnd + 1), rawUrls }
  }
  const first = skipBlank(lines, 0)
  const i = /^#(?:\s|$)/.test(lines[first] ?? '') ? skipBlank(lines, first + 1) : first
  const meta = lines[i] ?? ''
  if (/^\*\*(?:来源|链接|日期|信号强度)\*\*\s*[:：]/.test(meta.trim()) && /\*\*(?:来源|链接)\*\*\s*[:：]/.test(meta)) {
    const sep = skipBlank(lines, i + 1)
    if (lines[sep]?.trim() === '---') {
      for (const seg of meta.split('|')) {
        const m = seg.trim().match(/^\*\*链接\*\*\s*[:：]\s*(.+)$/)
        if (m) rawUrls.push(unwrapUrl(m[1]))
      }
      return { lines, bodyStart: skipBlank(lines, sep + 1), rawUrls }
    }
  }
  return { lines, bodyStart: 0, rawUrls }
}

export function extractHeaderUrls(rawText) {
  if (typeof rawText !== 'string') return { foundAny: false, safeUrls: [] }
  let foundAny = false
  const safe = new Set()
  for (const item of parseDocument(rawText).rawUrls) {
    if (!item || !/^(?:[a-z][a-z0-9+.-]*:|\/\/|www\.)/i.test(item)) continue
    foundAny = true
    const clean = publicHeaderLink(item)
    if (clean) safe.add(clean)
  }
  return { foundAny, safeUrls: safe.size > 1 ? [] : [...safe] }
}

export function verifyQuoteAtLine(rawText, quote, lineStart) {
  if (typeof rawText !== 'string' || typeof quote !== 'string' || !Number.isInteger(lineStart) || lineStart < 1) return { ok: false, reason: '输入参数或行号无效' }
  const q = quote.replace(/\r\n?/g, '\n')
  if (!q.trim()) return { ok: false, reason: '引文不能为空' }
  const { lines, bodyStart } = parseDocument(rawText)
  const startIdx = lineStart - 1
  if (startIdx < bodyStart) return { ok: false, reason: '引文不能位于文档头部或分隔行' }
  const endIdx = startIdx + q.split('\n').length - 1
  if (endIdx >= lines.length) return { ok: false, reason: '引文行号超出正文范围' }
  if (!lines.slice(startIdx, endIdx + 1).join('\n').includes(q)) return { ok: false, reason: '指定行号处未逐字匹配引文' }
  if (CTRL_RE.test(q) || EMAIL_RE.test(q) || CRED_RE.test(q)) return { ok: false, restricted: true, reason: '引文包含受限或敏感内容' }
  for (const m of q.matchAll(/https?:\/\/[^\s<>'"\])）]+/gi)) {
    const u = tryUrl(m[0].replace(/[.,;:!?。，；：！？]+$/, ''))
    if (!u || hasSensitiveUrl(u)) return { ok: false, restricted: true, reason: '引文包含受限链接' }
  }
  const chars = [...q]
  const excerpt = chars.length > MAX_QUOTE_CHARS ? `${chars.slice(0, MAX_QUOTE_CHARS).join('')}…` : q
  return { ok: true, lineStart, lineEnd: endIdx + 1, excerpt }
}


export function validateDailySnapshot(raw, expectedDate, today) {
  if (!isPlainObject(raw)) return { ok: false, error: '数据结构不是有效对象' };
  if (raw.schema !== 1) return { ok: false, error: '数据版本不受支持' };
  if (!isValidDate(raw.date) || raw.date !== expectedDate) return { ok: false, error: '文件日期与内容日期不匹配' };
  if (raw.date > today) return { ok: false, error: '拒绝读取未来日期数据' };
  if (raw.status !== 'ok' && raw.status !== 'empty') return { ok: false, error: '状态字段异常' };
  if (typeof raw.is_backfill !== 'boolean') return { ok: false, error: '回填标记异常' };
  if (typeof raw.saved_at !== 'string' || typeof raw.empty_reason !== 'string') return { ok: false, error: '元信息字段异常' };
  if (!Array.isArray(raw.items) || raw.items.length > 8) return { ok: false, error: '条目列表结构异常' };
  if (raw.status === 'empty' && (raw.items.length !== 0 || !nonEmptyStr(raw.empty_reason))) {
    return { ok: false, error: '空日记录缺少原因或包含多余条目' };
  }
  if (raw.status === 'ok' && (raw.items.length === 0 || raw.empty_reason !== '')) return { ok: false, error: '有效日记录缺少条目' };

  const saved = new Date(raw.saved_at);
  if (!Number.isFinite(saved.valueOf()) || !/(?:Z|[+-]\d\d:\d\d)$/.test(raw.saved_at)) {
    return { ok: false, error: '保存时间不完整' };
  }
  const savedDay = getLocalToday(saved);
  if (savedDay > today || savedDay < raw.date || (savedDay > raw.date && !raw.is_backfill)) {
    return { ok: false, error: '保存日期与回填标记不一致' };
  }
  const items = [];
  const seen = new Set();
  for (const it of raw.items) {
    if (!isPlainObject(it)) return { ok: false, error: '条目结构异常' };
    if (typeof it.topic_id !== 'string' || !SLUG_RE.test(it.topic_id) || it.topic_id.includes('--')) return { ok: false, error: '主题标识异常' };
    if (typeof it.rel !== 'string' || !Object.hasOwn(REL_LABELS, it.rel) ||
        typeof it.category !== 'string' || !Object.hasOwn(CATEGORY_LABELS, it.category) ||
        typeof it.novelty !== 'string' || !Object.hasOwn(NOVELTY_LABELS, it.novelty)) return { ok: false, error: '条目分类或关系枚举异常' };
    if (seen.has(it.topic_id) || (it.rel !== 'new' && it.novelty === 'system_first')) {
      return { ok: false, error: '重复主题或错误的首见标记' };
    }
    seen.add(it.topic_id);
    if (!nonEmptyStr(it.domain) || !nonEmptyStr(it.title)) return { ok: false, error: '条目标题或领域为空' };
    if (!LEVELS.has(it.novelty_level) || !LEVELS.has(it.impact)) return { ok: false, error: '新颖度或影响等级异常' };
    if (typeof it.event_date !== 'string' || (it.event_date !== '' && (!isValidDate(it.event_date) || it.event_date > expectedDate))) return { ok: false, error: '事发日期格式异常' };
    if (it.origin !== 'external' && it.origin !== 'inference') return { ok: false, error: '来源类型异常' };
    if (typeof it.speaker !== 'string' || typeof it.falsifier !== 'string') return { ok: false, error: '署名或推翻条件字段异常' };
    if (it.origin === 'inference' && it.speaker.trim() !== '') return { ok: false, error: '系统推论不应含发言人' };
    if (it.origin === 'external' && it.category === 'view' && !nonEmptyStr(it.speaker)) return { ok: false, error: '外部观点缺少发言人' };
    if ((it.origin === 'inference' || it.category === 'signal') && !nonEmptyStr(it.falsifier)) return { ok: false, error: '推论或信号缺少推翻条件' };
    if (it.novelty === 'world_first' && (!nonEmptyStr(it.first_basis) || it.origin !== 'external' || it.evidence_state !== '多源材料')) return { ok: false, error: '世界首次缺少核证范围' };
    if (!EVIDENCE_STATES.has(it.evidence_state)) return { ok: false, error: '材料状态字段异常' };
    if (!isPlainObject(it.analysis) || ANALYSIS_KEYS.some((k) => !nonEmptyStr(it.analysis[k]))) return { ok: false, error: '七问解读字段不完整' };
    if (!Array.isArray(it.evidence) || it.evidence.length === 0 || it.evidence.length > 12 || it.evidence.some((e) => !isPlainObject(e))) {
      return { ok: false, error: '证据列表结构异常' };
    }
    items.push({
      date: raw.date,
      is_backfill: raw.is_backfill,
      topic_id: it.topic_id,
      rel: it.rel,
      relLabel: REL_LABELS[it.rel],
      category: it.category,
      categoryLabel: CATEGORY_LABELS[it.category],
      domain: it.domain.trim(),
      title: it.title.trim(),
      novelty: it.novelty,
      noveltyLabel: NOVELTY_LABELS[it.novelty],
      novelty_level: it.novelty_level,
      impact: it.impact,
      event_date: it.event_date,
      origin: it.origin,
      speaker: it.speaker.trim(),
      falsifier: it.falsifier.trim(),
      first_basis: typeof it.first_basis === 'string' ? it.first_basis.trim() : '',
      evidence_state: it.evidence_state,
      analysis: Object.fromEntries(ANALYSIS_KEYS.map((k) => [k, it.analysis[k].trim()])),
      rawEvidence: it.evidence,
    });
  }
  return {
    ok: true,
    snapshot: {
      date: raw.date,
      status: raw.status,
      is_backfill: raw.is_backfill,
      saved_at: raw.saved_at,
      empty_reason: raw.empty_reason.trim(),
      items,
    },
  };
}


// 旧版导出只有日期、标题、类型和引文。它们仍须逐段核验，缺失的分析留空。
function checkRecord(raw, day, today) {
  if (!isPlainObject(raw) || 'saved_at' in raw || 'is_backfill' in raw ||
      'empty_reason' in raw || !Array.isArray(raw.items) || raw.schema !== 1 ||
      raw.status !== 'ok' || raw.date !== day || !raw.items.length || raw.items.length > 8)
    return validateDailySnapshot(raw, day, today)
  const seen = new Set()
  const items = []
  for (const it of raw.items) {
    if (!isPlainObject(it) || typeof it.topic_id !== 'string' || !SLUG_RE.test(it.topic_id) ||
        seen.has(it.topic_id) || !nonEmptyStr(it.title) || typeof it.category!=='string' ||
        !Object.hasOwn(CATEGORY_LABELS, it.category) || (it.rel!=null && (typeof it.rel!=='string' || !Object.hasOwn(REL_LABELS,it.rel))) ||
        !Array.isArray(it.evidence) || it.evidence.length > 12 || !it.evidence.every(isPlainObject))
      return {ok:false,error:'历史发现格式不完整'}
    seen.add(it.topic_id)
    items.push({date:day, topic_id:it.topic_id, title:it.title.trim(), category:it.category,
      categoryLabel:CATEGORY_LABELS[it.category], rel:it.rel||'', relLabel:Object.hasOwn(REL_LABELS,it.rel) ? REL_LABELS[it.rel] : '',
      domain:nonEmptyStr(it.domain) ? it.domain : '', analysis:Object.fromEntries(ANALYSIS_KEYS.map(k => [k, nonEmptyStr(it.analysis?.[k]) ? it.analysis[k] : ''])),
      rawEvidence:it.evidence.map(ev=>({...ev,published:ev.published ?? ''}))})
  }
  return {ok:true,snapshot:{date:day,status:'ok',is_backfill:false,items}}
}

const daily = 'runs/novelty/daily'
async function scanDailyDirectory(library, today) {
  const dayMap = new Map()
  let entries
  try {
    entries = library.entries(daily)
  } catch {
    return { dayMap, dirError:'资料目录读取失败，请核对授权后重试。' }
  }
  for (const entry of entries) {
    const day = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(entry.name)?.[1]
    if (!day || !entry.isFile() || !isValidDate(day) || day > today) continue
    let parsed
    try {
      parsed = library.json(daily + '/' + entry.name, MAX_DAILY_BYTES)
    } catch (error) {
      if (error instanceof ReaderLimit) throw error
    }
    const checked = checkRecord(parsed, day, today)
    dayMap.set(day, checked.ok
      ? {date:day, state:checked.snapshot.status, snapshot:checked.snapshot}
      : {date:day, state:'corrupt', error:checked.error})
  }
  return {dayMap,dirError:''}
}

// 跨库检索和反查共用同一次目录遍历。未通过逐段核验的线索不会产生来源关系。
export async function listFindings(library) {
  const today = getLocalToday()
  const {dayMap,dirError} = await scanDailyDirectory(library,today)
  if (dirError) throw new Error(dirError)
  const entries = []
  for (const day of [...dayMap.keys()].sort().reverse()) {
    const cache = new Map()
    for (const item of dayMap.get(day)?.snapshot?.items || []) {
      const refs = []
      const row = await verifyItemEvidence(item,library,today,readOriginal,cache,(_,ref)=>refs.push(ref))
      entries.push({row,refs})
    }
  }
  return entries
}

// 素材回查只读指定日期，避免跨日期取同名主题和把原文路径发给客户端。
export async function findingRecord(library, day, id) {
  const today = getLocalToday()
  if (!isValidDate(day) || day > today || typeof id !== 'string' || !SLUG_RE.test(id)) return null
  const checked = checkRecord(library.json(daily + '/' + day + '.json', MAX_DAILY_BYTES), day, today)
  const item = checked.snapshot?.items.find(row => row.topic_id === id)
  if (!item) return null
  const refs = []
  const row = await verifyItemEvidence(item, library, today, readOriginal, new Map(), (_,ref)=>refs.push(ref))
  return {row, refs}
}

async function verifyItemEvidence(item, root, today, readOriginalFn, cache, onVerified) {
  const verifiedList = [];
  let verifiedCount = 0;
  let warningCount = 0;

  for (const ev of item.rawEvidence) {
    const title = typeof ev.title === 'string' && ev.title.trim() ? ev.title.trim() : '未命名来源';
    const published = typeof ev.published === 'string' ? ev.published.trim() : '';
    const p = typeof ev.path === 'string' ? ev.path : '';
    const sha = typeof ev.sha256 === 'string' ? ev.sha256 : '';
    const pm = BODY_PATH_RE.exec(p);

    if (!pm || !isValidDate(pm[1]) || pm[1] > item.date || pm[2] !== ev.cid ||
        !SHA256_RE.test(sha) || pm[3] !== sha.slice(0, 16) || typeof ev.published !== 'string' ||
        (published && (!isValidDate(published) || published > item.date))) {
      warningCount += 1;
      verifiedList.push({ verified: false, title, published, warning: '原件路径、日期或校验值异常，已拦截' });
      continue;
    }

    const cacheKey = `${p}\0${sha}`;
    let rawText;
    if (cache.has(cacheKey)) {
      rawText = cache.get(cacheKey);
    } else {
      try {
        const res = await readOriginalFn(root, `novelty-${item.topic_id}`, { path: p, sha256: sha, proof: 'body' });
        rawText = typeof res === 'string' ? res : null;
      } catch {
        rawText = null;
      }
      if (cache.size >= 8) cache.delete(cache.keys().next().value);
      cache.set(cacheKey, rawText);
    }

    if (rawText === null) {
      warningCount += 1;
      verifiedList.push({ verified: false, title, published, warning: '原件缺失或内容已变更，引文未通过核验' });
      continue;
    }

    const qRes = verifyQuoteAtLine(rawText, ev.quote, ev.line_start);
    if (!qRes.ok) {
      warningCount += 1;
      verifiedList.push({ verified: false, title, published, warning: `${qRes.reason}，引文未予展示` });
      continue;
    }

    verifiedCount += 1;
    const { foundAny, safeUrls } = extractHeaderUrls(rawText);
    const recRaw = typeof ev.url === 'string' ? ev.url.trim() : '';
    const recSafe = recRaw ? sanitizeExternalUrl(recRaw) : null;
    let url = null;
    let headerUrl = null;
    let linkWarning = '';

    if (recRaw && !recSafe) {
      linkWarning = '原文链接含敏感参数或格式不安全，已拦截';
      warningCount += 1;
    } else if (recSafe && safeUrls.some((h) => sameSourceUrl(recSafe, h))) {
      url = recSafe;
    } else if (recSafe && safeUrls.length > 0) {
      headerUrl = safeUrls[0];
      linkWarning = '记录链接与原件页头不一致，链接待核';
      warningCount += 1;
    } else if (!recSafe && safeUrls.length > 0) {
      headerUrl = safeUrls[0];
      linkWarning = '记录未附链接，以下为原件页头链接';
    } else if (foundAny && safeUrls.length === 0) {
      linkWarning = '原件页头链接不安全，已拦截';
      warningCount += 1;
    } else {
      linkWarning = '原件页头无可用链接，外链待核';
      warningCount += 1;
    }

    // A server-side caller may join the exact edition. Paths are never
    // included in the public item or serialized to the browser.
    if (onVerified) onVerified(item.topic_id, { path:p, sha256:sha });
    verifiedList.push({
      verified: true,
      title,
      published,
      quote: qRes.excerpt,
      lineStart: qRes.lineStart,
      lineEnd: qRes.lineEnd,
      url,
      headerUrl,
      linkWarning,
    });
  }

  const { rawEvidence: _drop, ...publicItem } = item;
  return {
    ...publicItem,
    evidence: verifiedList,
    evidenceSummary: {
      total: verifiedList.length,
      verified: verifiedCount,
      hasWarning: warningCount > 0 || verifiedCount < verifiedList.length,
      warningCount,
    },
  };
}

export function buildNoveltyHref({ day, category, domain, mode, topic, cal, hash } = {}) {
  const sp = new URLSearchParams();
  if (day) sp.set('day', day);
  if (category) sp.set('category', category);
  if (domain) sp.set('domain', domain);
  if (mode === 'month') sp.set('mode', 'month');
  if (topic) sp.set('topic', topic);
  if (cal) sp.set('cal', '1');
  const qs = sp.toString();
  const base = qs ? `/novelty?${qs}` : '/novelty';
  return hash ? `${base}#${hash}` : base;
}

function matchItem(item, category, domain) {
  if (category && item.category !== category) return false;
  if (domain && item.domain !== domain) return false;
  return true;
}

export function buildCalendarMonth(monthStr, dayMap, { selectedDay, today, category, domain, mode } = {}) {
  const [y, m] = monthStr.split('-').map(Number);
  const firstDow = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const allDates = [...dayMap.keys()].sort();
  const cells = [];

  for (let i = 0; i < firstDow; i += 1) cells.push({ blank: true, key: `b-${i}` });

  let monthIssueCount = 0;
  let monthFilteredItems = 0;
  for (let d = 1; d <= daysInMonth; d += 1) {
    const date = `${monthStr}-${String(d).padStart(2, '0')}`;
    const rec = dayMap.get(date);
    const isFuture = date > today;
    const isSelected = date === selectedDay;
    const isToday = date === today;
    let state = isFuture ? 'future' : 'missing';
    let dots = [];
    let count = 0;
    let rawCount = 0;
    let isBackfill = false;

    if (!isFuture && rec) {
      state = rec.state;
      if (state !== 'corrupt') monthIssueCount += 1;
      if (rec.state === 'ok') {
        isBackfill = rec.snapshot.is_backfill;
        rawCount = rec.snapshot.items.length;
        const matched = rec.snapshot.items.filter((it) => matchItem(it, category, domain));
        count = matched.length;
        monthFilteredItems += count;
        dots = ['thing', 'view', 'signal'].filter((c) => matched.some((it) => it.category === c));
      }
    }

    let desc = '未生成';
    if (state === 'future') desc = '未来日期';
    else if (state === 'corrupt') desc = '数据异常';
    else if (state === 'empty') desc = '空日，无新增';
    else if (state === 'ok') {
      const catNames = dots.map((c) => CATEGORY_LABELS[c]).join('、');
      desc = count > 0
        ? `${count} 条新发现${catNames ? `（${catNames}）` : ''}`
        : `当前筛选 0 条（原共 ${rawCount} 条）`;
    }

    cells.push({
      blank: false,
      key: date,
      dayNum: d,
      date,
      state,
      dots,
      count,
      isBackfill,
      isSelected,
      isToday,
      href: isFuture ? null : buildNoveltyHref({ day: date, category, domain }),
      ariaLabel: `${formatDateZh(date)}，${desc}${isBackfill ? '，历史回填' : ''}`,
    });
  }

  const prevMonth = shiftMonth(monthStr, -1);
  const nextMonth = shiftMonth(monthStr, 1);
  const pickMonthDay = (ym) => {
    const inMonth = allDates.filter((d) => d.startsWith(`${ym}-`));
    return inMonth.length > 0 ? inMonth[inMonth.length - 1] : `${ym}-01`;
  };
  const canNextMonth = nextMonth <= today.slice(0, 7);

  return {
    month: monthStr,
    monthLabel: formatMonthZh(monthStr),
    monthIssueCount,
    monthFilteredItems,
    cells,
    prevHref: buildNoveltyHref({ day: pickMonthDay(prevMonth), category, domain, mode, cal: 1, hash: 'calendar' }),
    nextHref: canNextMonth ? buildNoveltyHref({ day: pickMonthDay(nextMonth), category, domain, mode, cal: 1, hash: 'calendar' }) : null,
    prevMonthLabel: formatMonthZh(prevMonth),
    nextMonthLabel: formatMonthZh(nextMonth),
  };
}

function getParam(params, key) {
  if (!params) return '';
  if (typeof params.get === 'function') return (params.get(key) || '').trim();
  const v = params[key];
  if (Array.isArray(v)) return typeof v[0] === 'string' ? v[0].trim() : '';
  return typeof v === 'string' ? v.trim() : '';
}

export async function loadNoveltyPageData(params = {}, { root, today, readOriginalFn = readOriginal, onVerified } = {}) {
  const resolvedRoot = root;
  const resolvedToday = isValidDate(today) ? today : getLocalToday();
  const rawDay = getParam(params, 'day');
  const rawCategory = getParam(params, 'category');
  const category = Object.hasOwn(CATEGORY_LABELS, rawCategory) ? rawCategory : '';
  const domain = getParam(params, 'domain').slice(0, 80);
  const rawMode = getParam(params, 'mode');
  const rawTopic = getParam(params, 'topic');
  const calOpen = getParam(params, 'cal') === '1';

  const { dayMap, dirError } = await scanDailyDirectory(resolvedRoot, resolvedToday);
  const allDates = [...dayMap.keys()].sort();
  const latestDate = allDates.length > 0 ? allDates[allDates.length - 1] : null;
  const latestValidDate = [...allDates].reverse().find((d) => dayMap.get(d)?.state !== 'corrupt') || null;

  const isTopicMode = Boolean(rawTopic);
  let viewMode = isTopicMode ? 'topic' : rawMode === 'month' ? 'month' : 'day';

  let invalidDayParam = false;
  let isFutureDay = false;
  let selectedDay = latestDate || resolvedToday;
  if (rawDay) {
    if (!isValidDate(rawDay)) invalidDayParam = true;
    else if (rawDay > resolvedToday) {
      isFutureDay = true;
      selectedDay = rawDay;
    } else selectedDay = rawDay;
  }

  if (isFutureDay || invalidDayParam) viewMode = 'day';
  let topicData = null;
  const cache = new Map();

  if (viewMode === 'topic') {
    if (!SLUG_RE.test(rawTopic)) {
      topicData = { valid: false, slug: rawTopic, title: '', entries: [], upTo: [], after: [], anchorDay: selectedDay };
    } else {
      const hits = [];
      for (const d of allDates) {
        const rec = dayMap.get(d);
        if (rec?.state !== 'ok') continue;
        for (const it of rec.snapshot.items) {
          if (it.topic_id === rawTopic) hits.push(it);
        }
      }
      if (!rawDay && hits.length > 0) selectedDay = hits[hits.length - 1].date;
      const anchorDay = isFutureDay || invalidDayParam ? (hits.at(-1)?.date || latestDate || resolvedToday) : selectedDay;
      selectedDay = anchorDay;
      const verifiedHits = [];
      for (const h of hits) verifiedHits.push(await verifyItemEvidence(h, resolvedRoot, resolvedToday, readOriginalFn, cache));
      topicData = {
        valid: true,
        slug: rawTopic,
        title: verifiedHits.findLast((it) => it.date <= anchorDay)?.title || '在所选日之后首次收录',
        anchorDay,
        total: verifiedHits.length,
        upTo: verifiedHits.filter((h) => h.date <= anchorDay),
        after: verifiedHits.filter((h) => h.date > anchorDay),
      };
    }
  }

  const activeMonth = selectedDay <= resolvedToday && isValidDate(selectedDay)
    ? selectedDay.slice(0, 7)
    : resolvedToday.slice(0, 7);

  const scopeItems = [];
  if (viewMode === 'month') {
    for (const d of allDates) {
      if (!d.startsWith(`${activeMonth}-`)) continue;
      const rec = dayMap.get(d);
      if (rec?.state === 'ok') scopeItems.push(...rec.snapshot.items);
    }
  } else if (viewMode === 'day' && !invalidDayParam && !isFutureDay) {
    const rec = dayMap.get(selectedDay);
    if (rec?.state === 'ok') scopeItems.push(...rec.snapshot.items);
  }

  const domainScoped = domain ? scopeItems.filter((it) => it.domain === domain) : scopeItems;
  const categoryCounts = {
    all: domainScoped.length,
    thing: domainScoped.filter((it) => it.category === 'thing').length,
    view: domainScoped.filter((it) => it.category === 'view').length,
    signal: domainScoped.filter((it) => it.category === 'signal').length,
  };

  const catScoped = category ? scopeItems.filter((it) => it.category === category) : scopeItems;
  const domainCounts = new Map();
  for (const it of catScoped) domainCounts.set(it.domain, (domainCounts.get(it.domain) || 0) + 1);
  if (domain && !domainCounts.has(domain)) domainCounts.set(domain, 0);
  const domains = [...domainCounts.entries()]
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([name, count]) => ({ name, count }));

  let dayView = null;
  let monthView = null;

  if (viewMode === 'day') {
    if (dirError) {
      dayView = { status: 'corrupt', error: dirError, items: [], totalRaw: 0, isBackfill: false, emptyReason: '' };
    } else if (invalidDayParam) {
      dayView = { status: 'invalid_day', error: '日期格式无效，请从日历或最新一期进入', items: [], totalRaw: 0, isBackfill: false, emptyReason: '' };
    } else if (isFutureDay) {
      dayView = { status: 'future', error: '未来日期暂不可查看', items: [], totalRaw: 0, isBackfill: false, emptyReason: '' };
    } else if (!latestDate) {
      dayView = { status: 'no_data', error: '', items: [], totalRaw: 0, isBackfill: false, emptyReason: '' };
    } else {
      const rec = dayMap.get(selectedDay);
      if (!rec) {
        dayView = { status: 'missing', error: '', items: [], totalRaw: 0, isBackfill: false, emptyReason: '' };
      } else if (rec.state === 'corrupt') {
        dayView = { status: 'corrupt', error: rec.error, items: [], totalRaw: 0, isBackfill: false, emptyReason: '' };
      } else if (rec.state === 'empty') {
        dayView = { status: 'empty', error: '', items: [], totalRaw: 0, isBackfill: rec.snapshot.is_backfill, emptyReason: rec.snapshot.empty_reason };
      } else {
        const filtered = rec.snapshot.items.filter((it) => matchItem(it, category, domain));
        const items = [];
        for (const it of filtered) items.push(await verifyItemEvidence(it, resolvedRoot, resolvedToday, readOriginalFn, cache, onVerified));
        dayView = {
          status: items.length > 0 ? 'ok' : 'no_match',
          error: '',
          items,
          totalRaw: rec.snapshot.items.length,
          isBackfill: rec.snapshot.is_backfill,
          emptyReason: '',
        };
      }
    }
  } else if (viewMode === 'month') {
    const monthDates = allDates.filter((d) => d.startsWith(`${activeMonth}-`)).reverse();
    const groups = [];
    const corruptDates = [];
    const emptyDates = [];
    let totalRaw = 0;
    let totalMatched = 0;
    for (const d of monthDates) {
      const rec = dayMap.get(d);
      if (rec.state === 'corrupt') corruptDates.push({ date: d, error: rec.error });
      else if (rec.state === 'empty') emptyDates.push({ date: d, reason: rec.snapshot.empty_reason, isBackfill: rec.snapshot.is_backfill });
      else {
        totalRaw += rec.snapshot.items.length;
        const filtered = rec.snapshot.items.filter((it) => matchItem(it, category, domain));
        if (filtered.length > 0) {
          const items = [];
          for (const it of filtered) items.push(await verifyItemEvidence(it, resolvedRoot, resolvedToday, readOriginalFn, cache));
          totalMatched += items.length;
          groups.push({ date: d, isBackfill: rec.snapshot.is_backfill, items });
        }
      }
    }
    let status = 'ok';
    if (dirError) status = 'corrupt';
    else if (monthDates.length === 0) status = 'missing';
    else if (totalMatched === 0 && totalRaw > 0) status = 'no_match';
    else if (totalRaw === 0 && emptyDates.length > 0) status = 'empty';
    else if (totalRaw === 0 && corruptDates.length > 0) status = 'corrupt';
    monthView = { status, error: dirError, groups, corruptDates, emptyDates, totalRaw, totalMatched };
  }

  const prevIssueDay = [...allDates].reverse().find((d) => d < selectedDay) || null;
  const nextIssueDay = allDates.find((d) => d > selectedDay) || null;
  const calendar = buildCalendarMonth(activeMonth, dayMap, {
    selectedDay: isFutureDay || invalidDayParam ? '' : selectedDay,
    today: resolvedToday,
    category,
    domain,
    mode: viewMode === 'month' ? 'month' : 'day',
  });

  return {
    today: resolvedToday,
    viewMode,
    invalidDayParam, isFutureDay,
    selectedDay,
    activeMonth,
    activeMonthLabel: formatMonthZh(activeMonth),
    latestDate,
    latestValidDate,
    prevIssueDay,
    nextIssueDay,
    category,
    domain,
    calOpen,
    scopeLabel: viewMode === 'month' ? '本月' : '当日',
    domainTotal: catScoped.length,
    filteredTotal: catScoped.filter((it) => (!domain || it.domain === domain)).length,
    categoryCounts,
    domains,
    calendar,
    dayView,
    monthView,
    topicData,
  };
}

export function noveltyQueries(library) {
  return {
    'columnSocial.novelty': async (params = {}) => {
      const opts = isPlainObject(params) ? params : {}
      const result = await loadNoveltyPageData(opts, {root:library})
      // 原有条目回查接口只指向所选日期，不借用同主题的其他期次。
      const selected = result.invalidDayParam || result.isFutureDay ? null : result.topicData?.upTo?.find(it=>it.date === result.selectedDay)
        ?? result.dayView?.items?.[0] ?? result.monthView?.groups?.[0]?.items?.[0]
      return {...result, selected: selected ? {...selected, evidence_verification: {
        verified_count:selected.evidenceSummary.verified, total:selected.evidence.length,
        failed_count:selected.evidence.length - selected.evidenceSummary.verified, items:selected.evidence,
      }} : null}
    }
  }
}
