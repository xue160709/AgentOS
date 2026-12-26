// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import {createHash} from 'node:crypto'
import { hasTable } from './library.mjs'
import { visible } from './link-records.mjs'
const digest=value=>createHash('sha256').update(value).digest('hex')
const body=/^raw\/bodies\/(legacy-agentos\/)?\d{4}-\d\d-\d\d\/[a-f0-9]{16}-([a-f0-9]{16})\.md$/
const news=/^raw\/legacy\/news\/\d{4}\/\d\d\/\d\d\/[^/\\\x00-\x1f]+\.md$/
const product=/^raw\/producthunt\/\d{4}-\d\d-\d\d\/[A-Za-z0-9._-]+\.md$/

export function selectedOriginal(id,entries,{n,ref}) {
  if(id.startsWith('report-')||ref!==undefined){
    if(n!==undefined||typeof ref!=='string'||!/^[a-f0-9]{20}$/.test(ref))return null
    const hits=entries.filter(row=>digest(row.path).slice(0,20)===ref)
    return hits.length===1?hits[0]:null
  }
  if(n!==undefined&&(typeof n!=='string'||!/^\d+$/.test(n)))return null
  return entries[Number(n??0)]
}

// The request only selects an entry in this item's registry. Check the path,
// permitted source family and all 256 bits again, even when opening a cached link.
export function allowedOriginal(id,entry) {
  if(typeof id!=='string'||!entry||typeof entry.path!=='string'||
     typeof entry.sha256!=='string'||!/^[a-f0-9]{64}$/.test(entry.sha256))return false
  const {path,sha256,proof}=entry
  const match=body.exec(path)
  const report=id.startsWith('report-')
  const allowed=proof==='body'&&match&&(!match[1]||report)&&sha256.startsWith(match[2])||
    proof==='library'&&report&&(match||news.test(path))||
    proof==='product'&&(id.startsWith('product-')||/^innovation-[a-f0-9]{20}$/.test(id))&&product.test(path)
  return Boolean(allowed)
}

export function readOriginal(root,id,entry) {
  if(!allowedOriginal(id,entry))return null
  const {path,sha256}=entry
  try{
    const bytes=root.bytes(path, 12*1024*1024)
    if(!bytes)return null
    return digest(bytes)===sha256?bytes.toString('utf8'):null
  }catch{
    return null
  }
}

// 同一原件可被多期引用。只在可读的报告中选最近一期，实际读取时仍须复核完整摘要。
export function registeredReport(db, path, sha256) {
  if (typeof path !== 'string' || path.length > 1024 || typeof sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(sha256) || !['source','source_file','item'].every(name => hasTable(db,name))) return null
  const rows = db.prepare(`SELECT i.id, f.path, f.sha256, f.proof FROM source_file f
    JOIN source s USING(path) JOIN item i ON i.id=s.id
    WHERE f.path=? AND f.sha256=? AND f.proof IN ('body','library') AND i.kind='report' AND ${visible}
    ORDER BY i.day DESC,i.id`)
  for (const row of rows.iterate(path,sha256)) {
    if (/^report-[a-f0-9]{20}$/.test(row.id) && allowedOriginal(row.id,row)) return row
  }
  return null
}
