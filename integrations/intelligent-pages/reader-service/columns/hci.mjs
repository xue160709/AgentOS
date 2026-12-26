// Adapted from IntelligentOS-APP/hci. Each query resolves only host-authorized sources.
import { hasTable as tableExists } from '../library.mjs'
import { atlasDatabase, enrichPaper, isLens, refKey } from './hci-links.mjs'
import { conceptResearch, firstHand, highlights, observations } from './hci-observations.mjs'
import { readerMatches, studyMatches } from './hci-matches.mjs'
import { paperConditions } from './hci-conditions.mjs'
import { parseJson, studyDetails } from './hci-study.mjs'
export { ontologyMatches, uniqueAtlasDois } from './hci-links.mjs'
export { studyDetails, findingAt } from './hci-study.mjs'

const REQUIRED_TABLES = [
  'papers',
  'topics',
  'tags',
  'scholars',
  'institutions',
  'affiliations',
  'membership',
  'byline',
  'studies',
  'pains',
  'questions',
]
const PAPER_TOPIC_FAMILIES = [
  'fields',
  'directions',
  'devices',
  'people',
  'actions',
  'places',
  'mind',
  'tech',
  'policy',
]
const NEEDS_AXES = ['need', 'pain', 'role']
const NEEDS_PAGE_SIZE = 10

function param(value, max = 180) {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  return String(value).trim().slice(0, max)
}

function clampOffset(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(1_000_000, Math.floor(n))
}

function openAtlas(library) {
  const db = atlasDatabase(library)
  if (!db) {
    return { problem: '无法读取 HCI 图谱数据库（data/atlas.sqlite），请确认项目已授权包含该文件的目录。' }
  }
  for (const table of REQUIRED_TABLES) {
    if (!tableExists(db, table)) {
      return { problem: `HCI 图谱数据库结构不完整，缺少必要数据表：${table}。` }
    }
  }
  return { db }
}

