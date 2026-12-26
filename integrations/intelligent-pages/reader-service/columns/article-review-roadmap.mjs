import { list, slug } from '../publication.mjs'
import { byVersion, clean, named, plain, unique, versions } from './article-review-common.mjs'

const labels = {
  selected:'已选定', under_test:'验证中', realized:'已实现', revised:'已调整', abandoned:'已放弃',
  candidate:'候选', proposed:'已提出', draft:'草案', active:'进行中', waiting:'等待中', paused:'暂停',
  done:'已完成', completed:'已完成', stopped:'已停止', reopened:'已重开', planned:'待开展',
  executed:'已完成', failed:'未跑通', not_run:'未开展', supported:'支持', refuted:'反驳', unknown:'暂难判定',
  research:'继续研究', experiment:'开展试验', revise:'调整方向', wait:'继续等待', stop:'停止投入',
  open:'待处理', routed:'已交接', in_progress:'处理中', closed:'已关闭', retired:'已停止投入',
  accepted:'已采纳', rejected:'未采纳', withdrawn:'已撤回',
  innovationOS:'能力建设', researchOS:'证据研究', explore:'问题探索', 'seam/experimentOS':'整合试验',
}
const status = code => named(code,labels)
const routes = { capability:'innovationOS', evidence:'researchOS', understanding:'explore', integration:'seam/experimentOS' }
const trim = str => clean(str?.replace(/\*\*|\x60/g,'').trim())
const dirId = /^F-\d{2,}$/

