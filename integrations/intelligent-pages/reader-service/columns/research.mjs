import { visible, validId } from '../link-records.mjs'
import { hasTable, iso, sha, today } from '../library.mjs'
import { existsVersion, list, qid, slug, words } from '../publication.mjs'
import { isPrivateRecord, projectJudgment, projectQuestion } from '../entry-trace.mjs'
import { asQuestion, asJudgment, asMission } from './research-model.mjs'
import { todayQueries } from './research-today.mjs'
import { boardDays, boardFor, selectionFor } from './research-board.mjs'
import { history, feedback, participation } from './research-activity.mjs'
import { claimLinks, judgmentDetail, ledgerFilters, localDay, missionDetail, questionDetail } from './research-detail.mjs'
import { verifyEvidenceRef } from './research-evidence.mjs'

const valid = (pattern, id) => typeof id === 'string' && pattern.test(id)
const versionName = n => String(n).padStart(8, '0') + '.json'
const questionDay = id => id.slice(2, 6) + '-' + id.slice(6, 8) + '-' + id.slice(8, 10)
const publicRow = ({ id, title, day, status, description, href, tags, version, links, inactive, boardId, round, choiceVersion }) =>
  ({ id, title, day, status, description, href, tags, version, links, inactive, boardId, round, choiceVersion })

