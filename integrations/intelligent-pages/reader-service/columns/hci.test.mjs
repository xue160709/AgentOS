import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { hciQueries, studyDetails, findingAt } from './hci.mjs'

const CORE_SCHEMA = `
CREATE TABLE institutions(id INTEGER PRIMARY KEY, name TEXT, en TEXT, country TEXT, abbr TEXT, alias TEXT, n INTEGER DEFAULT 0, people INTEGER DEFAULT 0);
CREATE TABLE scholars(id INTEGER PRIMARY KEY, name TEXT, affiliation INTEGER REFERENCES institutions, alias TEXT, bio TEXT, links TEXT, localName TEXT, keywords TEXT, n INTEGER DEFAULT 0, deep INTEGER DEFAULT 0);
CREATE TABLE membership(aid INTEGER REFERENCES scholars, org INTEGER REFERENCES institutions, rank INTEGER, PRIMARY KEY(aid,org)) WITHOUT ROWID;
CREATE TABLE papers(id TEXT PRIMARY KEY, title TEXT, en TEXT, year INTEGER, venue TEXT, category TEXT, doi TEXT,
  origin TEXT, legacy INTEGER, match TEXT, href TEXT, video TEXT, award TEXT, brief TEXT, overview TEXT, problem TEXT, cause TEXT, method TEXT, authorText TEXT);
CREATE TABLE studies(pid TEXT PRIMARY KEY REFERENCES papers, detail TEXT);
CREATE TABLE pain_locations(pid TEXT REFERENCES papers, number TEXT, locations TEXT, PRIMARY KEY(pid,number)) WITHOUT ROWID;
CREATE TABLE byline(pid TEXT REFERENCES papers, aid INTEGER REFERENCES scholars, seq INTEGER, PRIMARY KEY(pid,aid)) WITHOUT ROWID;
CREATE TABLE topics(id TEXT PRIMARY KEY, family TEXT, label TEXT, en TEXT, description TEXT, parent TEXT, n INTEGER DEFAULT 0, secondary INTEGER DEFAULT 0, excluded INTEGER DEFAULT 0);
CREATE TABLE tags(tid TEXT REFERENCES topics, pid TEXT REFERENCES papers, score REAL, PRIMARY KEY(tid,pid)) WITHOUT ROWID;
CREATE TABLE pains(pid TEXT REFERENCES papers, number TEXT, pain TEXT REFERENCES topics, need TEXT REFERENCES topics, role TEXT, body TEXT, goal TEXT, tier INTEGER, PRIMARY KEY(pid,number)) WITHOUT ROWID;
CREATE TABLE questions(pid TEXT REFERENCES papers, number TEXT, tid TEXT REFERENCES topics, body TEXT, kind TEXT, note TEXT, PRIMARY KEY(pid,number)) WITHOUT ROWID;
CREATE TABLE observation(id INTEGER PRIMARY KEY, pid TEXT, number TEXT, role TEXT, method TEXT, confidence REAL, cluster TEXT, UNIQUE(pid,number), FOREIGN KEY(pid,number) REFERENCES pains);
CREATE TABLE affiliations(org INTEGER PRIMARY KEY REFERENCES institutions, kind TEXT);
`

