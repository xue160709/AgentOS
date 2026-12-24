// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import {createHash} from 'node:crypto'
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
export function readOriginal(root,id,entry) {
  if(!entry)return null
  const {path,sha256,proof}=entry
  const match=body.exec(path)
  const report=id.startsWith('report-')
  const allowed=proof==='body'&&match&&(!match[1]||report)&&sha256.startsWith(match[2])||
    proof==='library'&&report&&(match||news.test(path))||
    proof==='product'&&(id.startsWith('product-')||/^innovation-[a-f0-9]{20}$/.test(id))&&product.test(path)
  if(!allowed)return null
  try{
    const bytes=root.bytes(path, 12*1024*1024)
    if(!bytes)return null
    return digest(bytes)===sha256?bytes.toString('utf8'):null
  }catch{
    return null
  }
}