export function researchColumnQueries(library) {
  const names = (dir, folders = false) => library.entries(dir).filter(e => folders ? e.isDirectory() : e.isFile()).map(e => e.name)
  const questionIds = () => names('cortexOS/pending').filter(n => n.endsWith('.json'))
    .map(n => n.slice(0,-5)).filter(id => qid.test(id) && iso(questionDay(id)))
    .sort((a,b) => b.localeCompare(a, 'en', { numeric: true }))
  const readQuestion = (id, pending = false, full = false, sourceFilter = null) => {
    if (!valid(qid, id) || !iso(questionDay(id))) return null
    const raw = library.json('cortexOS/pending/' + id + '.json')
    const q = projectQuestion(raw, id)
    if (!q || (pending && (!['open','partial'].includes(q.status) || (q.expires && q.expires < today())))) return null
    if (sourceFilter && !raw.events.some(e => !isPrivateRecord(e) && list(e?.evidence).some(sourceFilter))) return null
    const scopes = [q.status]
    if (['open','partial'].includes(q.status)) scopes.push('live')
    if (['paused','closed'].includes(q.status)) scopes.push('stopped')
    if (q.events.some(e => e.evidenceCount || e.sources)) scopes.push('sources')
    if (q.expires && q.expires < today()) scopes.push('expired')
    const result = { ...asQuestion(q), scopes, round:q.round, choiceVersion:'r' + q.round + '-e' + q.eventVersion }
    if (q.facetStats.total) result.tags.push('未解 ' + q.facetStats.unresolved + '/' + q.facetStats.total)
    if (q.hasBackfill) result.tags.push('有补漏记录')
    if (q.expires && q.expires < today() && scopes.includes('live')) result.tags.push('观察期已过')
    if (full) Object.assign(result,questionDetail(library,raw,q))
    return result
  }
  function judgments() {
    const index = library.json('cortexOS/index.json')
    if (!index || isPrivateRecord(index)) return []
    const unique = new Map()
    for (const row of list(index.judgments)) {
      if (!valid(slug,row?.id)) continue
      unique.set(row.id, unique.has(row.id) ? null : row)
    }
    return [...unique.values()].filter(j => j && existsVersion(j.version) && !isPrivateRecord(j))
  }
  // Limit extra lookups for same-day revision chains without changing the
  // meaning of the pinned prior version shown on the individual detail page.
  let earlierReviews = 120
  function loadVersion(folder, id, requested, index, full, sourceFilter = null, compare = false) {
    const dir = folder + '/' + id + '/versions'
    const available = () => names(dir).filter(n => /^\d{8}\.json$/.test(n))
      .map(n => Number(n.slice(0,8))).filter(existsVersion).sort((a,b) => b-a)
    const current = index ? index.version : available()[0]
    if (requested != null && !(existsVersion(requested) || valid(/^[1-9]\d{0,7}$/,requested))) return null
    const version = requested == null ? current : Number(requested)
    if (!existsVersion(current) || !existsVersion(version) || version > current) return null
    const fingerprints = new Map()
    const project = n => {
      const value = library.json(dir + '/' + versionName(n))
      if (index) {
        const row = projectJudgment(value, id, n, n === current ? index : undefined)
        if (!row) return null
        const r = value.record
        if (sourceFilter && !list(r.references).some(sourceFilter)) return null
        if (compare || full) {
          // Compare the complete published fields, including changes to evidence
          // omitted by a truncated card. Only the field labels leave the worker.
          fingerprints.set(n, new Map(Object.entries(r).map(([key,value]) => [key,sha(JSON.stringify(value))])))
        }
        const scopes = [row.record.revision.outcome || (n === 1 ? 'registered' : '')]
        const result = { ...asJudgment(row), version:n, savedAt:row.saved_at, day:localDay(row.saved_at), scopes,
          ...claimLinks(r), baseVersion:row.base_version }
        result.href += '?v=' + n
        if (full && n === version) result.roles = judgmentDetail(library,r)
        return result
      }
      if (value?.version !== n || value.record?.mission_id !== id || !words(value.record.question) ||
          isPrivateRecord(value) || isPrivateRecord(value.record)) return null
      const r = value.record
      if ([r.validation, r.assessment, r.next_action].some(isPrivateRecord)) return null
      const savedAt = words(value.saved_at || r.validation?.started_at, 80)
      const result = { ...asMission({ ...value, id, saved_at:savedAt,
        record: { ...r, validation: { ...r.validation, criteria: list(r.validation?.criteria).filter(x => !isPrivateRecord(x)),
          evaluations: list(r.validation?.evaluations).filter(x => !isPrivateRecord(x)) } } }),
        version:n, savedAt, day:localDay(savedAt) }
      result.href += '?v=' + n
      result.links = result.links.filter(link => qid.test(link.href.slice('/research/'.length)))
      if (full && n === version) result.validation = missionDetail(r)
      return result
    }
    if (version !== current && !project(current)) return null
    const row = project(version)
    if (!row) return null
    if (index && (full || compare)) {
      let baseline = row.baseVersion > 0 && row.baseVersion < version ? project(row.baseVersion) : null
      while (compare && earlierReviews > 0 && baseline && baseline.day === row.day && baseline.baseVersion > 0 &&
          baseline.baseVersion < baseline.version) {
        earlierReviews--
        const prior = project(baseline.baseVersion)
        if (!prior) break
        baseline = prior
      }
      if (!baseline) {
        row.scopes.push('material')
        if (version !== 1) row.tags.push('基线缺失')
      } else {
        const labels = {statement:'主张',headline:'标题',scope:'范围',references:'材料',evidence:'证据权重',
          alternatives:'其他解释',uncertainty:'不确定性',limits:'限制',counter_conditions:'反证条件',
          support_conditions:'支持条件',lifecycle:'状态',impact:'影响',outlook:'预期',links:'关联'}
        const before = fingerprints.get(baseline.version), after = fingerprints.get(version)
        const keys = [...new Set([...before.keys(),...after.keys()])].filter(key => before.get(key) !== after.get(key))
          .filter(key => key !== 'revision' && key !== 'review')
        const fields = [...new Set(keys.map(key => Object.hasOwn(labels,key) ? labels[key] : '其他内容'))]
        if (fields.length) row.scopes.push('material')
        row.tags.push(fields.length ? '更新 · ' + fields.join('、') : '仅复核记录')
        if (full) row.comparison = {
          version:baseline.version,title:baseline.title,href:baseline.href,fields,sections:baseline.sections,
        }
      }
    }
    if (!full) return row
    const versions = available().filter(n => n <= current).slice(0,100).flatMap(n => {
      const item = n === version ? row : project(n)
      return item ? [{version:n, at:item.savedAt, day:item.day, title:'第 ' + n + ' 版' + (n === current ? ' · 最新' : ''),
        href:item.href, summary:item.title}] : []
    })
    return { ...row, versions, current }
  }
  const judgment = (index, version, full, sourceFilter, compare = false) => loadVersion('cortexOS/judgments',index.id,version,index,full,sourceFilter,compare)
  const mission = (id, version, full) => loadVersion('researchOS/missions',id,version,null,full)
  const board = day => boardFor(library, day).rows

  function detail(id, options) {
    if (typeof id !== 'string' || (options && Object.hasOwn(options,'entry'))) return null
    if (qid.test(id)) return readQuestion(id,false,true)
    const date = /^board-(\d{4}-\d\d-\d\d)-(?:obs|ins)-\d+$/.exec(id)?.[1]
    if (date) return board(date).find(item => item.id === id) ?? null
    if (id.startsWith('mission-') && slug.test(id.slice(8))) {
      const found = mission(id.slice(8),options?.v,true)
      if (!found || found.current !== found.version) return found
      for (const entry of judgments().slice(0,300)) {
        const row = judgment(entry)
        if (row?.links.some(link => link.href === '/research/' + id))
          found.links.push({title:'关联判断 · ' + row.title,href:row.href})
      }
      return found
    }
    if (!id.startsWith('judgment-')) return null
    const index = judgments().find(j => j.id === id.slice(9))
    return index ? judgment(index, options?.v, true) : null
  }

  const todayHandlers = todayQueries(library, board, () => judgments().slice(0,300).map(j => judgment(j,null,false)).filter(Boolean))

  async function highlights(day) {
    if (!iso(day) || day > today()) return []
    // The calendar intentionally scans many dates. Today needs only a single
    // issue, so leave room in this batch for the board and delivery evidence.
    const raw = library.json('runs/novelty/daily/' + day + '.json',512 << 10)
    if (raw?.date !== day || !Array.isArray(raw.items) || raw.items.length > 8 || isPrivateRecord(raw)) return []
    const { findingRecord } = await import('./social-novelty.mjs')
    const rows = []
    for (const item of raw.items) {
      if (isPrivateRecord(item)) continue
      const checked = await findingRecord(library,day,item?.topic_id)
      if (!checked || checked.row.date !== day) continue
      const {topic_id,title,date,domain,relLabel,analysis,evidenceSummary} = checked.row
      rows.push({topic_id,title,date,domain,relLabel,analysis,evidenceSummary})
    }
    return rows
  }

  function mapStory(day, story) {
    if (!iso(day) || day > today() || typeof story !== 'string' || !story) return null
    const entry = todayHandlers['columnResearch.today.edition'](day).stories.find(row => row.id === story)
    if (!entry || entry.blocked || entry.verificationState === 'mismatch' || entry.judgment.status === 'restricted') return null
    const refs = entry.sources.filter(s => s.status === 'verified' && s.quoteMatched === true)
      .map(s => ({path:s.verifiedPath,sha256:s.actualHash}))
    return { title:entry.title, summary:entry.lead, ...related(refs), href:'/today?day=' + day + '&story=' + encodeURIComponent(story) }
  }

  async function mapSignal(day, signal) {
    if (!iso(day) || day > today() || !valid(slug,signal)) return null
    const { findingRecord } = await import('./social-novelty.mjs')
    const item = await findingRecord(library,day,signal)
    if (!item || item.row.topic_id !== signal || item.row.date !== day) return null
    return { title:words(item.row.title), summary:words(item.row.analysis?.whats_new || item.row.analysis?.what),
      ...related(item.refs), href:'/novelty?day=' + day + '&topic=' + encodeURIComponent(signal) }
  }

  function mapItem(id) {
    if (!validId(id) || /^(?:innovation|note|quote|line|echo|excerpt|pair|opp|trail|join|day|digest|review|check|record)-/.test(id)) return null
    const db = library.book()
    if (!['item','source','source_file'].every(name => hasTable(db,name))) return null
    const row = db.prepare("SELECT title,kind FROM item WHERE id=? AND " + visible).get(id)
    if (!row || ['note','quote','digest','review','check','archive','innovation'].includes(row.kind)) return null
    const refs = db.prepare('SELECT s.path, f.sha256 FROM source s JOIN source_file f USING(path) WHERE s.id=? ORDER BY s.path LIMIT 240').all(id)
    return { title:words(row.title), summary:'', ...related(refs), href:'/read/' + id }
  }

  function related(items) {
    const refs = new Set(items.filter(r => typeof r.path === 'string' && valid(/^[a-f0-9]{64}$/,r.sha256))
      .map(ref => JSON.stringify([ref.path,ref.sha256])))
    const memo = new Map()
    const match = ref => refs.has(JSON.stringify([ref?.path,ref?.sha256])) && !!verifyEvidenceRef(library,ref,memo)
    const rows = refs.size ? [
      ...questionIds().slice(0,240).map(id => readQuestion(id,false,false,match)),
      ...judgments().slice(0,300).map(j => judgment(j,null,false,match)),
    ].filter(Boolean).map(publicRow) : []
    return { count:refs.size, rows }
  }

  function researchList(view, options) {
    let rows = [], days = [], day = iso(options?.day) && options.day <= today() ? options.day : '', message = ''
    let selection = null
    if (view === 'questions' || view === 'map') {
      const ids = questionIds()
      days = [...new Set(ids.map(questionDay))]
      if (iso(options?.from)) day = options.from
      const matches = day ? ids.filter(id => questionDay(id) === day) : ids
      if (matches.length > 240) message = '显示最近 240 个问题，可选择提出日期查看历史。'
      rows = matches.slice(0,240).map(id => readQuestion(id)).filter(Boolean)
    }
    if (view === 'changes' || view === 'map') {
      const all = judgments().slice(0,300).map(j => judgment(j,null,false,null,view === 'changes')).filter(Boolean)
      if (view === 'changes') days = [...new Set(all.map(r => r.day))].sort().reverse()
      rows.push(...all.filter(r => (view === 'map' || !day || r.day === day) &&
        (!valid(/^future-\d+$/,options?.direction) || r.direction === options.direction)))
    }
    if (view === 'missions' || view === 'map') {
      rows.push(...names('researchOS/missions',true).filter(n => slug.test(n))
        .slice(0,100).map(id => mission(id)).filter(Boolean))
    }
    if (view === 'board') {
      days = boardDays(library)
      let result
      if (day) result = boardFor(library,day,true)
      else {
        for (const d of days.slice(0,8)) {
          const candidate = boardFor(library,d,true)
          if (!result || (candidate.rows.length && !result.rows.length)) { day=d; result=candidate }
          if (candidate.rows.length && !candidate.carryOnly) { day=d; result=candidate; break }
        }
      }
      rows = result?.rows || []
      selection = result?.selection || null
      message = [options?.day && options.day !== day && '指定日期不可用，已回到最近可读记录。',
        !options?.day && day && day < today() && '当前展示 ' + day + ' 的记录。', result?.message].filter(Boolean).join(' ')
    } else rows.sort((a,b) => b.day.localeCompare(a.day))
    const filters = [...new Set(rows.map(r => r.status).filter(Boolean))]
    const disciplines = [...new Set(rows.flatMap(row => row.disciplines || []))]
    const q = words(options?.q, 200).toLowerCase()
    const pool = rows.filter(r => (!options?.status || r.status === options.status) &&
      (!iso(options?.updated) || r.day === options.updated) &&
      (!options?.discipline || r.disciplines?.includes(options.discipline)) &&
      (!q || [r.title,r.description,r.id,...r.tags,...r.sections.map(s => s.text)].join(' ').toLowerCase().includes(q)))
    const scopes = ledgerFilters(view,pool)
    const filtered = pool.filter(r => !options?.scope || r.scopes?.includes(options.scope))
    const size = view === 'map' ? 700 : view === 'board' ? 160 : 15
    const pages = Math.max(1,Math.ceil(filtered.length / size))
    const page = Math.min(pages,Math.max(1,parseInt(options?.page,10) || 1))
    return { rows:filtered.slice((page - 1) * size,page * size).map(publicRow),
      total:filtered.length,page,pages,days,day,message,filters,scopes,disciplines,selection }
  }
  return {
    ...todayHandlers,
    'columnResearch.list': researchList,
    'columnResearch.detail': detail,
    'columnResearch.history': () => history(library),
    'columnResearch.feedback': event => feedback(library,event,detail),
    'columnResearch.selection': day => selectionFor(library,day),
    'columnResearch.participation': id => participation(library,id),
    'columnResearch.mapSignal': mapSignal,
    'columnResearch.mapItem': mapItem,
    'columnResearch.mapStory': mapStory,
    'columnResearch.highlights': highlights,
    'columnResearch.suggestions': () => questionIds().slice(0,80).map(id => readQuestion(id,true))
      .filter(Boolean).slice(0,3).map(publicRow),
  }
}

