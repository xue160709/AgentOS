import { createNavigationCorrector } from "./vocabulary.mjs"

// Produce private drafts only. Keep a little context around short ASR edits.
export function suggest(pairs) {
  if (!Array.isArray(pairs)) throw Error("expected navigation pairs")
  const drafts = new Map(), variants = new Map()
  const normalize = s => Array.from(s.normalize("NFC").replace(/\s+/gu,"").replace(/[。！？?!.,，]+$/u,""))
  const segmenter = new Intl.Segmenter("zh",{granularity:"word"})
  let skipped = 0
  for (const {heard,expected,target} of pairs) {
    if (![heard,expected].every(s => typeof s === "string" && s.length <= 256))
      throw Error("invalid navigation pair")
    const a = normalize(heard), b = normalize(expected)
    let left = 0, right = 0
    const n = Math.min(a.length,b.length)
    while (left < n && a[left] === b[left]) left++
    if (left === n && a.length === b.length) { skipped++; continue }
    while (right < n-left && a.at(-1-right) === b.at(-1-right)) right++
    // Extend the changed span to whole words of the known-good phrase.
    // Subtract only shared context from both strings, including insertions.
    const edges = [0]
    for (const {segment} of segmenter.segment(b.join("")))
      edges.push(edges.at(-1) + Array.from(segment).length)
    let start = edges.findLastIndex(pos=>pos<=left)
    let end = edges.findIndex(pos=>pos>=b.length-right)
    const word = b.slice(edges[start],edges[end]).join("")
    const prefix = b.slice(0,edges[start]).join("")
    // Attach a demonstrative to its noun and a filler to its verb.
    if (/^(?:那|这|第)$/u.test(word) && end+1<edges.length) end++
    if (word==="一下" && start>0) start--
    const length = () => n - edges[start] - (b.length - edges[end])
    if (length() < 2 && /(?:我想|帮我|麻烦|请|带我|想要|可以|能否)$/u.test(prefix) && end+1<edges.length)
      end++
    if (length() < 2 && start>0) start--
    while (length() < 2 && end+1<edges.length) end++
    left = edges[start]
    right = b.length - edges[end]
    const from = a.slice(left,a.length-right).join(""), to = b.slice(left,b.length-right).join("")
    const rule = {from,to,target}
    try { createNavigationCorrector([rule]) } catch { skipped++; continue }
    const key = JSON.stringify(rule)
    if (!drafts.has(key)) drafts.set(key,{...rule,reviewed:false,count:0})
    drafts.get(key).count++
    if (!variants.has(from)) variants.set(from,new Set())
    variants.get(from).add(to)
  }
  return {vocabulary:[...drafts.values()], skipped, conflicts:[...variants].filter(([,v])=>v.size>1).map(([k])=>k)}
}
