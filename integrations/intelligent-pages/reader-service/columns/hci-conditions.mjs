// Adapted from IntelligentOS-APP/hci/conditions.js (MIT).
import { catalogDatabase, catalogId } from './hci-links.mjs'
import { createData } from './world/data.mjs'
import { createStore } from './world/store.mjs'

export function paperConditions(library, atlas, doi) {
  const db = catalogDatabase(library)
  const id = catalogId(atlas, db, doi)
  if (!id) return null
  const warnings = []
  const pending = db.prepare(
    'SELECT source_kind kind,item FROM paper_future_items WHERE paper_id=? ORDER BY source_kind,source_index',
  ).all(id)
  const caps = []
  const tests = []
  try {
    const ids = new Set(db.prepare(
      'SELECT DISTINCT capability_id id FROM future_capability_links WHERE paper_id=?',
    ).all(id).map((r) => r.id))
    const criteria = new Set(db.prepare(
      "SELECT DISTINCT criterion_id id FROM premise_links WHERE paper_id=? AND status='linked'",
    ).all(id).map((r) => r.id))
    // 只展示已有能力与明确关联的判据。没有测量时不会推断为已实现。
    if (ids.size || criteria.size) {
      const info = createData(createStore(library.forSource('knowledge'))).research('')
      for (const gap of info.gaps) {
        if (ids.has(gap.id)) caps.push({
          id: gap.id, name: gap.name, measurements: info.series.filter((s) => s.cap === gap.id).length,
        })
      }
      for (const test of info.requirements) {
        if (criteria.has(test.id)) tests.push({ id: test.id, title: test.title })
      }
    }
  } catch {
    warnings.push('世界状态技术观测暂时不可用，仅列出已核对的论文条件。')
  }
  return pending.length || tests.length || caps.length || warnings.length
    ? { items: pending.length, pending: pending.slice(0, 6), tests, caps, warnings }
    : null
}
