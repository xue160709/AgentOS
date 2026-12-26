// Read-only equivalent of IntelligentOS-APP's status and bound-source queries (MIT).
import { hasTable, iso, safeName, sha } from '../library.mjs'
import { validId, visible } from '../link-records.mjs'
import { isPrivateRecord, projectJudgment } from '../entry-trace.mjs'
import { allowedOriginal } from '../originals.mjs'
import { auditQueries } from './status-audit.mjs'

const array = v => Array.isArray(v) ? v : []
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const grouped = new Set(['当天选读','当天需求卡','当日联读','当日同题','当日未归题清单','周选题单'])
function codeOf(row) {
  if (row.kind === 'judgment') return /^judgment-([a-z0-9][a-z0-9-]{1,63})$/.exec(row.id)?.[1]
  if (row.kind === 'review') {
    const match = /^revision-(\d{4}-\d\d-\d\d)-([a-z0-9][a-z0-9-]{1,63})$/.exec(row.id)
    return match && iso(match[1]) ? match[2] : null
  }
  return row.kind === 'future' && /^future-\d{2,}$/.test(row.id) ? 'F-' + row.id.slice(7) : ''
}
const privateKinds = new Set(['note','quote','opportunity','digest','check','archive','innovation'])
const privatePrefix = /^(?:innovation|note|quote|line|echo|excerpt|pair|opp|trail|join|day|digest|review|check|record)-/
const personal = row => !row || !validId(row.id) || privatePrefix.test(row.id) || privateKinds.has(row.kind) ||
  (row.kind === 'angle' && ['机会追问','联读选题'].includes(row.grp))
const publicRecord = row => row && typeof row === 'object' && !Array.isArray(row) && !isPrivateRecord(row)

// 入口与被引用的目标都要核对。页面编号、类型或业务编号任一冲突即不使用该记录。
function visibleItem(row) {
  if (personal(row)) return false
  let payload
  try { payload = JSON.parse(row.payload || '{}') } catch { return false }
  if (!publicRecord(payload) || (payload.id != null && payload.id !== row.id) ||
      (payload.kind != null && payload.kind !== row.kind)) return false
  if (!['judgment','future','review'].includes(row.kind)) return true
  const code = codeOf(row)
  return !!code && (payload.code == null || payload.code === code)
}
const allowed = (path, kind) => typeof path === 'string' && path.length <= 1024 &&
  path.split('/').every(safeName) && !/(?:^|\/)(?:private|personal|context|weread)(?:\/|$)/i.test(path) && (
    /^(?:raw\/(?:bodies|legacy\/(?:news|readmes|lists)|producthunt|readmes)|wiki\/sources|researchOS\/sources)\/.+\.(?:md|txt|json|jsonl|html?)$/i.test(path) ||
    (kind === 'observation' && /^researchOS\/missions\/[a-z0-9][a-z0-9-]*\/receipts\/[^/]+\.json$/.test(path))
  )
