import { catalogIds, normalDoi, uniqueAtlasDois } from '../hci-links.mjs'

const papersFile = 'reports/v7-library/db/catalog.sqlite'

// A legacy single-root reader knows only its own knowledge folder. In a linked
// reader an explicit null is authoritative, even when the main root looks similar.
export function knowledgeSource(host) {
  return typeof host.forSource === 'function' ? host.forSource('knowledge') : host
}

function verifiedLinks(host, knowledge) {
  if (!host.forSource) return () => false
  try {
    const atlas = uniqueAtlasDois(host)
    if (atlas.size) {
      const catalog = catalogIds(knowledge.database(papersFile))
      return ({ doi, id }) => {
        const key = normalDoi(doi)
        const paper = catalog.get(key)
        return !!paper && (!id || id === paper) && atlas.has(key)
      }
    }
  } catch { /* The research report and original references remain readable. */ }
  return () => false
}

export function linkPapers(host, knowledge, papers) {
  if (!papers.length) return
  const verified = verifiedLinks(host, knowledge)
  for (const paper of papers) paper.hci = verified(paper)
}

// Hardware file stems are catalog keys, never paths or inferred DOIs. A
// non-unique stem cannot identify the article behind a particular component.
export function linkDevice(host, knowledge, device) {
  const references = device.parts.flatMap(p => [...p.papers, ...p.issues])
  const stems = [...new Set(references.map(p => p.file_stem).filter(Boolean))]
  if (!stems.length) return device
  try {
    const catalog = knowledge.database(papersFile)
    if (!catalog) return device
    const papers = catalog.prepare(
      'SELECT file_stem, paper_id AS id, doi FROM papers WHERE file_stem IN (SELECT value FROM json_each(?)) ' +
      'GROUP BY file_stem HAVING count(*)=1',
    ).all(JSON.stringify(stems))
    linkPapers(host, knowledge, papers)
    const byStem = new Map(papers.map(row => [row.file_stem, row]))
    for (const ref of references) {
      const paper = byStem.get(ref.file_stem)
      if (paper?.doi) {
        ref.doi = paper.doi
        ref.hci = paper.hci
      }
    }
  } catch { /* Missing optional catalog: preserve the hardware record as-is. */ }
  return device
}