export function directions(scope, selected, linked, available) {
  const inventory = new Map()
  const result = new Map()
  const paths = new Map()
  for (const f of scope.library.entries('futureOS')) {
    const id = /^(F-\d{2,})-.+\.md$/.exec(f.name)?.[1]
    if (!f.isFile() || !id) continue
    inventory.set(id,inventory.has(id) ? null : 'futureOS/' + f.name)
  }
  for (const [id,path] of inventory) if (path) paths.set(path,id)
  const ids = unique([...selected, ...linked.map(path => paths.get(path))])
  for (const id of scope.take(ids,24)) {
    const file = inventory.get(id)
    const body = file && scope.library.bytes(file,1024 * 1024)?.toString('utf8').replace(/\r\n?/g,'\n')
    const heading = body?.match?.(/^#\s+(F-\d+)\s+(.+?)\s*$/m)
    if (!body || heading?.[1] !== id || !clean(heading[2]) ||
      /^(?:(?:is_)?(?:private|personal):\s*(?:yes|true|1)|(?:privacy|visibility|access):\s*(?:private|personal|restricted))\s*$/mi.test(body) ||
      /<!--\s*personal:/i.test(body)) {
      scope.missing.add('部分方向的编号、文件或公开范围无法核对')
      continue
    }
    const sections = body.split(/^## /m).slice(1)
    const section = name => sections.find(s => s.startsWith(name))?.split('\n').slice(1).join('\n').trim() || ''
    const code = body.match(/\*\*状态\*\*\s*\x60([a-z_]+)\x60/)?.[1] || ''
    const lead = section('leading_indicators')
    const weak = lead.match(/削弱[^\n]*?信号\**(?:（[^）\n]*）)?[：:][ \t]*(.*)/)
    const weaken = weak?.[1]?.trim() ? [trim(weak[1])] : weak ?
      [...lead.slice(weak.index + weak[0].length).split('\n\n**')[0].matchAll(/^\s*-\s+(.+)$/gm)].map(m => trim(m[1])) : []
    // Project literal observable / judge_rule pairs only. Never execute or evaluate YAML from the document.
    const criteria = []
    let observable = ''
    for (const line of section('capability_requirement').split('\n')) {
      const field = line.match(/^\s*(?:-\s*)?(observable|judge_rule|id|acceptance_criteria):\s*(.*?)\s*$/)
      if (!field) continue
      const value = clean(field[2].replace(/^['"]|['"]$/g,''))
      if (field[1] === 'observable') observable = value
      else {
        if (field[1] === 'judge_rule' && observable && value) criteria.push(observable + '（' + value + '）')
        observable = ''
      }
    }
    result.set(id,{ id, title:clean(heading[2],220), status:code, status_zh:status(code) || '未登记',
      statement:clean(section('desired_future').match(/statement:\s*"(.+?)"/)?.[1]),
      experiment:trim(section('minimal_experiment').split('\n\n')[0]), criteria:criteria.slice(0,40),
      weaken:weaken.filter(Boolean).slice(0,24), readable:available('future-' + id.slice(2)) })
  }
  return { result, paths, inventory }
}

function current(scope, folder, id) {
  const dir = folder + '/' + id + '/versions'
  const version = versions(scope.library,dir)[0]
  if (!version) return null
  const item = scope.read(dir + '/' + byVersion(version))
  return plain(item) && item.version === version && plain(item.record) &&
    (item.id == null || item.id === id) ? item : null
}

function missionMatches(record, inventory, paths, selected) {
  if (record.links != null && !plain(record.links)) return false
  const assigned = record.links?.future ?? []
  const refs = record.references ?? []
  if (!Array.isArray(assigned) || !Array.isArray(refs) ||
    assigned.some(id => typeof id !== 'string' || !dirId.test(id) || !inventory.get(id))) return false
  const cited = []
  for (const ref of refs) {
    if (!plain(ref) || (ref.path != null && typeof ref.path !== 'string')) return false
    if (!ref.path?.startsWith('futureOS/F-')) continue
    const id = paths.get(ref.path)
    if (!id || (assigned.length && !assigned.includes(id))) return false
    cited.push(id)
  }
  return [...assigned,...cited].some(id => selected.has(id))
}

export function roadmap(scope, {result, inventory, paths}) {
  const missions = [], gaps = [], trials = [], decisions = []
  if (!result.size) return { missions, gaps, trials, decisions }
  for (const d of result.values()) {
    if (d.experiment || d.criteria.length) trials.push({ kind:'future_experiment', id:d.id, version:d.status,
      title:d.id + ' 最小试验与验证判据', protocol:d.experiment, status_zh:d.status_zh, criteria:d.criteria, evaluations:[] })
    if (['revised','abandoned','selected','under_test','realized'].includes(d.status))
      decisions.push({ kind:'direction_status', id:d.id, status_zh:d.status_zh, reason:d.statement, stopped:d.status === 'abandoned' })
  }
  for (const id of scope.files('researchOS/missions',slug,100,true)) {
    const item = current(scope,'researchOS/missions',id)
    const r = item?.record
    if (!r || r.mission_id !== id || !clean(r.question) || !missionMatches(r,inventory,paths,result)) continue
    const v = r.validation || r.experiment
    const next = r.next_action || {}
    if (!plain(next) || (v && !plain(v)) || (r.assessment && !plain(r.assessment))) continue
    const m = { id, version:item.version, status:clean(r.status,48), status_zh:status(r.status), question:clean(r.question),
      result:clean(r.assessment?.after), waiting_for:clean(next.waiting_for),
      wake_conditions:list(next.wake_conditions).filter(plain).map(c => clean(c.text)).filter(Boolean).slice(0,24),
      next_kind:clean(next.kind,48), next_kind_zh:status(next.kind), next_reason:clean(next.reason) }
    missions.push(m)
    if (v) trials.push({ kind:'mission_validation', id, version:item.version, title:'研究验证 · ' + m.question,
      protocol:clean(v.protocol,2400), status_zh:status(v.status),
      criteria:list(v.criteria).filter(plain).map(c => clean(c.rule)).filter(Boolean).slice(0,40),
      evaluations:list(v.evaluations).filter(plain).slice(0,40).map(e => ({
        criterion:clean(e.criterion_id), outcome:status(e.outcome), result:clean(e.result),
      })) })
    if (next.kind || r.status === 'stopped') decisions.push({ kind:'mission_decision', id:id + ' 第 ' + item.version + ' 版',
      status_zh:m.next_kind_zh || m.status_zh, reason:m.next_reason || m.waiting_for || m.result,
      stopped:next.kind === 'stop' || r.status === 'stopped' })
  }
  for (const id of scope.files('researchOS/objects/gap',slug,100,true)) {
    const item = current(scope,'researchOS/objects/gap',id)
    const g = item?.record
    if (!g || item.id !== id || !clean(g.statement) ||
        !list(g.blocked_refs).some(ref => typeof ref === 'string' && ref.startsWith('future:') && result.has(ref.slice(7)))) continue
    const reason = clean(g.status === 'retired' ? g.retire_reason : g.status === 'closed' ? g.closure_review : g.unknown_reason)
    const row = { id, version:item.version, statement:clean(g.statement), status:clean(g.status,48), status_zh:status(g.status),
      reason, route_zh:status(g.route || routes[g.gap_type]) || '待安排' }
    gaps.push(row)
    if (['retired','closed'].includes(g.status)) decisions.push({ kind:'gap_decision', id:row.statement, status_zh:row.status_zh,
      reason, stopped:g.status === 'retired' })
  }
  const suggestions = scope.read('futureOS/suggestions.json')
  if (plain(suggestions)) for (const s of scope.take(list(suggestions.suggestions).filter(s => plain(s) && result.has(s.future)),60)) {
    decisions.push({ kind:'future_suggestion', id:clean(s.summary || s.id), status:clean(s.status,40),
      status_zh:s.status === 'open' ? '待你决定' : status(s.status), reason:clean(s.note || s.why),
      stopped:['rejected','withdrawn'].includes(s.status) })
  }
  return { missions, gaps, trials, decisions }
}

