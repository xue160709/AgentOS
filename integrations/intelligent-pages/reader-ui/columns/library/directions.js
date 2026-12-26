// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
const escapeRegExp = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const normText = s => String(s || '').replace(/^[>\s]+/gm, '').replace(/\s+/g, '').replace(/[。.]+$/, '')

function dedupExperience(body, lead){
  const text = (body || '').trim()
  const leadNorm = normText(lead)
  if(!text || !leadNorm) return text
  if(normText(text) === leadNorm) return ''
  const parts = text.split(/\n\s*\n/).filter(p => normText(p) !== leadNorm)
  const joined = parts.join('\n\n').trim()
  if(parts.length === 1){
    const leadCore = String(lead || '').trim().replace(/[。.]+$/, '')
    if(leadCore){
      const pat = new RegExp('^' + leadCore.split(/\s+/).map(escapeRegExp).join('\\s+') + '[。.]+[ \\t]*')
      const stripped = joined.replace(pat, '').trim()
      if(stripped !== joined) return stripped
    }
  }
  return joined
}

function cleanStatus(body, difference){
  let text = (body || '').replace(/<!--\s*judgments:start\b[\s\S]*?<!--\s*judgments:end\b[^>]*-->/g, '')
  const diffCore = String(difference || '').trim().replace(/[。.]+$/, '')
  if(diffCore){
    const pat = new RegExp(diffCore.split(/\s+/).map(escapeRegExp).join('\\s+') + '[。.]?', 'g')
    const replaced = text.replace(pat, '')
    if(replaced !== text){
      text = replaced
        .replace(/([。！？；])[ \t]+/g, '$1')
        .replace(/[ \t]+([。！？；])/g, '$1')
        .replace(/([。！？；])\1+/g, '$1')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/^[ \t]+|[ \t]+$/gm, '')
    }
  }
  return text.replace(/\n{3,}/g, '\n\n').trim()
}

export function directionSections(md, {lead, difference} = {}){
  const out = []
  for(const [, name, raw] of (md || '').matchAll(/^## ([^\n]+)\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)){
    if(!/^(什么会改变|future_experience|impossible_moments|定格|近况)/.test(name)) continue
    let body = raw.trim()
    if(name.startsWith('future_experience')) body = dedupExperience(body, lead)
    else if(name.startsWith('近况')) body = cleanStatus(body, difference)
    if(!body) continue
    const title = name.startsWith('future_experience') ? '如果这件事成真'
      : name.startsWith('impossible_moments') ? '现在还做不到的事' : name
    out.push({name, title, body})
  }
  return out
}

export function basisItems(g, links = []){
  const source = g?.basis_items?.length ? g.basis_items : (g?.basis || [])
  const seen = new Set()
  const out = []
  for(const entry of source){
    let ref, code, version, title, id
    if(typeof entry === 'string'){
      ref = entry.trim()
      const at = ref.indexOf('@')
      code = at >= 0 ? ref.slice(0, at) : ref
      version = at >= 0 ? (ref.slice(at + 1) || null) : null
      const hit = (links || []).find(v => v.id === 'judgment-' + code || (v.kind === 'judgment' && v.code === code))
      title = hit?.title || null
      id = hit?.id || null
    }else if(entry && typeof entry === 'object'){
      ref = String(entry.ref || '').trim()
      const at = ref.indexOf('@')
      code = entry.code || (at >= 0 ? ref.slice(0, at) : ref)
      version = entry.version ?? (at >= 0 ? (ref.slice(at + 1) || null) : null)
      title = entry.title || null
      id = entry.id || null
    }else{
      continue
    }
    if(!ref || seen.has(ref)) continue
    seen.add(ref)
    const label = title ? (version ? `${title}（@${version}）` : title) : ref
    out.push({ref, code, version, title, id, label})
  }
  return out
}

export function mergedSources(g){
  const source = g?.merged_items?.length ? g.merged_items : (g?.merged || [])
  const seen = new Set()
  const out = []
  for(const entry of source){
    let code, id, title
    if(typeof entry === 'string'){
      code = entry.trim()
      id = code.startsWith('F-') ? 'future-' + code.slice(2) : null
      title = null
    }else if(entry && typeof entry === 'object'){
      code = String(entry.code || '').trim()
      id = entry.id || null
      title = entry.title || null
    }else{
      continue
    }
    if(!code || seen.has(code)) continue
    seen.add(code)
    out.push({code, id, title, label: title ? `${code} ${title}` : code})
  }
  return out
}

export function directionAssumptions(links = []){
  const seen = new Set()
  const direct = []
  const merged = []
  for(const v of links || []){
    if(v.kind !== 'judgment') continue
    if(v.reason === '登记假设'){
      if(!seen.has(v.id)){ seen.add(v.id); direct.push({...v, source: null}) }
    }else if(v.reason?.startsWith('合并自 ')){
      merged.push({...v, source: v.reason.slice(4)})
    }
  }
  const out = [...direct]
  for(const v of merged){
    if(!seen.has(v.id)){ seen.add(v.id); out.push(v) }
  }
  return out
}
