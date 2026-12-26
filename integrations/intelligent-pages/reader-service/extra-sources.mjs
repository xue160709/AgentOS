// The host and bundled reader use this one list for discovery and snapshot
// requests. No renderer value is ever interpreted as a path or a source role.
export const sourceRoles = Object.freeze(['reader', 'knowledge', 'atlas', 'site'])
export const extraDatabases = Object.freeze([
  'worldOS/library/library.sqlite',
  'Core-Ontology/dist/ontology_unified.sqlite',
  'reports/v7-library/db/catalog.sqlite',
  'db/hci_questions.db',
])
export const readerDatabases = Object.freeze([
  ...extraDatabases,
  'learningOS/personal/weread/阅读站.sqlite',
  'learningOS/personal/weread/选题库/索引.sqlite',
  'runs/schedule/run-stats.sqlite',
  'data/atlas.sqlite',
  'new-hci/data/atlas.sqlite',
  'raw/db/tech/twitter.db', 'raw/db/painpoints/twitter.db',
])

const markers = {
  reader: ['learningOS/personal/weread/阅读站.sqlite'],
  knowledge: ['Core-Ontology/dist/ontology_unified.sqlite', 'World-State/domains.json', 'reports/v7-library/db/catalog.sqlite'],
  atlas: ['data/atlas.sqlite'],
  site: ['db/hci_questions.db'],
}
export function sourceTypes(root, marker) {
  return sourceRoles.filter(role => markers[role].some(path => marker(root, path)))
}

export function hasExtraSource(root, marker) {
  return sourceTypes(root, marker).some(role => role !== 'reader')
}
