import { registeredReport } from '../originals.mjs'
import { iso, today, sha } from '../library.mjs'
import { existsVersion, list, qid, words } from '../publication.mjs'
import { isPrivateRecord, projectQuestion } from '../entry-trace.mjs'
import { asFinding } from './research-model.mjs'
import {
  verifyBoardInsight, verifyBoardQuestion, researchSelection, isRejectedBoardItem,
  parseQuestionCarryState, computeIsCarryOnly,
} from './research-evidence.mjs'

const dir = day => 'runs/pipeline/' + day + '/research/'
const privateId = /^(?:innovation|note|quote|line|echo|excerpt|pair|opp|trail|join|day|digest|review|check|record)-/
const validAt = at => typeof at === 'string' && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/.test(at) &&
  iso(at.slice(0,10)) && Number.isFinite(Date.parse(at))
const usable = day => iso(day) && day <= today()

export function originalHref(library, path, digest, line) {
  if (!path || !Number.isSafeInteger(line) || line < 1) return ''
  const record = registeredReport(library.book(), path, digest)
  return record ? '/original/' + record.id + '?ref=' + sha(path).slice(0,20) + '&sha=' + digest + '&at=' + line + '#line-' + line : ''
}

export function proofSummary(library, { title, group, hash, url, line, quote, availableDate, material }) {
  return { title, group, hash, url, line, quote, availableDate,
    href:originalHref(library,material?.path,material?.sha256,line) }
}

function pendingMatches(item, q, day, stamp) {
  if (!q || day < q.since) return false
  if (item.pending_round != null) return item.pending_round === q.round
  if (q.round === 1) return true
  if (item.isCarried || (item.createdDate && q.roundSince && item.createdDate < q.roundSince)) return false
  if (validAt(stamp) && validAt(q.roundStartedAt)) return Date.parse(stamp) >= Date.parse(q.roundStartedAt)
  return !!q.roundSince && day > q.roundSince
}

function questionLookup(library) {
  const seen = new Map()
  return id => {
    if (!qid.test(id || '')) return null
    if (!seen.has(id)) {
      if (seen.size >= 240) return null
      seen.set(id,projectQuestion(library.json('cortexOS/pending/' + id + '.json'), id))
    }
    return seen.get(id)
  }
}

export function selectionFor(library, day, lookup = questionLookup(library)) {
  if (!usable(day)) return null
  const data = researchSelection(library, day)
  if (!data) return null
  let skipped = data.skipped
  const items = data.items.flatMap(item => {
    const pid = item.pending_id || (qid.test(item.id) ? item.id : '')
    const q = lookup(pid)
    if (privateId.test(item.id) || (pid && !q)) { skipped++; return [] }
    const matched = !pid || pendingMatches(item, q, day, data.createdAt)
    return [{
      ...item, pending_id: pid, pendingMatched: matched, pendingRoundMismatch: !matched,
      pending: matched && q ? {id: q.id, title: q.title, status: q.status, facetStats: q.facetStats} : null,
      sources: item.sources.map(p => proofSummary(library,p)),
    }]
  })
  const pendingLookup = data.pendingLookup.flatMap(item => {
    const q = lookup(item.pending_id)
    if (!q || !['open','partial'].includes(q.status) || !q.expires || q.expires < today() ||
        q.round !== item.round || q.eventVersion !== item.version) return []
    return [{...item, title:q.title, files:item.files.map(p => proofSummary(library,p))}]
  })
  return { ...data, items, pendingLookup, skipped }
}

function readBoard(library, day) {
  const name = dir(day) + 'board.json'
  const receipt = library.json(dir(day) + 'flow-receipt.json', 512 << 10)
  const stage = receipt?.board
  const bytes = library.bytes(name, 8 << 20)
  if (!bytes && (!stage || stage.status === 'zero')) return { message: day + ' 暂无已完成的多学科研究记录。' }
  // This host requires a matching sealed snapshot even for preserved boards.
  if (!bytes || receipt?.date !== day || !['published','preserved_existing'].includes(stage?.status) ||
      (stage.board && stage.board !== name) || sha(bytes) !== stage.board_sha256)
    return { message: '研究板缺少有效回执，或文件与封存版本不符，暂不展示。' }
  let board
  try { board = JSON.parse(bytes.toString('utf8')) } catch { /* malformed snapshot */ }
  if (board?.date !== day || board.complete !== true || isPrivateRecord(board) || isRejectedBoardItem(board))
    return { message: '研究板未完成封存或已退回，暂不展示。' }
  const recovered = stage.recovered_from_interruption || stage.recovered_receipt || stage.recovered_at ||
    words(stage.mode).startsWith('recovered')
  const stamp = stage.published_at ?? (!recovered && stage.status === 'published' ? stage.at : '')
  const publishedAt = (!stage.publish_time_basis || stage.publish_time_basis === 'published') && validAt(stamp) ? stamp : ''
  return {board, mode:words(stage.mode,40), publishedAt, hash:stage.board_sha256}
}