function browse(library, rawReq = {}) {
  const opened = openAtlas(library)
  if (opened.problem) return { problem: opened.problem }
  const { db } = opened

  const req = rawReq && typeof rawReq === 'object' ? rawReq : {}
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const one = (sql, ...args) => db.prepare(sql).get(...args)

  const q = param(req.q, 100)
  const tab = param(req.tab, 40)
  const orgParam = param(req.org, 40)
  const family = param(req.family, 60)
  const focus = param(req.focus)
  const doi = param(req.doi, 256)
  const category = param(req.category, 60)
  const venue = param(req.venue)
  const year = param(req.year, 16)
  const topic = param(req.topic)
  const aid = param(req.aid, 60)
  const school = param(req.school, 60)
  const sub = param(req.sub)
  const requested = param(req.id)
  const listOnly = Boolean(req.listOnly)
  const keepList = Boolean(req.keepList)

  const args = []
  const where = []
  const filter = (sql, val) => {
    if (val) {
      where.push(sql)
      args.push(val)
    }
  }

  const paper = tab === 'papers'
  const person = tab === 'people' && !orgParam
  const org = tab === 'people' && !person

  let from
  let columns
  let order
  let search
  const options = {}

  if (!paper && !person && !org) {
    options.groups = all('SELECT family, count(*) n FROM topics GROUP BY family')
    if (!family && !requested && !q && !listOnly) {
      return {
        data: {
          options,
          warnings: [],
          rows: all("SELECT id, label name, n FROM topics WHERE family='fields' ORDER BY n DESC, id"),
          total: one('SELECT count(*) n FROM studies')?.n ?? 0,
          start: 0,
        },
      }
    }
  }

  if (paper) {
    from = 'papers x'
    columns =
      "x.id, x.title name, coalesce(x.venue,'') || CASE WHEN x.venue IS NOT NULL AND x.year IS NOT NULL THEN ' · ' ELSE '' END || coalesce(x.year,'') meta"
    order = 'x.year DESC, x.id'
    search =
      "coalesce(x.title,'')||' '||coalesce(x.en,'')||' '||coalesce(x.doi,'')||' '||coalesce(x.authorText,'')"
    filter('x.id=?', focus)
    filter('trim(x.doi)=? COLLATE NOCASE', doi)
    filter('x.category=?', category)
    filter('x.venue=?', venue)
    filter('x.year=?', year)
    filter('x.id IN (SELECT pid FROM tags WHERE tid=?)', topic)
    filter('x.id IN (SELECT pid FROM byline WHERE aid=?)', aid)
    filter('x.id IN (SELECT pid FROM membership JOIN byline USING(aid) WHERE org=?)', school)
    options.years = all('SELECT DISTINCT year FROM papers WHERE year IS NOT NULL ORDER BY year DESC').map(
      (r) => String(r.year),
    )
    options.venues = all('SELECT DISTINCT venue FROM papers WHERE venue IS NOT NULL ORDER BY venue').map(
      (r) => r.venue,
    )
    options.scope =
      focus || doi
        ? '指定论文'
        : topic
          ? one('SELECT label name FROM topics WHERE id=?', topic)?.name ?? null
          : aid
            ? one("SELECT coalesce(nullif(localName,''),name) name FROM scholars WHERE id=?", aid)?.name ?? null
            : school
              ? one('SELECT name FROM institutions WHERE id=?', school)?.name ?? null
              : null
  } else if (person) {
    from = 'scholars x LEFT JOIN institutions i ON i.id=x.affiliation'
    columns = "x.id, coalesce(nullif(x.localName,''),x.name) name, i.name meta, x.n"
    search = "coalesce(x.name,'')||' '||coalesce(x.localName,'')||' '||coalesce(i.name,'')"
    order = 'x.n DESC, x.id'
  } else if (org) {
    from = 'institutions x JOIN affiliations a ON a.org=x.id'
    columns = 'x.id, x.name, x.country meta, x.n'
    search = "coalesce(x.name,'')||' '||coalesce(x.en,'')||' '||coalesce(x.abbr,'')"
    filter(orgParam === 'school' ? 'a.kind=?' : 'a.kind<>?', '高校与学校')
    order = 'x.n DESC, x.id'
  } else {
    from = 'topics x'
    columns = 'x.id, x.label name, x.n, x.family meta'
    search = "coalesce(x.label,'')||' '||coalesce(x.en,'')"
    filter('x.family=?', family || (q ? '' : 'fields'))
    order = 'x.n DESC, x.id'
  }

  filter('instr(lower(' + search + '), lower(?)) > 0', q)
  const base = ' FROM ' + from + (where.length ? ' WHERE ' + where.join(' AND ') : '')
  const total = one('SELECT count(*) n' + base, ...args)?.n ?? 0
  const size = paper || person || org ? 12 : 250
  let start = Math.min(clampOffset(req.start), Math.max(0, Math.floor((total - 1) / size) * size))

  const page = () =>
    all('SELECT ' + columns + base + ' ORDER BY ' + order + ' LIMIT ? OFFSET ?', ...args, size, start)

  let rows = page()
  let selected
  if (requested && !rows.some((t) => String(t.id) === requested)) {
    // Namesakes can span pages. A deep link must select its own record
    // inside the filtered list, never the first item with that name.
    const position = one(
      'SELECT pos FROM (SELECT x.id, row_number() OVER (ORDER BY ' +
        order +
        ') - 1 pos' +
        base +
        ') WHERE CAST(id AS TEXT)=?',
      ...args,
      requested,
    )
    if (position && keepList) {
      selected = (person || org) && /^\d+$/.test(requested) ? Number(requested) : requested
    } else if (position) {
      start = Math.floor(position.pos / size) * size
      rows = page()
    }
  }

  const id = requested ? (selected ?? rows.find((t) => String(t.id) === requested)?.id) : rows[0]?.id
  const warnings = []
  const result = { rows, total, options, warnings, start }
  if (paper && doi && total > 1 && !requested) {
    warnings.push('此 DOI 对应多篇论文，请先按题名选择需要核对的记录。')
    return { data: result }
  }
  if (listOnly || id == null || !total) return { data: result }

  const scholarsSql = "SELECT s.id, coalesce(nullif(s.localName,''),s.name) name FROM scholars s "

  if (paper) {
    // 旧图谱可能没有网站问题库需要的来源信息，仍可查看论文和精读内容。
    const fields = new Set(all('PRAGMA table_info(papers)').map((column) => column.name))
    const identity = fields.has('origin') && fields.has('legacy') ? 'origin, legacy,' : ''
    const d = one(
      'SELECT id, title name, en, doi, venue, year, award, brief, problem, method, overview, ' +
        identity + ' authorText FROM papers WHERE id=?',
      id,
    )
    if (!d) return { data: result }
    d.people = all(scholarsSql + 'JOIN byline b ON b.aid=s.id WHERE b.pid=? ORDER BY seq', id)
    d.topics = all(
      `SELECT t.id, t.label name, t.family
       FROM topics t JOIN tags ON tid=t.id
       WHERE pid=? AND family IN (${PAPER_TOPIC_FAMILIES.map(() => '?').join(',')})
       ORDER BY score DESC LIMIT 9`,
      id,
      ...PAPER_TOPIC_FAMILIES,
    )
    d.questions = all('SELECT body, note FROM questions WHERE pid=? LIMIT 3', id)
    Object.assign(d, studyDetails(one('SELECT detail FROM studies WHERE pid=?', id)?.detail))
    const authors = parseJson(d.authorText, [])
    d.authors = Array.isArray(authors) ? authors.filter((t) => typeof t === 'string' && t.trim()) : []
    d.painCount = one('SELECT count(*) n FROM pains WHERE pid=?', id)?.n ?? 0
    enrichPaper(library, db, d, warnings)
    return { data: { ...result, d } }
  }

  const d = person
    ? one("SELECT id, coalesce(nullif(localName,''),name) name, name en, bio, n FROM scholars WHERE id=?", id)
    : org
      ? one('SELECT id, name, en, country, n FROM institutions WHERE id=?', id)
      : one('SELECT id, label name, en, description, n, family FROM topics WHERE id=?', id)
  if (!d) return { data: result }

  const scope = person
    ? 'SELECT pid FROM byline WHERE aid=?'
    : org
      ? 'SELECT DISTINCT pid FROM membership JOIN byline USING(aid) WHERE org=?'
      : 'SELECT pid FROM tags WHERE tid=?'

  if (d.family === 'fields') {
    d.children = all(
      "SELECT id, label name, n FROM topics WHERE family='directions' AND parent=? ORDER BY n DESC, id",
      id,
    )
    if (sub && d.children.some((t) => t.id === sub)) d.sub = sub
  }

  const scopeId = d.sub || id
  const scoped = (sql) => all('WITH chosen AS (' + scope + ') ' + sql, scopeId)

  d.papers = scoped(
    'SELECT p.id, p.title name, p.venue, p.year FROM chosen JOIN papers p ON p.id=pid ORDER BY year DESC, p.id LIMIT 5',
  )
  d.years = scoped(
    'SELECT year, count(*) n FROM chosen JOIN papers p ON p.id=pid WHERE year IS NOT NULL GROUP BY year ORDER BY year DESC LIMIT 10',
  ).reverse()
  d.topics = scoped(
    "SELECT t.id, t.label name, t.family, count(*) n FROM chosen JOIN tags USING(pid) JOIN topics t ON t.id=tid WHERE family='directions' GROUP BY t.id ORDER BY n DESC LIMIT 7",
  ).filter((t) => t.id !== d.id && t.id !== scopeId)

  if (person) {
    d.orgs = all(
      'SELECT i.id, i.name, a.kind FROM membership m JOIN institutions i ON i.id=m.org LEFT JOIN affiliations a ON a.org=i.id WHERE m.aid=? ORDER BY m.rank',
      id,
    )
  } else {
    d.people = org
      ? all(scholarsSql + 'JOIN membership m ON m.aid=s.id WHERE org=? ORDER BY s.n DESC, s.id LIMIT 10', id)
      : scoped(
          scholarsSql +
            'JOIN byline b ON b.aid=s.id JOIN chosen USING(pid) GROUP BY s.id ORDER BY count(*) DESC, s.id LIMIT 8',
        )
    if (!org) {
      d.orgs = scoped(
        'SELECT i.id, i.name, a.kind FROM chosen JOIN byline USING(pid) JOIN membership m USING(aid) JOIN institutions i ON i.id=m.org LEFT JOIN affiliations a ON a.org=i.id GROUP BY i.id ORDER BY count(DISTINCT pid) DESC, i.id LIMIT 5',
      )
    }
  }

  if (!person && !org) {
    d.types = scoped(
      'SELECT category, count(*) n FROM chosen JOIN papers p ON p.id=pid WHERE category IS NOT NULL GROUP BY category ORDER BY n DESC',
    )
    try {
      const source = observations(library, db)
      warnings.push(...source.warnings)
      if (isLens(d.family) && source.nodes) d.concept = source.nodes.byTopic.get(d.id) || null
      d.pains = highlights(db, source, scopeId, d.family)
    } catch {
      warnings.push('痛点记录暂时不可用，其他研究内容仍可查阅。')
    }
    d.solutions = scoped(
      "SELECT p.id, p.title name, p.method FROM chosen JOIN papers p ON p.id=pid WHERE category='solution' AND length(method)>0 ORDER BY year DESC, p.id LIMIT 3",
    )
    d.questions = scoped(
      "SELECT q.pid, q.body, q.note FROM chosen JOIN questions q USING(pid) JOIN papers p ON p.id=q.pid WHERE q.kind='claim_rq' GROUP BY q.pid ORDER BY p.year DESC, q.pid LIMIT 3",
    )
  }

  return { data: { ...result, d } }
}