function createAtlasDb({ includeOptional = true } = {}) {
  const db = new DatabaseSync(':memory:')
  db.exec(CORE_SCHEMA)
  if (!includeOptional) {
    db.exec('DROP TABLE observation; DROP TABLE pain_locations;')
  }

  db.prepare(
    'INSERT INTO institutions(id, name, en, country, abbr, n) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(1, '清华大学', 'Tsinghua University', 'CN', 'THU', 12)
  db.prepare(
    'INSERT INTO institutions(id, name, en, country, abbr, n) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(2, '微软亚洲研究院', 'Microsoft Research Asia', 'CN', 'MSRA', 8)
  db.prepare('INSERT INTO affiliations(org, kind) VALUES (?, ?)').run(1, '高校与学校')
  db.prepare('INSERT INTO affiliations(org, kind) VALUES (?, ?)').run(2, '企业研究机构')

  // Seed 15 scholars to test pagination (> 12 per page) and integer deep-links
  const insertScholar = db.prepare(
    'INSERT INTO scholars(id, name, affiliation, bio, localName, n) VALUES (?, ?, ?, ?, ?, ?)',
  )
  const insertMember = db.prepare('INSERT INTO membership(aid, org, rank) VALUES (?, ?, ?)')
  for (let i = 1; i <= 15; i++) {
    const org = i % 2 === 1 ? 1 : 2
    insertScholar.run(
      i,
      `Scholar ${i}`,
      org,
      i === 1 ? '研究人机交互与智能协作。' : null,
      i === 1 ? '张明' : i === 14 ? '李华' : null,
      30 - i,
    )
    insertMember.run(i, org, 1)
  }

  // Topics across fields, directions, dimensions, pains, needs
  const insertTopic = db.prepare(
    'INSERT INTO topics(id, family, label, en, description, parent, n) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
  insertTopic.run('f-ai', 'fields', '人机协同与 AI', 'Human-AI Interaction', '探索人类与智能系统的协作。', null, 14)
  insertTopic.run('f-xr', 'fields', '扩展现实', 'Extended Reality', '空间计算与沉浸交互。', null, 5)
  insertTopic.run('d-agent', 'directions', '智能体交互', 'Agent Interaction', '多轮代理交互设计。', 'f-ai', 10)
  insertTopic.run('d-explain', 'directions', '可解释性界面', 'Explainable UI', '可视化与透明反馈。', 'f-ai', 4)
  insertTopic.run('dim-people-dev', 'people', '软件开发者', 'Software Developers', '专业研发人员。', null, 9)
  insertTopic.run('dim-dev-xr', 'devices', '头显设备', 'Head-Mounted Display', 'AR/VR 头戴设备。', null, 3)
  insertTopic.run('pain-trust', 'pains', '难以核验模型输出', 'Hard to verify outputs', '用户无法判断生成内容是否可靠。', null, 6)
  insertTopic.run('need-control', 'needs', '可控纠偏', 'Controllable steering', '希望随时介入并修正。', 'hn7.control_agency', 6)
  insertTopic.run('need-clarity', 'needs', '结果可解释', 'Explainable results', '理解系统推理依据。', 'hn7.information_understanding', 3)

  // Seed 14 papers to test pagination (> 12 per page), filters, and deep links
  const insertPaper = db.prepare(
    `INSERT INTO papers(id, title, en, year, venue, category, doi, award, brief, overview, problem, method, authorText)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const insertStudy = db.prepare('INSERT INTO studies(pid, detail) VALUES (?, ?)')
  const insertByline = db.prepare('INSERT INTO byline(pid, aid, seq) VALUES (?, ?, ?)')
  const insertTag = db.prepare('INSERT INTO tags(tid, pid, score) VALUES (?, ?, ?)')

  for (let i = 1; i <= 14; i++) {
    const pid = `p-${String(i).padStart(2, '0')}`
    const year = i <= 7 ? 2025 : 2024
    const venue = i % 2 === 1 ? 'CHI' : 'UIST'
    const category = i % 3 === 0 ? 'research' : 'solution'
    insertPaper.run(
      pid,
      i === 1 ? '可控智能体协作界面' : `测试论文 ${i}`,
      i === 1 ? 'Steerable Agent Collaboration Interface' : `Test Paper ${i}`,
      year,
      venue,
      category,
      `10.1145/3613904.${1000 + i}`,
      i === 1 ? 'Best Paper' : null,
      `简介 ${i}`,
      `核心发现 ${i}`,
      `研究问题 ${i}`,
      `交互方法 ${i}`,
      JSON.stringify(['Ming Zhang', 'Alice Wang']),
    )
    insertByline.run(pid, i <= 15 ? i : 1, 1)
    if (i === 1) insertByline.run(pid, 2, 2)
    insertTag.run('f-ai', pid, 0.95)
    insertTag.run(i % 2 === 1 ? 'd-agent' : 'd-explain', pid, 0.9)
    if (i <= 5) insertTag.run('dim-people-dev', pid, 0.8)
    if (i === 1) insertTag.run('dim-dev-xr', pid, 0.7)
  }

  insertStudy.run(
    'p-01',
    JSON.stringify({
      built: ['交互式步骤审阅面板'],
      studies: [
        {
          n: 24,
          design: '被试内对照实验',
          duration_and_task: '60 分钟代码重构任务',
          baseline_fairness_note: '基线不含分步回滚',
          locations: ['§4.1', '§4.2'],
        },
      ],
      claims: [
        {
          statement: '分步审阅降低错误采纳率',
          reality_note: '在 24 名开发者样本中显著降低误采纳',
          verdict: 'supported',
          locations: ['§5.1'],
        },
      ],
      missing: [
        {
          item: '长期真实项目部署',
          detail: '仅完成单次实验室任务，未追踪多周使用习惯',
          locations: ['§6.3'],
        },
      ],
      findings: ['用户更愿意在关键节点手动确认'],
      findingLocations: [['§5.1']],
    }),
  )
  insertStudy.run('p-02', '{invalid json')

  db.prepare('INSERT INTO questions(pid, number, tid, body, kind, note) VALUES (?, ?, ?, ?, ?, ?)').run(
    'p-01',
    'Q1',
    'd-agent',
    '开发者如何在自动生成过程中保持控制感？',
    'claim_rq',
    '分步可见性与回退机制显著提升信心。',
  )

  db.prepare(
    'INSERT INTO pains(pid, number, pain, need, role, body, goal, tier) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    'p-01',
    'P1',
    'pain-trust',
    'need-control',
    '一线工程师',
    '自动改写代码时难以判断影响范围',
    '在执行前预览变更并局部回退',
    1,
  )
  db.prepare(
    'INSERT INTO pains(pid, number, pain, need, role, body, goal, tier) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    'p-02',
    'P1',
    'pain-trust',
    'need-clarity',
    '数据分析师',
    '系统直接给出结论但缺少依据来源',
    '查看每条判断对应的原始数据段落',
    2,
  )

  if (includeOptional) {
    db.prepare(
      'INSERT INTO observation(id, pid, number, role, method, confidence, cluster) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(1, 'p-01', 'P1', '软件开发者', 'exact', 0.95, 'c1')
    db.prepare('INSERT INTO pain_locations(pid, number, locations) VALUES (?, ?, ?)').run(
      'p-01',
      'P1',
      '§5.1',
    )
  }

  return db
}

function makeLibrary(db) {
  const requested = []
  return {
    requested,
    database(name) {
      requested.push(name)
      assert.equal(name, 'data/atlas.sqlite', `unexpected database request: ${name}`)
      return db
    },
  }
}

describe('hciQueries contract and security boundaries', () => {
  it('exports only columnHci.* methods and only opens data/atlas.sqlite', () => {
    const db = createAtlasDb()
    const lib = makeLibrary(db)
    const queries = hciQueries(lib)
    const names = Object.keys(queries)
    assert.ok(names.includes('columnHci.browse'))
    assert.ok(names.includes('columnHci.needs'))
    for (const name of names) {
      assert.ok(name.startsWith('columnHci.'), `method must start with columnHci.: ${name}`)
    }
    const res = queries['columnHci.browse']()
    assert.ok(res.data)
    assert.deepEqual(lib.requested, ['data/atlas.sqlite'])
    db.close()
  })

  it('returns { problem } when data/atlas.sqlite is missing or incomplete', () => {
    const missing = hciQueries(makeLibrary(null))
    const r1 = missing['columnHci.browse']()
    assert.equal(r1.data, undefined)
    assert.match(r1.problem, /atlas\.sqlite/)

    const emptyDb = new DatabaseSync(':memory:')
    const incomplete = hciQueries(makeLibrary(emptyDb))
    const r2 = incomplete['columnHci.browse']()
    assert.equal(r2.data, undefined)
    assert.match(r2.problem, /缺少必要数据表/)
    const r3 = incomplete['columnHci.needs']()
    assert.equal(r3.data, undefined)
    assert.match(r3.problem, /缺少必要数据表/)
    emptyDb.close()
  })
})

describe('columnHci.browse', () => {
  it('returns overview home data with groups, fields, and studies total', () => {
    const db = createAtlasDb()
    const queries = hciQueries(makeLibrary(db))
    const { data, problem } = queries['columnHci.browse']({})
    assert.equal(problem, undefined)
    assert.equal(data.total, 2) // 2 rows in studies
    assert.equal(data.rows.length, 2)
    assert.equal(data.rows[0].id, 'f-ai')
    assert.equal(data.rows[1].id, 'f-xr')
    assert.ok(data.options.groups.some((g) => g.family === 'fields' && g.n === 2))
    assert.ok(data.options.groups.some((g) => g.family === 'directions' && g.n === 2))
    assert.deepEqual(data.warnings, [])
    db.close()
  })

  it('explores fields, sub-directions, and ontology dimensions with atlas-only highlights', () => {
    const db = createAtlasDb()
    const queries = hciQueries(makeLibrary(db))

    const fieldRes = queries['columnHci.browse']({ family: 'fields', id: 'f-ai' })
    const d = fieldRes.data.d
    assert.equal(d.id, 'f-ai')
    assert.equal(d.children.length, 2)
    assert.equal(d.concept, undefined)
    assert.ok(d.papers.length > 0)
    assert.ok(d.years.length > 0)
    assert.ok(d.people.length > 0)
    assert.ok(d.orgs.length > 0)
    assert.ok(d.types.length > 0)
    assert.ok(d.pains.length > 0)
    assert.equal(d.pains[0].evidence, 'atlas')
    assert.equal(d.pains[0].tier, 1)
    assert.ok(d.solutions.length > 0)
    assert.ok(d.questions.length === 1)

    // Sub-direction filter scopes detail queries
    const subRes = queries['columnHci.browse']({ family: 'fields', id: 'f-ai', sub: 'd-agent' })
    assert.equal(subRes.data.d.sub, 'd-agent')
    assert.ok(subRes.data.d.papers.every((p) => Number(p.id.slice(2)) % 2 === 1))

    // Dimension browsing
    const dimRes = queries['columnHci.browse']({ family: 'people' })
    assert.equal(dimRes.data.rows.length, 1)
    assert.equal(dimRes.data.rows[0].id, 'dim-people-dev')
    assert.equal(dimRes.data.d.id, 'dim-people-dev')

    // Global topic search across families
    const searchRes = queries['columnHci.browse']({ q: '头显' })
    assert.equal(searchRes.data.rows.length, 1)
    assert.equal(searchRes.data.rows[0].id, 'dim-dev-xr')
    db.close()
  })

  it('supports paper search, multi-filters, detail, study breakdown, and pagination', () => {
    const db = createAtlasDb()
    const queries = hciQueries(makeLibrary(db))

    // First page of papers (size = 12)
    const p1 = queries['columnHci.browse']({ tab: 'papers' })
    assert.equal(p1.data.total, 14)
    assert.equal(p1.data.rows.length, 12)
    assert.deepEqual(p1.data.options.years, ['2025', '2024'])
    assert.deepEqual(p1.data.options.venues, ['CHI', 'UIST'])

    // Detail of p-01 includes study breakdown, authors, painCount, no fabricated external fields
    const d = p1.data.d
    assert.equal(d.id, 'p-01')
    assert.equal(d.award, 'Best Paper')
    assert.deepEqual(d.authors, ['Ming Zhang', 'Alice Wang'])
    assert.equal(d.people.length, 2)
    assert.equal(d.people[0].name, '张明')
    assert.equal(d.painCount, 1)
    assert.equal(d.claims.length, 1)
    assert.equal(d.claims[0].verdict, 'supported')
    assert.equal(d.designs.length, 1)
    assert.equal(d.designs[0].n, 24)
    assert.equal(d.missing.length, 1)
    assert.deepEqual(d.built, ['交互式步骤审阅面板'])
    assert.equal(d.evidence, undefined)
    assert.equal(d.site, undefined)

    // Invalid JSON in studies.detail degrades safely to empty arrays
    const p2 = queries['columnHci.browse']({ tab: 'papers', focus: 'p-02' })
    assert.equal(p2.data.d.id, 'p-02')
    assert.deepEqual(p2.data.d.claims, [])
    assert.deepEqual(p2.data.d.designs, [])
    assert.deepEqual(p2.data.d.missing, [])
    assert.deepEqual(p2.data.d.built, [])

    // Second page with listOnly
    const tail = queries['columnHci.browse']({ tab: 'papers', start: 12, listOnly: true })
    assert.equal(tail.data.start, 12)
    assert.equal(tail.data.rows.length, 2)
    assert.equal(tail.data.d, undefined)

    // Deep-link onto second page jumps start to 12 when keepList is false
    const deepJump = queries['columnHci.browse']({ tab: 'papers', id: 'p-14' })
    assert.equal(deepJump.data.start, 12)
    assert.equal(deepJump.data.d.id, 'p-14')

    // With keepList=true, preserves start=0 rows while selecting p-14 detail
    const keepList = queries['columnHci.browse']({ tab: 'papers', id: 'p-14', start: 0, keepList: true })
    assert.equal(keepList.data.start, 0)
    assert.equal(keepList.data.rows.length, 12)
    assert.equal(keepList.data.d.id, 'p-14')

    // Case-insensitive DOI filter, venue/year/category/topic/aid/school filters
    const byDoi = queries['columnHci.browse']({ tab: 'papers', doi: '10.1145/3613904.1001' })
    assert.equal(byDoi.data.total, 1)
    assert.equal(byDoi.data.options.scope, '指定论文')

    const byFilter = queries['columnHci.browse']({
      tab: 'papers',
      venue: 'CHI',
      year: '2025',
      category: 'solution',
    })
    assert.ok(byFilter.data.total > 0)
    assert.ok(byFilter.data.rows.every((r) => r.meta === 'CHI · 2025'))

    const bySchool = queries['columnHci.browse']({ tab: 'papers', school: '1' })
    assert.equal(bySchool.data.options.scope, '清华大学')
    assert.ok(bySchool.data.total > 0)
    db.close()
  })

  it('supports scholars and institutions with integer deep-link across pages', () => {
    const db = createAtlasDb()
    const queries = hciQueries(makeLibrary(db))

    // Scholar deep-link to id=14 (which is on page 2, row index 13)
    const scholarPage = queries['columnHci.browse']({ tab: 'people', id: '14' })
    assert.equal(scholarPage.data.total, 15)
    assert.equal(scholarPage.data.start, 12)
    assert.equal(scholarPage.data.d.id, 14)
    assert.equal(scholarPage.data.d.name, '李华')
    assert.equal(scholarPage.data.d.orgs.length, 1)

    // School vs other institutions
    const schools = queries['columnHci.browse']({ tab: 'people', org: 'school' })
    assert.equal(schools.data.total, 1)
    assert.equal(schools.data.d.name, '清华大学')
    assert.ok(schools.data.d.people.length > 0)

    const others = queries['columnHci.browse']({ tab: 'people', org: 'other' })
    assert.equal(others.data.total, 1)
    assert.equal(others.data.d.name, '微软亚洲研究院')

    // Malformed / non-object request does not throw
    const safe = queries['columnHci.browse'](null)
    assert.ok(safe.data)
    db.close()
  })
})

describe('columnHci.needs', () => {
  it('returns faceted pains & needs atlas page with filtering', () => {
    const db = createAtlasDb()
    const queries = hciQueries(makeLibrary(db))

    const res = queries['columnHci.needs']({})
    assert.equal(res.problem, undefined)
    assert.equal(res.data.total, 2)
    assert.equal(res.data.tier1, 1)
    assert.equal(res.data.facets.length, 2)
    assert.equal(res.data.rows[0].locations, '§5.1')
    assert.equal(res.data.rows[0].role, '软件开发者')

    // Filter by tier=1
    const t1 = queries['columnHci.needs']({ tier: '1' })
    assert.equal(t1.data.total, 1)
    assert.equal(t1.data.rows[0].pid, 'p-01')

    // Filter by axis=role
    const byRole = queries['columnHci.needs']({ axis: 'role', role: '软件开发者' })
    assert.equal(byRole.data.total, 1)
    assert.equal(byRole.data.rows[0].pid, 'p-01')

    // Filter by group and search query
    const byGroup = queries['columnHci.needs']({ group: 'hn7.control_agency', q: '回退' })
    assert.equal(byGroup.data.total, 1)
    assert.equal(byGroup.data.rows[0].need, 'need-control')
    db.close()
  })

  it('degrades gracefully when optional observation/pain_locations tables are absent', () => {
    const db = createAtlasDb({ includeOptional: false })
    const queries = hciQueries(makeLibrary(db))
    const res = queries['columnHci.needs']({})
    assert.equal(res.problem, undefined)
    assert.equal(res.data.total, 2)
    assert.equal(res.data.rows[0].role, '未映射')
    assert.equal(res.data.rows[0].locations, '')
    db.close()
  })
})

describe('studyDetails and findingAt helpers', () => {
  it('matches exact section tokens rather than prefixes', () => {
    const raw = JSON.stringify({
      findings: ['prefix match should not trigger', 'exact match'],
      findingLocations: [['§8.41'], ['§8.4']],
      missing: [{ item: 'limit', detail: 'exact limitation', locations: ['§8.4'] }],
    })
    const hit = findingAt(raw, '§8.4')
    assert.equal(hit.sameSection, true)
    assert.equal(hit.finding, 'exact match')
    assert.equal(hit.limitation, 'exact limitation')

    const parsed = studyDetails(null)
    assert.deepEqual(parsed, { claims: [], designs: [], missing: [], built: [] })
  })
})

function linkedFixture(t) {
  const atlas = createAtlasDb()
  const core = new DatabaseSync(':memory:')
  const catalog = new DatabaseSync(':memory:')
  const site = new DatabaseSync(':memory:')
  const book = new DatabaseSync(':memory:')
  t.after(() => { for (const db of [atlas, core, catalog, site, book]) db.close() })
  atlas.exec(`
    UPDATE papers SET origin='CHI',legacy=29 WHERE id='p-01';
    INSERT INTO pains VALUES('p-01','P2','pain-trust','need-clarity','用户','不知道发言者','确认身份',1);
    INSERT INTO pain_locations VALUES('p-01','P2','§5.11');
  `)
  core.exec(`
    CREATE TABLE canonical_nodes(namespace,id,label,status);
    CREATE TABLE node_i18n(namespace,id,zh);
    INSERT INTO canonical_nodes VALUES
      ('hw','dim-dev-xr','头显','active'),('human','goal-control','控制','active'),
      ('job','dim-people-dev','开发者','active'),('human','dim-people-dev','开发者','active'),
      ('hw','old','旧设备','retired'),('goals','merged','旧需求','merged');
    INSERT INTO node_i18n VALUES('human','goal-control','自主控制');
  `)
  catalog.exec(`
    CREATE TABLE papers(paper_id,doi,prompt_version,real_world_problem,core_mechanism,practical_implication,core_takeaway);
    INSERT INTO papers VALUES ('study-A',' 10.1145/3613904.1001 ','v8.3','现实问题','机理','实践启示','原结论'),
      ('study-B','10.1145/3613904.1002','v8.3','错误记录','','',''),
      ('study-C','10.1145/3613904.1002','v8.3','重号记录','','','');
    CREATE TABLE pains(paper_id,pain_id,plain_pain,desired_outcome,pain_evidence,payload_json);
    INSERT INTO pains VALUES
      ('study-A','P1','语音纠错很难','语音改字','pr.pain_evidence.author_assertion',
        '{"ontology_ids":["goal-control","goal-control","dim-people-dev","old","merged"]}'),
      ('study-A','P2','不知道发言者','确认身份','pr.pain_evidence.participant_report','{"ontology_ids":["dim-dev-xr"]}'),
      ('study-B','P1','重号证据不可用','重号目标','pr.pain_evidence.observed_data','{}');
    CREATE TABLE paper_future_items(paper_id,source_kind,source_index,item);
    INSERT INTO paper_future_items VALUES ('study-A','future_work',1,'长期追踪');
    CREATE TABLE future_capability_links(paper_id,capability_id);
    CREATE TABLE premise_links(paper_id,criterion_id,status);
  `)
  site.exec(`
    CREATE TABLE papers(paper_ref_id,database_file,paper_id,paper_year,paper_title);
    CREATE TABLE questions(paper_ref_id,question);
    INSERT INTO papers VALUES
      (1,'CHI.db',29,2025,'Steerable Agent Collaboration Interface'),
      (2,'CHI.db',29,2024,'Steerable Agent Collaboration Interface'),
      (3,'CHI.db',29,2025,'Wrong Title'),
      (4,'UIST.db',29,2025,'Steerable Agent Collaboration Interface'),
      (5,'CHI.db',30,2025,'Steerable Agent Collaboration Interface');
    INSERT INTO questions VALUES (1,'可核对问题'),(2,'年份错误'),(3,'题名错误'),(4,'来源错误'),(5,'旧编号错误');
  `)
  book.exec(`
    CREATE TABLE item(id,kind,title,lead,day,ord,payload);
    CREATE TABLE edge(a,b,reason,weight);
    INSERT INTO item VALUES
      ('case-1','case','语音纠错反馈','用语音改字','2026-05-01',1,'{}'),
      ('opp-1','opportunity','改进语音纠错','改字','2026-05-02',2,'{}'),
      ('other','case','无关素材','',null,3,'{"blocks":42}');
    INSERT INTO edge VALUES ('case-1','opp-1','已有联读',2);
  `)
  const sources = {
    atlas: makeLibrary(atlas),
    knowledge: {
      database(name) {
        if (name === 'Core-Ontology/dist/ontology_unified.sqlite') return core
        if (name === 'reports/v7-library/db/catalog.sqlite') return catalog
        throw Error('unknown knowledge source')
      },
    },
    site: { database(name) { assert.equal(name, 'db/hci_questions.db'); return site } },
    reader: { book: () => book },
  }
  const library = {
    database() { throw Error('unexpected fallback to primary source') },
    forSource: (name) => sources[name] ?? null,
  }
  const methods = hciQueries(library)
  const ask = (name, ...args) => {
    const result = methods['columnHci.' + name](...args)
    assert.equal(result.problem, undefined)
    return result.data
  }
  return { ask, methods, sources, atlas, catalog, site, library }
}

describe('columnHci linked evidence', () => {
  it('keeps paper tags, exact observation tags, ambiguous concepts and verified evidence separate', (t) => {
    const { ask } = linkedFixture(t)
    const all = ask('needs')
    assert.equal(all.total, 3)
    assert.equal(all.firstHand, 1)
    assert.equal(all.unverified, 1)
    assert.equal(ask('needs', { evidence: 'firstHand' }).rows[0].number, 'P2')
    const row = ask('needs', { pid: 'p-01', number: 'P1' }).rows[0]
    assert.equal(row.tier, 3)
    assert.equal(row.disputed, true)
    assert.equal(row.variant, true)
    assert.equal(row.body, '语音纠错很难')
    assert.deepEqual(row.refs, [{ id: 'goal-control', namespace: 'human', name: '自主控制' }])
    const other = ask('needs', { pid: 'p-02', number: 'P1' }).rows[0]
    assert.equal(other.evidence, 'atlas')
    assert.equal(other.body, '系统直接给出结论但缺少依据来源')
    assert.equal(ask('needs', { node: 'dim-dev-xr', ns: 'human' }).total, 0)
    assert.equal(ask('needs', { node: 'dim-dev-xr', ns: 'hw' }).total, 1)
    assert.equal(ask('needs', { topic: 'dim-dev-xr' }).total, 2)
    assert.equal(ask('needs', { topic: 'dim-dev-xr', need: 'need-control', role: '未映射' }).total, 0)
    const concept = ask('concept', 'hw', 'dim-dev-xr')
    assert.equal(concept.summary.counts.n, 2)
    assert.equal(concept.direct, 1)
    assert.equal(ask('concept', 'job', 'dim-people-dev'), null)
    assert.equal(ask('concept', 'human', 'goal-control').summary, null)
    assert.equal(ask('browse', { family: 'devices' }).d.concept.namespace, 'hw')
    assert.equal(ask('browse', { family: 'people' }).d.concept, null)
  })

  it('does not apply duplicate catalog pain numbers or infer annotations from malformed payloads', (t) => {
    const { ask, catalog } = linkedFixture(t)
    catalog.exec(`
      INSERT INTO pains SELECT * FROM pains WHERE paper_id='study-A' AND pain_id='P1';
      UPDATE pains SET payload_json='{invalid' WHERE paper_id='study-A' AND pain_id='P2';
    `)
    const first = ask('needs', { pid: 'p-01', number: 'P1' }).rows[0]
    const second = ask('needs', { pid: 'p-01', number: 'P2' }).rows[0]
    assert.equal(first.evidence, 'atlas')
    assert.equal(first.disputed, undefined)
    assert.deepEqual(first.refs, [])
    assert.equal(second.evidence, 'reported')
    assert.deepEqual(second.refs, [])
  })

  it('matches four site fields, refuses duplicate DOIs and returns conditions for the unique paper', (t) => {
    const { ask, atlas } = linkedFixture(t)
    const doi = '10.1145/3613904.1001'
    const detail = ask('browse', { tab: 'papers', doi }).d
    assert.equal(detail.evidence.core_takeaway, '原结论')
    assert.deepEqual(detail.site.map((row) => row.question), ['可核对问题'])
    assert.equal(ask('conditions', doi).pending[0].item, '长期追踪')
    assert.equal(ask('conditions', '10.1145/3613904.1002'), null)
    assert.equal(ask('browse', { tab: 'papers', focus: 'p-02' }).d.evidence, undefined)
    atlas.exec("UPDATE papers SET doi='10.1145/3613904.1001' WHERE id='p-02'")
    const ambiguous = ask('browse', { tab: 'papers', doi })
    assert.equal(ambiguous.total, 2)
    assert.equal(ambiguous.d, undefined)
    assert.ok(ambiguous.warnings.length)
    assert.equal(ask('browse', { tab: 'papers', doi: '10.9999/missing' }).d, undefined)
  })

  it('keeps older atlas papers visible without site metadata and blocks ambiguous citations even without a catalog', (t) => {
    const { ask, atlas, sources } = linkedFixture(t)
    atlas.exec('ALTER TABLE papers DROP COLUMN origin; ALTER TABLE papers DROP COLUMN legacy')
    const single = ask('browse', { tab: 'papers', focus: 'p-01' }).d
    assert.equal(single.siteMissingIdentity, true)
    assert.equal(single.evidence.prompt_version, 'v8.3')
    sources.knowledge = null
    atlas.exec("UPDATE papers SET doi='10.1145/3613904.1001' WHERE id='p-02'")
    const ambiguous = ask('browse', { tab: 'papers', focus: 'p-01' }).d
    assert.equal(ambiguous.ambiguousDoi, true)
    assert.equal(ambiguous.evidence, undefined)
  })

  it('never reuses linked content after authorization loss and degrades missing optional libraries', (t) => {
    const { ask, sources, methods } = linkedFixture(t)
    assert.equal(ask('needs').firstHand, 1)
    sources.knowledge = null
    sources.site = null
    sources.reader = null
    const page = ask('needs')
    assert.equal(page.firstHand, 0)
    assert.equal(page.unverified, 3)
    assert.ok(page.warnings.length >= 2)
    assert.equal(ask('needs', { evidence: 'firstHand' }).total, 0)
    const paper = ask('browse', { tab: 'papers', focus: 'p-01' })
    assert.equal(paper.d.evidence, undefined)
    assert.equal(paper.d.site, undefined)
    assert.ok(paper.warnings.some((w) => w.includes('网站问题库')))
    assert.ok(methods['columnHci.reality']({ pid: 'p-01' }).problem)
    sources.atlas = null
    assert.ok(methods['columnHci.browse']().problem)
    assert.ok(methods['columnHci.needs']().problem)
  })

  it('retains editorial links separately, matches specific sections only and treats manual input literally', (t) => {
    const { ask } = linkedFixture(t)
    assert.equal(ask('studies', { q: '[.*(' }).total, 0)
    assert.equal(ask('studies', { id: 'unknown', text: '语音纠错' }).total, 0)
    const hits = ask('studies', { id: 'case-1' })
    assert.equal(hits.top[0].item.number, 'P1')
    assert.equal(hits.top[0].sameSection, true)
    assert.equal(hits.related[0].reason, '已有联读')
    assert.equal(ask('studies', { q: '不知道发言者' }).top[0].sameSection, false)
    assert.equal(ask('reality', { pid: 'p-01', number: 'P1' }).length, 2)
    assert.equal(ask('reality', { pid: 'p-01', number: 'P2' }).length, 0)
  })
})

it('renders native HCI routes, exact links, embedded filters, business return and ambiguity states', async (t) => {
  const { methods, atlas } = linkedFixture(t)
  const { buildSync } = await import('esbuild')
  const { createRequire } = await import('node:module')
  const { fileURLToPath } = await import('node:url')
  const { encodeStructured } = await import('../structured-wire.mjs')
  const built = buildSync({
    stdin: {
      loader: 'tsx', resolveDir: fileURLToPath(new URL('../../reader-ui/', import.meta.url)),
      contents: `
        import { renderToReadableStream } from 'react-dom/server'
        import { ReaderHost, defaults } from './host'
        import { ReaderQueries, ReaderQueryContext } from './ui/runtime/client-query'
        import { ReaderNavigationContext } from './ui/runtime/client-router'
        import Hci from './columns/hci'
        import { ConceptResearch } from './columns/hci/ConceptResearch'
        import { NeedsView } from './columns/hci/NeedsView'
        import { StudyLinks } from './columns/hci/Related'

        export async function render(call, page, mode) {
          const url = new URL(page, 'https://reader.invalid')
          const nav = { selection: new Map(), pathname: url.pathname, url: page, search: url.search,
            hasOrigin: true, returnLabel: '返回痛点专题' }
          const stream = await renderToReadableStream(
            <ReaderHost.Provider value={{ call, settings: defaults }}>
              <ReaderNavigationContext.Provider value={nav}>
                <ReaderQueryContext.Provider value={new ReaderQueries(call)}>
                  {mode === 'concept' ? <ConceptResearch namespace="hw" id="dim-dev-xr" />
                    : mode === 'embed' ? <NeedsView embedded />
                    : mode === 'related' ? <StudyLinks id="case-1" kind="case" />
                    : <Hci url={url} />}
                </ReaderQueryContext.Provider>
              </ReaderNavigationContext.Provider>
            </ReaderHost.Provider>
          )
          await stream.allReady
          return (await new Response(stream).text()).replaceAll('<!-- -->', '')
        }
      `,
    },
    bundle: true, platform: 'node', jsx: 'automatic', format: 'cjs', write: false,
    loader: { '.css': 'empty' }, external: ['react', 'react/jsx-runtime', 'react-dom/server'],
  })
  const module = { exports: {} }
  Function('module', 'exports', 'require', built.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url))
  const call = async (method, query) => {
    assert.equal(method, 'readerQuery')
    return { ok: true, wire: encodeStructured(methods[query.method](...query.args)) }
  }
  const view = (page, mode) => module.exports.render(call, page, mode)
  const topic = await view('/hci?family=devices')
  assert.ok(topic.includes('/Ontology?ns=hw&amp;id=dim-dev-xr'))
  assert.ok(topic.includes('data-reader-back'))
  assert.ok(topic.includes('返回痛点专题'))
  const concept = await view('/Ontology', 'concept')
  assert.ok(concept.includes('/library/need?view=atlas&amp;topic=dim-dev-xr&amp;need=need-control'))
  assert.ok(concept.includes('/library/need?view=atlas&amp;ns=hw&amp;node=dim-dev-xr'))
  const needs = await view('/hci/needs?ns=hw&node=dim-dev-xr&evidence=firstHand')
  for (const label of ['只计精读记录', '参与者自述', '查找现实案例', '精读可控智能体协作界面']) {
    assert.ok(needs.includes(label), label)
  }
  const embedded = await view('/library/need?view=atlas&pid=p-01', 'embed')
  assert.ok(embedded.includes('href="/library/need?view=atlas"'))
  assert.ok(!embedded.includes('HCI 栏目'))
  const paper = await view('/hci?tab=papers&focus=p-01')
  for (const label of ['原结论', '实践启示', '可核对问题', '加入写作待引用', '加入书桌', '关联与使用记录', '世界状态 · 核对 1 条', '查看论文提出的条件']) {
    assert.ok(paper.includes(label), label)
  }
  for (const label of ['年份错误', '题名错误', '来源错误', '旧编号错误']) assert.ok(!paper.includes(label))
  assert.ok(paper.includes('/worldState?tab=research&amp;part=papers&amp;q=10.1145%2F3613904.1001'))
  assert.ok((await view('/read/case-1', 'related')).includes('对照 HCI 研究'))
  assert.ok((await view('/hci?tab=papers&doi=10.9999%2Fmissing')).includes('未找到对应论文'))
  atlas.exec("UPDATE papers SET doi='10.1145/3613904.1001' WHERE id='p-02'")
  const ambiguous = await view('/hci?tab=papers&doi=10.1145%2F3613904.1001')
  assert.ok(ambiguous.includes('请在列表中选择'))
  assert.ok(!ambiguous.includes('加入写作待引用'))
})