export function boardFor(library, day, includeSelection = false) {
  const output = { rows: [], selection:null, message:'', carryOnly:false, publishedAt:'' }
  if (!usable(day)) return output
  const lookup = questionLookup(library)
  const value = readBoard(library, day)
  const selection = includeSelection || value.board ? selectionFor(library, day, lookup) : null
  if (includeSelection) output.selection = selection
  if (!value.board) return { ...output, message: value.message }
  const stopped = new Set()
  for (const row of selection?.items || []) {
    if (!['paused','stopped','invalid_source'].includes(row.state)) continue
    stopped.add(row.id)
    if (row.pendingMatched && row.pending_id) stopped.add(row.pending_id)
  }
  const memo = new Map(), seen = new Set()
  let blocked = 0
  for (const group of ['insights', 'questions']) {
    const question = group === 'questions'
    list(value.board[group]).slice(0, question ? 100 : 60).forEach((raw, index) => {
      if (!raw || typeof raw !== 'object' || isPrivateRecord(raw) || isRejectedBoardItem(raw) ||
          privateId.test(raw.id) || !words(question ? raw.question : raw.title)) return
      // Older minimal cards contained just a public caption. Preserve the archive
      // link without promoting such a caption to a verified evidence record.
      const archive = !raw.id && !raw.sources && Object.keys(raw).every(key => ['title','question','subject','disciplines'].includes(key))
      const checked = archive ? { item: { ...raw, ...parseQuestionCarryState(raw, day, value.mode), sources: [] } }
        : question ? verifyBoardQuestion(library, raw, day, memo, value.mode) : verifyBoardInsight(library, raw, memo)
      const item = checked.item
      if (!item || (!archive && seen.has(group + ':' + item.id))) { blocked++; return }
      seen.add(group + ':' + item.id)
      const linked = lookup(item.pending_id)
      if (item.pending_id && !linked) { blocked++; return }
      const matched = !!linked && pendingMatches(item, linked, day, value.publishedAt)
      if (question && (stopped.has(item.id) || (matched &&
          (stopped.has(linked.id) || ['paused','stopped','withdrawn'].includes(linked.status))))) return
      const inactive = question && (linked && !matched ? '原轮次已结束'
        : matched && ['answered','negative','closed'].includes(linked.status) ? '已有结论'
        : item.expiredToday || (matched && (linked.status === 'expired' || (linked.expires && linked.expires < today()))) ? '已过观察期' : '')
      const id = 'board-' + day + '-' + (question ? 'obs' : 'ins') + '-' + index
      const row = asFinding({ ...item, id, day, title: question ? item.question : item.title, question:matched ? linked.id : '',
        judgment:existsVersion(item.judgment_version) ? item.judgment : '', signal:item.signal || item.observation })
      const carry = question && (item.isCarried ? '纯延续' : item.hasNewMaterial ? '旧题新材' : item.isNewToday ? '当日新立' : '')
      const extras = [archive && '档案摘要 · 未核原件', item.singlePerspective && '单视角推导', carry, inactive, linked && !matched && '非本轮']
      row.tags.push(...extras.filter(Boolean))
      if (item.evidence_chain?.length) row.sections.push({title:'证据链', text:item.evidence_chain.join('\n')})
      output.rows.push({
        ...row, archived:archive, inactive, disciplines:list(item.disciplines).filter(d => typeof d === 'string'),
        boardId:item.id || id, isCarried:!!item.isCarried, fingerprint:value.hash,
        findings:item.discipline_findings || [], discussion:item.cross_discussion || [],
        proofs:item.sources.map(p => proofSummary(library,p)), pending:matched ? linked.id : '',
        independentFamilies:item.independentFamilies || 0, pending_round:item.pending_round,
        judgment:item.judgment, judgment_version:item.judgment_version,
      })
    })
  }
  output.publishedAt = value.publishedAt
  output.carryOnly = computeIsCarryOnly(output.rows.filter(r => r.id.includes('-ins-')), output.rows.filter(r => r.id.includes('-obs-')), value.mode)
  output.message = [output.carryOnly && '这一期只有跨日延续问题。', blocked && blocked + ' 条记录的原件、出处或归属未能核对，已隐藏。'].filter(Boolean).join(' ')
  return output
}

export function boardDays(library) {
  return library.entries('runs/pipeline').filter(e => e.isDirectory() && usable(e.name) &&
    (library.inspect(dir(e.name) + 'board.json') || library.inspect(dir(e.name) + 'selection.json')))
    .map(e => e.name).sort().reverse()
}

