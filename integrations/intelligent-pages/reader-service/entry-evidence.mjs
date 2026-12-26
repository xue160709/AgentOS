// 日报中的问题只公开可重查的定位，不外传工作区路径、引文或检索内容。
import { sha } from './library.mjs'
import { list } from './publication.mjs'
import { registeredReport } from './originals.mjs'
import { resolveClaims, verifyEvidenceRef } from './columns/research-evidence.mjs'

export function entryProofs(library) {
  let remaining = 32 * 1024 * 1024, checks = 512
  const memo = new Map(), registrations = new Map()
  const reader = {
    bytes(path, limit) {
      if (remaining <= 0) return null
      const data = library.bytes(path, Math.min(limit,remaining))
      remaining -= data?.length || 0
      return data
    },
  }
  function registration(path, digest) {
    if (typeof path !== 'string' || typeof digest !== 'string') return null
    const key = digest + ':' + path
    if (!registrations.has(key)) registrations.set(key,registeredReport(library.book(),path,digest))
    return registrations.get(key)
  }
  // 计数仍来自档案。未匹配、超限、旧版本和未登记的证据均不提供跳转。
  return (evidence, claims) => {
    const links = []
    function add(proof) {
      if (!proof?.material || !Number.isSafeInteger(proof.line) || proof.line < 1) return
      const {path,sha256} = proof.material
      const row = registration(path,sha256)
      if (row) links.push({id:row.id, ref:sha(path).slice(0,20), sha:sha256, at:String(proof.line)})
    }
    for (const ref of list(evidence)) {
      if (checks < 1 || remaining <= 0) break
      checks--
      if (registration(ref?.path,ref?.sha256)) add(verifyEvidenceRef(reader,ref,memo))
    }
    const keys = list(claims).slice(0,checks)
    checks -= keys.length
    if (keys.length && remaining > 0) resolveClaims(reader,keys).rows.forEach(add)
    return links
  }
}
