// Cross-project pins are re-resolved using the current host binding, never a client-supplied path.
import { sha } from '../library.mjs'
import { getAttentionEntity } from './social-attention.mjs'
import { verifiedProblem } from './social-discovery.mjs'
import { findingRecord } from './social-novelty.mjs'

export async function socialRecord(library, target) {
  const missing = {status:'missing'}
  if (!target || typeof target !== 'object') return missing
  const {space,id,version,hash} = target
  if (typeof id !== 'string' || (hash!=null && (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)))) return missing
  const pin = {space,id,kind:space,day:''}
  let row, content, refs = []
  if (space === 'entity' && version == null) {
    const {entity} = await getAttentionEntity(library,{id})
    if (!entity) return missing
    pin.title = entity.title
    pin.group = entity.categoryLabel
    row = {title:entity.title,aliases:entity.aliases,judgment:entity.judgment}
    // 档案是持续更新的资料，不把后续修改的传记内容当作固定引文。
    content = [entity.category,entity.name,entity.title]
  } else if (space === 'finding' && version == null) {
    const item = await findingRecord(library,target.day,id)
    if (!item) return missing
    pin.title = item.row.title
    pin.day = item.row.date
    row = item.row
    refs = item.refs
    content = [row,refs]
  } else if (space === 'discovery') {
    if (version!=null && (!Number.isSafeInteger(version) || version < 1 || version > 99999999)) return missing
    const item = verifiedProblem(library,id,version)
    if (!item) return missing
    pin.day = item.savedAtDisplay.slice(0,10)
    pin.title = item.currentQuestion
    pin.version = item.version
    row = item
    refs = item.evidence.filter(e=>e.verified && e.path && e.actualSha===e.expectedSha)
      .map(e=>({path:e.path,sha256:e.expectedSha}))
    // 后续版本和方向标题的变化不应改写历史版本的身份。
    const {latestVersion,problemLatestVersion,history,directions,raw,...edition} = item
    content = [edition,raw.evidenceRefs]
  } else return missing
  pin.hash = sha(JSON.stringify([space,id,pin.day,pin.version,content]))
  if (hash && hash!==pin.hash) return {status:'changed'}
  return {status:'ok',entry:{pin,refs,row,passages:[]}}
}