const byCount = (a, b) => b.n - a.n || String(a.id).localeCompare(String(b.id), 'zh')

function countFacets(list, axis, topics) {
  const groups = new Map()
  for (const r of list) {
    const id = r[axis]
    if (!id) continue
    if (!groups.has(id)) {
      const t = topics.get(id)
      groups.set(id, { id, name: t?.name || id, parent: t?.parent, n: 0 })
    }
    groups.get(id).n++
  }
  return [...groups.values()].sort(byCount)
}

function needs(library, rawReq = {}) {
  const opened = openAtlas(library)
  if (opened.problem) return { problem: opened.problem }
  const { db } = opened

  const reqObj = rawReq && typeof rawReq === 'object' ? rawReq : {}
  const req = Object.fromEntries(
    ['axis', 'topic', 'pid', 'number', 'ns', 'node', 'need', 'pain', 'role', 'q', 'tier', 'evidence', 'group', 'year'].map((k) => [
      k,
      param(reqObj[k], k === 'q' ? 100 : 256),
    ]),
  )
  const axis = NEEDS_AXES.includes(req.axis) ? req.axis : 'need'

  const source = observations(library, db)
  const { items, topics, papers, nodes, warnings } = source
  const hasPainLocations = tableExists(db, 'pain_locations')
  const node = nodes?.canonical.get(req.node)
  const scoped = req.node
    ? node?.namespace === req.ns ? source.direct.get(refKey(req.ns, req.node)) || [] : []
    : req.pid ? source.byPaper.get(req.pid) || [] : items

  const topicInfo = topics.get(req.topic)
  const paperInfo = papers.get(req.pid)
  const pids = req.topic
    ? new Set(
        db
          .prepare('SELECT pid FROM tags WHERE tid=?')
          .all(req.topic)
          .map((t) => t.pid),
      )
    : null

  const qLower = req.q.toLowerCase()
  const base = scoped.filter((row) => {
    if (
      (pids && !pids.has(row.pid)) ||
      (req.pid && req.pid !== row.pid) ||
      (req.number && req.number !== row.number)
    ) {
      return false
    }
    if (req.group && topics.get(row.need)?.parent !== req.group) return false
    if (req.tier && String(row.atlasTier) !== req.tier) return false
    if (req.evidence === 'firstHand' ? !firstHand(row) : req.evidence && row.evidence !== req.evidence) return false
    const paperRow = papers.get(row.pid)
    if (req.year && String(paperRow?.year ?? '') !== req.year) return false
    if (qLower) {
      return [
        row.rawRole,
        row.role,
        row.body,
        row.goal,
        paperRow?.title,
        paperRow?.doi,
        topics.get(row.need)?.name,
        topics.get(row.pain)?.name,
      ].some((s) => typeof s === 'string' && s.toLowerCase().includes(qLower))
    }
    return true
  })

  const remaining = base.filter((r) => NEEDS_AXES.every((k) => k === axis || !req[k] || r[k] === req[k]))
  const selected = req[axis] ? remaining.filter((r) => r[axis] === req[axis]) : remaining
  const start = Math.min(
    clampOffset(reqObj.start),
    Math.max(0, Math.floor((selected.length - 1) / NEEDS_PAGE_SIZE) * NEEDS_PAGE_SIZE),
  )

  const facets = countFacets(remaining, axis, topics)
  const scope = Object.fromEntries(NEEDS_AXES.map((k) => [k, topics.get(req[k])?.name || req[k]]))

  const detailStmt = hasPainLocations
    ? db.prepare(
        `SELECT x.method, x.brief, l.locations
         FROM papers x
         LEFT JOIN pain_locations l ON l.pid = x.id AND l.number = ?
         WHERE x.id = ?`,
      )
    : db.prepare('SELECT method, brief FROM papers WHERE id = ?')

  const rows = selected.slice(start, start + NEEDS_PAGE_SIZE).map((r) => {
    const p = papers.get(r.pid)
    const detail = hasPainLocations ? detailStmt.get(r.number, r.pid) : detailStmt.get(r.pid)
    return {
      ...r,
      paper: p,
      painName: topics.get(r.pain)?.name || r.pain,
      needName: topics.get(r.need)?.name || r.need,
      approach: detail?.method || detail?.brief || '',
      locations: detail?.locations || '',
    }
  })

  return {
    data: {
      rows,
      start,
      total: selected.length,
      available: remaining.length,
      facets,
      scope,
      topic: topicInfo?.name,
      topicFamily: topicInfo?.family,
      paper: paperInfo?.title,
      node: node?.namespace === req.ns ? node.name : undefined,
      description: topics.get(req[axis])?.description,
      groups: [
        ...new Set([...topics.values()].filter((t) => t.family === 'needs' && t.parent).map((t) => t.parent)),
      ],
      years: [...new Set([...papers.values()].map((p) => p.year).filter((y) => y != null))].sort(
        (a, b) => b - a,
      ),
      papers: new Set(selected.map((r) => r.pid)).size,
      needs: new Set(selected.map((r) => r.need).filter(Boolean)).size,
      pains: new Set(selected.map((r) => r.pain).filter(Boolean)).size,
      roles: new Set(selected.map((r) => r.role).filter((role) => role && role !== '未映射')).size,
      tier1: selected.filter((r) => r.atlasTier === 1).length,
      firstHand: selected.filter(firstHand).length,
      unverified: selected.filter((r) => r.evidence === 'atlas').length,
      warnings,
    },
  }
}

