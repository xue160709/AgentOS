// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import { setImmediate as yieldWorker } from 'node:timers/promises'
import { visible } from './link-records.mjs'
const SENSITIVE_KEY_RE = /(?:^|[_-])(?:token|secret|pass(?:word|wd)?|pwd|auth|api_?key|access_?key|private_?key|session(?:id)?|sid|sig(?:nature)?|jwt|bearer|cookie|credential|email|phone|key)(?:$|[_-])/i;
const SENSITIVE_HASH_RE = /(?:^|[#&?])(?:access_token|id_token|token|auth|secret|api_key|password)=/i;
const SENSITIVE_PARAM_RE = /(?:token|secret|signature|ticket|session|cookie|jwt|bearer|passwd|password|credential|xsec|csrf|xsrf|apikey|api[_-]?key|access[_-]?key|private[_-]?key|auth(?:orization)?(?![a-z])|auth[_-]|(?<![a-z])(?:key|sig|sign|sid|pwd|pass|uin|chksm)(?![a-z]))/i
const EMAIL_RE = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/
const CRED_RE = /(?:eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|(?:sk|pk)[-_](?:live|test|ant|proj)?[-_A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|A(?:K|S)IA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[0-9A-Za-z-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}|\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|id[_-]?token|secret[_-]?key|client[_-]?secret|password|passwd|pwd|private[_-]?key|xsec[_-]?token|cookie|authorization)\s*[:=]\s*['"]?[^\s'"`,;]{4,}|\btoken\s*[:=]\s*['"]?[^\s'"`,;]{6,}|[a-z][a-z0-9+.-]*:\/\/[^/\s@]+:[^/\s@]+@)/i
const hasSensitiveUrl = u => (
  Boolean(u.username || u.password) || EMAIL_RE.test(u.href) || CRED_RE.test(u.href)
  || [...u.searchParams].some(([k, v]) => SENSITIVE_PARAM_RE.test(k) || EMAIL_RE.test(v) || CRED_RE.test(v))
  || u.hash.slice(1).split(/[&;]/).some(p => SENSITIVE_PARAM_RE.test(p.split('=')[0]))
)
function isPrivateOrLocalHost(host) {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h || h.includes(':') || h.startsWith('[')) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.home.arpa') || h.endsWith('.lan')) return true;
  if (!h.includes('.')) return true;
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function sanitizeExternalUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || trimmed.includes("\\") || /[\u0000-\u0020\u007f]/.test(trimmed)) return null;
  let u;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (isPrivateOrLocalHost(u.hostname)) return null;
  for (const [k] of u.searchParams) {
    if (SENSITIVE_KEY_RE.test(k)) return null;
  }
  if (u.hash && SENSITIVE_HASH_RE.test(u.hash)) return null;
  for (const key of new URLSearchParams(u.hash.slice(1)).keys()) {
    if (SENSITIVE_KEY_RE.test(key)) return null;
  }
  return hasSensitiveUrl(u) ? null : u.href;
}

export // The index is expendable. It lives in the data worker, never in the source tree.
// Use the complete address including query and fragment. No fuzzy URL joins.
function urls(blocks) {
  return new Set(
    (blocks || [])
      .map((b) => b?.url)
      .filter((u) => typeof u === 'string' && u.length <= 2048 && /^https?:\/\/[^/\s]+\/[^\s?#]+/.test(u)),
  )
}
// Compare the selected passages, not personal reflections, dates or bylines.
// A matching passage can locate its context but does not establish authorship.
function excerpts(row, data) {
  const quotes = (data.blocks || []).map((b) => b.quote)
  if (row.kind === 'quote' && !/非原话|观点对读/.test(row.grp)) quotes.push(row.title)
  return new Set(
    quotes
      .filter((q) => typeof q === 'string' && q.length <= 5000)
      .map((q) => q.trim().replace(/\s+/g, ' '))
      .filter(
        (q) =>
          (q.match(/\p{Script=Han}/gu) || []).length >= 12 || (q.match(/\p{Letter}/gu) || []).length >= 24,
      ),
  )
}
function indexKeys(index, values, id) {
  for (const value of values) {
    const list = index.get(value)
    if (!list) index.set(value, [id])
    else if (list.length < 33) list.push(id)
  }
}
function lookupKeys(index, values, id) {
  const matches = new Set()
  for (const value of values) {
    const ids = index.get(value)
    if (ids && ids.length <= 32) for (const other of ids) if (other !== id) matches.add(other)
  }
  return matches
}
const small = new Set([
  'note',
  'quote',
  'topic',
  'story',
  'fresh',
  'new',
  'innovation',
  'voice',
  'future',
  'trend',
  'need',
  'opportunity',
  'judgment',
  'review',
  'product',
  'interview',
])
const cards = new Set(['tech', 'case', 'opinion'])
const lower = (s) => s.normalize('NFKC').toLowerCase()
function body(row, data) {
  const pieces = [row.title, row.lead?.slice(0, 300), data.keywords, data.ask]
  if (row.kind === 'note') {
    for (const b of data.blocks || []) pieces.push(b.quote, b.title === '我的想法' ? b.body : '')
  } else if (!cards.has(row.kind)) {
    pieces.push(data.blocks?.[0]?.body?.slice(0, 170))
  }
  return lower(pieces.filter(Boolean).join(' ')).slice(0, 800)
}

async function build(db) {
  const addresses = new Map(),
    passages = new Map(),
    texts = []
  {
    const rows = db.prepare(
      'SELECT id,kind,grp,day,title,substr(lead,1,300) lead,payload FROM item WHERE ' + visible,
    )
    let start = performance.now()
    for (const r of rows.iterate()) {
      if (performance.now() - start > 9) {
        await yieldWorker()
        start = performance.now()
      }
      let data
      try {
        data = JSON.parse(r.payload)
      } catch {
        continue
      }
      indexKeys(addresses, urls(data.blocks), r.id)
      indexKeys(passages, excerpts(r, data), r.id)
      if (small.has(r.kind) || cards.has(r.kind))
        texts.push({ id: r.id, kind: r.kind, text: body(r, data), titleLength: r.title.length, day: r.day })
    }
    return { addresses, passages, texts }
  }
}

const indexes = new WeakMap()
function indexFor(db) {
  if (!indexes.has(db)) indexes.set(db, build(db))
  return indexes.get(db)
}

// Only literal phrases. Common grammatical fragments, domain-wide words and a
// single short token do not qualify. Each result carries its observed words.
const stop = new Set(
  (
    '这个 那个 一个 一种 自己 很多 但是 什么 如何 这样 之后 其他 因为 可能 需要 ' +
    '为什么 可以 时候 还是 没有 是否 还有 不是 如果 用户 使用 开始 他们 自己 我们 问题 进行 这些 信息 通过 能够 工作 发现 ' +
    '之前 不是 已经 能不能 就是 认为 只有 不同 不能 现在 直接 知道 可以看到 数据 系统 产品 模型 方法 研究 设计 ' +
    '能力 案例 工具 数据 能否 语言 基于 测试 效果 相关 其他 看到 还有 怎么 工程 公司 人员 自然 发展 版本 结果 研究 工作 ' +
    '起来 第一 第二 真正 以后 方便 记录 选择 提供 明确 需要 每个 有人 保存 什么 发现 保留 自己 意味 以及 做到 理解 事情 一样 ' +
    '过去 根本 没法 看看 下次 当时 别人 需要 按照 作者 原文 通过 时间 同时 办法 持续 支持 比较 行为 情况 产生 大家 对于 帮助 开发 其中 学习 原来 现在 这些 才能 之间 因此 确认 ' +
    '过程 例如 方式 使用 用户 任务 做了 能力 看到 只要 比如 一个 直接 一次 公司 常见 对象 多个 实际 体验 另外 必须 自动 ' +
    'with this that have from what when were which about your using into people their more than will they only ' +
    'would should other there these where could some make first like just every after also agent agents technical social media model research'
  ).split(' '),
)
const tokenizer = new Intl.Segmenter('zh-CN', { granularity: 'word' })
function words(text) {
  const phrases = new Set()
  let previous = ''
  const content = text.replace(/https?:\/\/\S+/g, ' ').replace(/\b[a-z0-9]+(?:[-_][a-z0-9]+){2,}\b/g, ' ')
  for (const part of tokenizer.segment(content.slice(0, 480))) {
    const w = part.segment
    if (!part.isWordLike || stop.has(w) || !/^(?:[\p{Script=Han}]{2,16}|[a-z][a-z0-9]{3,28})$/u.test(w)) {
      previous = ''
      continue
    }
    if (previous) phrases.add(previous + w)
    phrases.add(w)
    previous = w
  }
  return [...phrases].sort((a, b) => b.length - a.length).slice(0, 48)
}

function collectMatches(text, texts, research, pin, same) {
  const tokens = words(text)
  if (!tokens.length) return Promise.resolve([])
  const re = new RegExp(tokens.map((w) => (/^[a-z]/.test(w) ? '\\b' + w + '\\b' : w)).join('|'), 'gu')
  return rank()
  async function rank() {
    const frequency = new Map()
    const rows = []
    function add(row, value) {
      const matches = value.match(re)
      if (!matches) return
      const hits = [...new Set(matches)]
      for (const w of hits) frequency.set(w, (frequency.get(w) || 0) + 1)
      if (hits.length >= 2 || hits[0].length >= 4) rows.push({ row, value, hits })
    }
    let start = performance.now()
    for (const r of texts) {
      if (performance.now() - start > 10) {
        await yieldWorker()
        start = performance.now()
      }
      if (!relevant(pin.kind, r.kind) || same.has(r.id) || (pin.space === 'read' && pin.id === r.id)) continue
      add(r, r.text)
    }
    for (const r of research) add(r, lower(r.title))
    const possible = []
    for (const { row, hits, value } of rows) {
      // Require a distinctive phrase or several independently shared terms.
      const rare = hits.filter((w) => frequency.get(w) <= 80)
      const strong = rare.some((w) => (/^[a-z]/.test(w) ? w.length >= 5 : w.length >= 4))
      if (!strong && (rare.length < 2 || hits.length < 3)) continue
      const actual = new Set(words(value))
      const matched = hits.filter((w) => actual.has(w)).sort((a, b) => frequency.get(a) - frequency.get(b))
      if (
        !matched.some((w) => rare.includes(w) && w.length >= (/^[a-z]/.test(w) ? 5 : 4)) &&
        (matched.length < 3 || matched.filter((w) => rare.includes(w)).length < 2)
      )
        continue
      const score = matched.reduce((n, w) => n + Math.min(6, w.length) / Math.log2(2 + frequency.get(w)), 0)
      possible.push({
        score,
        reason: '文字相近 · ' + matched.slice(0, 3).join('、'),
        space: row.space || 'read',
        id: row.id,
        kind: row.kind,
        version: row.version,
      })
    }
    return possible.sort((a, b) => b.score - a.score)
  }
}

const topics = new Set(['topic', 'story', 'innovation', 'new', 'fresh'])
function relevant(from, to) {
  if (from === to) return false
  if (cards.has(to)) {
    if (to === 'opinion') return ['quote', 'voice', 'finding', 'discovery'].includes(from)
    return ['opportunity', 'need', 'product', 'tech', 'case'].includes(from)
  }
  if (cards.has(from))
    return ['opportunity', 'need', 'product', 'quote', 'topic', 'voice', 'trend'].includes(to)
  if (from === 'note')
    return (
      topics.has(to) || ['quote', 'voice', 'opportunity', 'need', 'future', 'judgment', 'trend'].includes(to)
    )
  if (from === 'finding' || from === 'discovery')
    return ['trend', 'future', 'judgment', 'review', 'topic', 'need', 'opportunity'].includes(to)
  if (topics.has(from)) return !topics.has(to)
  return true
}

async function namedMentions(row, texts, research) {
  const names = [row.title, ...(Array.isArray(row.aliases) ? row.aliases : [])]
    .filter((s) => typeof s === 'string' && s.length <= 80)
    .map((v) => lower(v.trim()))
    .filter((s) => /\p{Script=Han}{2}/u.test(s) || /[a-z]{3}/.test(s))
    .slice(0, 6)
  if (!names.length) return []
  const hits = []
  let start = performance.now()
  for (const r of [...research, ...texts]) {
    if (performance.now() - start > 10) {
      await yieldWorker()
      start = performance.now()
    }
    const value = r.text || lower(r.title)
    const name = names.find((n) => {
      const at = value.indexOf(n)
      if (at === -1) return false
      return (
        !(/[a-z0-9]/.test(n[0]) && /[a-z0-9]/.test(value[at - 1] || '')) &&
        !(/[a-z0-9]/.test(n.at(-1)) && /[a-z0-9]/.test(value[at + n.length] || ''))
      )
    })
    if (name)
      hits.push({
        space: r.space || 'read',
        id: r.id,
        kind: r.kind,
        version: r.version,
        day: r.day,
        headline: value.indexOf(name) < (r.titleLength ?? value.length),
        reason: '出现同名文字 · ' + name + ' · 身份待核',
      })
  }
  return hits.sort(
    (a, b) => Number(b.headline) - Number(a.headline) || (b.day || '').localeCompare(a.day || ''),
  )
}
export async function matchTextAndUrls(entry, revision, research) {
  const { pin, row } = entry
  const { addresses, passages, texts } = await indexFor(revision)
  const same = lookupKeys(
    addresses,
    [...urls(row.data?.blocks)].filter((url) => sanitizeExternalUrl(url)),
    pin.id,
  )
  const quotes = pin.space === 'read' ? lookupKeys(passages, excerpts(row, row.data), pin.id) : new Set()
  if (pin.space === 'entity') return { same, quotes, possible: await namedMentions(row, texts, research) }
  const focus =
    pin.space === 'read'
      ? body(row, row.data)
      : lower([pin.title, row.statement, row.analysis?.what, row.originalQuestion].filter(Boolean).join(' '))
  return { same, quotes, possible: await collectMatches(focus, texts, research, pin, same) }
}