const dateInPath = path => {
  const date = path.match(/20\d\d[-/]\d\d[-/]\d\d/)?.[0].replaceAll('/','-')
  return iso(date) ? date : ''
}
const sourceTitle = (path, text = '') => {
  const heading = text.slice(0,2000).match(/^(?:# |title:\s*"?)([^\n"]+)/m)?.[1]?.trim()
  return (heading || path.split('/').at(-1)).slice(0,160)
}

// 只沿索引中的显式边查找判断。未来方向以唯一文件名与判断的 links.future 精确相等为准。
function judgments(library, db, item) {
  const ids = new Set(), directions = new Set()
  function collect(row) {
    const code = codeOf(row)
    if (code) (row.kind === 'future' ? directions : ids).add(code)
  }
  collect(item)
  // 日期和关键词只提供浏览入口。先过滤关系，再校验唯一目标，避免同号记录混进原件授权。
  const lookup = db.prepare('SELECT id,kind,grp,payload FROM item WHERE id=? LIMIT 2')
  if (hasTable(db,'edge') && db.prepare('PRAGMA table_info(edge)').all().some(x => x.name === 'weight')) {
    const edges = db.prepare("WITH links AS (SELECT b target,reason,weight FROM edge WHERE a=? UNION ALL SELECT a,reason,weight FROM edge WHERE b=?) " +
      "SELECT target,reason,weight FROM links WHERE target GLOB 'judgment-*' OR target GLOB 'future-*' ORDER BY weight DESC,target LIMIT 256").all(item.id,item.id)
    const seen = new Set([item.id])
    for (const edge of edges) {
      const reason = typeof edge.reason === 'string' ? edge.reason.trim() : ''
      if (!reason || reason.startsWith('关键词') || grouped.has(reason) || reason.includes('按日期浏览') ||
          Number(edge.weight) === 10 || !validId(edge.target) || seen.has(edge.target)) continue
      seen.add(edge.target)
      const rows = lookup.all(edge.target)
      if (rows.length === 1 && visibleItem(rows[0])) collect(rows[0])
    }
  }
  if (!ids.size && !directions.size) return []

  const files = new Map()
  if (directions.size) for (const file of library.entries('futureOS')) {
    const code = /^(F-\d{2,})-.+\.md$/.exec(file.name)?.[1]
    if (code && directions.has(code) && file.isFile()) {
      files.set(code, files.has(code) ? null : 'futureOS/' + file.name)
    }
  }
  const futures = new Set()
  for (const [code,path] of files) {
    if (!path) continue
    const body = library.bytes(path,1024*1024)?.toString('utf8')
    if (!body || /^#\s+(F-\d+)\s+.+$/m.exec(body)?.[1] !== code ||
        /^(?:(?:is_)?(?:private|personal):\s*(?:yes|true|1)|(?:privacy|visibility|access):\s*(?:private|personal|restricted))\s*$/mi.test(body) ||
        /<!--\s*personal:/i.test(body)) continue
    futures.add(path)
  }
  if (!ids.size && !futures.size) return []
  const index = new Map()
  const registry = library.json('cortexOS/index.json')
  if (!registry || !publicRecord({...registry,judgments:[]})) return []
  for (const row of array(registry.judgments)) {
    if (!validId(row?.id) || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(row.id)) continue
    index.set(row.id,index.has(row.id) ? null : row)
  }
  const out = []
  let opened = 0
  for (const [id,row] of index) {
    if (!publicRecord(row) || (!ids.has(id) && !(futures.size && row.type === 'future_assumption'))) continue
    if (!Number.isInteger(row.version) || row.version < 1 || row.version > 99999999 || ++opened > 256) continue
    // 方向或历史复查也可能回到一条被标为私密的判断，不能借该路径绕过阅读索引。
    const current = lookup.all('judgment-' + id)
    if (current.length && (current.length !== 1 || current[0].kind !== 'judgment' || !visibleItem(current[0]))) continue
    const doc = library.json('cortexOS/judgments/' + id + '/versions/' + String(row.version).padStart(8,'0') + '.json')
    const r = doc?.record
    // 早期判断只在版本信封中保存编号，正文若另有编号也必须一致。
    if (!projectJudgment(doc,id,row.version,row) || (r.id !== undefined && r.id !== id) ||
        [r.links,r.review].some(x => x != null && !publicRecord(x)) ||
        (!ids.has(id) && !(r.type === 'future_assumption' && futures.has(r.links?.future)))) continue
    const refs = new Map()
    for (const ref of array(r.references)) {
      if (typeof ref?.id === 'string' && ref.id) refs.set(ref.id,refs.has(ref.id) ? null : ref)
    }
    for (const link of array(r.evidence)) {
      const ref = refs.get(link?.ref)
      if (!publicRecord(ref) || !publicRecord(link) || (ref.quote != null && typeof ref.quote !== 'string') ||
          !allowed(ref.path,ref.kind) || !hash(ref.sha256)) continue
      out.push({path:ref.path, sha256:ref.sha256, quote:typeof ref.quote === 'string' ? ref.quote.trim().replace(/\r\n?/g,'\n') : '',
        binding:'judgment', judgment:id, version:row.version, stale:array(r.stale_refs).includes(ref.id)})
    }
  }
  return out
}

export function articleSourceBindings(library,id) {
  if (!validId(id) || privatePrefix.test(id)) return []
  const db = library.book()
  if (!hasTable(db,'item')) return []
  const items = db.prepare('SELECT id,kind,grp,payload FROM item WHERE id=? AND ' + visible + ' LIMIT 2').all(id)
  if (items.length !== 1 || !visibleItem(items[0])) return []
  const byPath = new Map()
  if (hasTable(db,'source') && hasTable(db,'source_file')) {
    const rows = db.prepare('SELECT s.path,f.sha256,f.proof FROM source s JOIN source_file f USING(path) WHERE s.id=? ORDER BY s.path LIMIT 1024').all(id)
    for (const row of rows) {
      if (!allowed(row.path) || !allowedOriginal(id,row)) continue
      byPath.set(row.path, byPath.has(row.path) ? null : {...row,binding:'reader',quote:''})
    }
  }
  for (const ref of judgments(library,db,items[0])) {
    if (!byPath.has(ref.path)) byPath.set(ref.path,ref)
    else if (byPath.get(ref.path)?.sha256 !== ref.sha256) byPath.set(ref.path,null)
  }
  const unique = new Map()
  for (const row of byPath.values()) {
    if (!row) continue
    const key = sha(row.path).slice(0,16)
    unique.set(key,unique.has(key) ? null : {...row,key})
  }
  return [...unique.values()].filter(Boolean)
}

const sourceKey = key => typeof key === 'string' && /^[0-9a-f]{16}$/.test(key)

function verifySource(library,row) {
  if (!row) return null
  const {path,quote,key} = row
  const base = {key,path,date:dateInPath(path),title:sourceTitle(path),expected:row.sha256,sha256:'',binding:row.binding,
    judgment:row.judgment || '',version:row.version || null}
  const raw = library.bytes(path,12*1024*1024)
  if (!raw) return {...base,status:'missing',reason:'本地原件缺失、超出读取上限或路径受限。'}
  base.sha256 = sha(raw)
  // 先核对原始字节，再归一化换行。换入的内容即使包含相同引文，也不能作为原版展示。
  if (base.sha256 !== row.sha256) return {...base,status:'drifted',reason:'原件内容已变动，与引用时的完整文件摘要不一致。'}
  const body = raw.toString('utf8').replace(/\r\n?/g,'\n')
  if (row.stale || (quote && !body.includes(quote))) return {...base,status:'drifted',reason:'引用已标为待重核，或引文与原件不一致。'}
  const cap = 512 * 1024
  const content = raw.length > cap ? raw.subarray(0,cap).toString('utf8').replace(/\r\n?/g,'\n').replace(/\uFFFD$/,'') : body
  return {...base,status:'verified',title:sourceTitle(path,body),content,truncated:raw.length > cap,
    quote:quote && content.includes(quote) ? quote : '',quoteOutside:!!quote && !content.includes(quote)}
}

function innovation(library) {
  const dir='runs/schedule/innovation'
  const day=library.entries(dir).filter(f => f.isFile() && f.name.endsWith('.json'))
    .map(f => f.name.slice(0,-5)).filter(iso).sort().at(-1)
  if (!day) return null
  const item=library.json(dir+'/'+day+'.json')
  if (item?.day !== day) return null
  const n=x=>Number.isSafeInteger(x) && x>=0 ? x : null
  return { day, state:typeof item.state === 'string' ? item.state.slice(0,32) : '',
    count:n(item.count), inputs:n(item.inputs), calls:n(item.calls),
    version:typeof item.version === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/.test(item.version) ? item.version : '' }
}

export function statusQueries(library) {
  return {
    'columnStatus.innovation': () => innovation(library),
    'columnStatus.sources': id => articleSourceBindings(library,id).map(({path,key,binding,judgment,version}) =>
      ({key,title:sourceTitle(path),date:dateInPath(path),binding,judgment:judgment || '',version:version || null})),
    // 展开列表后只核对当前页，未通过时不使用换入文件中的标题。
    'columnStatus.previews': (id,keys) => {
      if (!Array.isArray(keys) || !keys.length || keys.length > 10 || !keys.every(sourceKey) ||
          new Set(keys).size !== keys.length) return []
      const rows = new Map(articleSourceBindings(library,id).map(row => [row.key,row]))
      return keys.flatMap(key => {
        const doc = verifySource(library,rows.get(key))
        return doc ? [{key,title:doc.title,status:doc.status}] : []
      })
    },
    'columnStatus.boundSource': (id,key) => sourceKey(key)
      ? verifySource(library,articleSourceBindings(library,id).find(x => x.key === key)) : null,
    ...auditQueries(library),
  }
}