export function hciQueries(library) {
  // 每个查询独立降级，不让缺失的选读资料中断整个页面或同批其他栏目。
  const safe = (fn, problem) => (...args) => {
    try { return fn(...args) } catch { return { problem } }
  }
  const linked = (fn, problem) => safe((...args) => {
    const opened = openAtlas(library)
    if (opened.problem) return { problem: opened.problem }
    return { data: fn(opened.db, ...args) }
  }, problem)
  return {
    'columnHci.browse': safe((req) => browse(library, req), 'HCI 图谱暂时不可用，请检查资料版本和读取权限。'),
    'columnHci.needs': safe((req) => needs(library, req), '痛点库暂时不可用，请检查图谱数据。'),
    'columnHci.concept': linked((db, namespace, id) =>
      conceptResearch(library, db, param(namespace, 256), param(id, 256)), '无法核对统一本体与 HCI 图谱。'),
    'columnHci.conditions': linked((db, doi) =>
      paperConditions(library, db, param(doi, 256)), '精读库暂时不可用，无法核对论文提出的条件。'),
    'columnHci.studies': linked((db, req) =>
      studyMatches(library, db, req || {}), '无法对照 HCI 研究，请检查关联的阅读库与图谱。'),
    'columnHci.reality': linked((db, req) =>
      readerMatches(library, db, req || {}), '阅读库暂时不可用，请检查资料授权后重新读取。'),
  }
}
