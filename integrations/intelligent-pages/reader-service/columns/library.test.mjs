import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { libraryQueries } from './library.mjs'

function createDb(rows = []) {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE item (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      grp TEXT,
      title TEXT,
      lead TEXT,
      day TEXT,
      ord INTEGER NOT NULL,
      search TEXT,
      payload TEXT
    );
    CREATE INDEX bykind ON item(kind, day DESC, ord);
    CREATE INDEX bygroup ON item(kind, grp, day DESC, ord);
  `)
  const insert = db.prepare(
    'INSERT INTO item (id, kind, grp, title, lead, day, ord, search, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  )
  for (const r of rows) {
    insert.run(
      r.id,
      r.kind,
      r.grp ?? '',
      r.title ?? '',
      r.lead ?? '',
      r.day ?? '',
      r.ord ?? 0,
      r.search ?? `${r.title ?? ''} ${r.lead ?? ''}`,
      r.payload === undefined ? null : (typeof r.payload === 'string' ? r.payload : JSON.stringify(r.payload))
    )
  }
  return db
}

const makeBrowse = db => libraryQueries({ book: () => db })['columnLibrary.browse']

function shiftDay(offsetDays) {
  const nowCst = Date.now() + 8 * 3600_000
  return new Date(nowCst + offsetDays * 86_400_000).toISOString().slice(0, 10)
}

test('empty or unavailable database returns available:false with no mock data', () => {
  const noDb = makeBrowse(null)
  const r1 = noDb('quote', { q: 'test', group: 'G1', day: '2026-01-01' })
  assert.deepEqual(r1, {
    available: false,
    count: 0,
    page: 1,
    pages: 1,
    rows: [],
    groups: [],
    q: 'test',
    group: 'G1',
    day: '2026-01-01',
    facet: '',
    tab: '',
  })

  const noTableDb = new DatabaseSync(':memory:')
  try {
    const r2 = makeBrowse(noTableDb)('future', { tab: 'recent' })
    assert.equal(r2.available, false)
    assert.equal(r2.tab, 'recent')
    assert.deepEqual(r2.rows, [])
  } finally {
    noTableDb.close()
  }

  const emptyTableDb = createDb([])
  try {
    const r3 = makeBrowse(emptyTableDb)('opportunity', { facet: 'try' })
    assert.equal(r3.available, false)
    assert.equal(r3.facet, 'try')
    assert.equal(r3.count, 0)
    assert.deepEqual(r3.rows, [])
  } finally {
    emptyTableDb.close()
  }
})

test('rejects unsupported kind', () => {
  const browse = makeBrowse(null)
  assert.throws(() => browse('report', {}), /unsupported_listing/)
  assert.throws(() => browse('invalid', {}), /unsupported_listing/)
  assert.throws(() => browse(null, {}), /unsupported_listing/)
})

test('pagination (24/page), grouping, group/day filter, and day desc ord asc sort', () => {
  const rows = []
  for (let i = 1; i <= 30; i++) {
    rows.push({
      id: `quote-${i}`,
      kind: 'quote',
      grp: i <= 20 ? '方法' : '观察',
      title: `摘录 ${i}`,
      lead: `导语 ${i}`,
      day: i <= 10 ? '2026-04-02' : '2026-04-01',
      ord: i,
    })
  }
  const db = createDb(rows)
  try {
    const browse = makeBrowse(db)
    const p1 = browse('quote', {})
    assert.equal(p1.available, true)
    assert.equal(p1.count, 30)
    assert.equal(p1.page, 1)
    assert.equal(p1.pages, 2)
    assert.equal(p1.rows.length, 24)
    assert.equal(p1.rows[0].id, 'quote-1')
    assert.equal(p1.rows[9].id, 'quote-10')
    assert.equal(p1.rows[10].id, 'quote-11')
    assert.deepEqual(p1.groups, [
      { grp: '方法', n: 20 },
      { grp: '观察', n: 10 },
    ])

    const p2 = browse('quote', { page: '2' })
    assert.equal(p2.page, 2)
    assert.equal(p2.rows.length, 6)
    assert.equal(p2.rows[0].id, 'quote-25')

    const clamped = browse('quote', { page: '99' })
    assert.equal(clamped.page, 2)
    const floorClamped = browse('quote', { page: '0' })
    assert.equal(floorClamped.page, 1)

    const filtered = browse('quote', { group: '观察', day: '2026-04-01' })
    assert.equal(filtered.count, 10)
    assert.equal(filtered.group, '观察')
    assert.equal(filtered.day, '2026-04-01')
    assert.equal(filtered.groups.length, 2)
  } finally {
    db.close()
  }
})

test('strips full payload and bounds returned item fields', () => {
  const bigMd = 'M'.repeat(60_000)
  const manyBlocks = Array.from({ length: 20 }, (_, i) => ({
    title: `T${i}-` + 'x'.repeat(250),
    body: 'b'.repeat(1200),
    quote: 'q'.repeat(1200),
    meta: 'm'.repeat(400),
    url: 'https://example.com/secret',
    extra: 'should-drop',
  }))
  const db = createDb([
    {
      id: 'judgment-1',
      kind: 'judgment',
      grp: '判断',
      title: '测试条',
      lead: 'L'.repeat(400),
      day: '2026-04-10',
      ord: 1,
      payload: {
        md: bigMd,
        citations: [{ ref: 'a.md', fact: 'x' }],
        records: [1, 2, 3],
        blocks: manyBlocks,
        code: 'J-01',
        ask: '核心追问',
        guest: '张三',
        growth: { status: 'selected', created: '2026-04-01', extraText: 'g'.repeat(500) },
      },
    },
    {
      id: 'judgment-2',
      kind: 'judgment',
      grp: '判断',
      title: '坏JSON容错',
      lead: '正常导语',
      day: '2026-04-09',
      ord: 2,
      payload: '{bad-json',
    },
  ])
  try {
    const res = makeBrowse(db)('judgment', {})
    assert.equal(res.rows.length, 2)
    const item = res.rows[0]
    assert.equal('payload' in item, false)
    assert.equal('md' in item, false)
    assert.equal('citations' in item, false)
    assert.equal('records' in item, false)
    assert.equal(item.lead.length, 220)
    assert.equal(item.code, 'J-01')
    assert.equal(item.ask, '核心追问')
    assert.equal(item.guest, '张三')
    assert.equal(item.blocks.length, 12)
    assert.equal(item.blocks[0].title.length, 200)
    assert.equal(item.blocks[0].body.length, 800)
    assert.equal(item.blocks[0].quote.length, 800)
    assert.equal(item.blocks[0].meta.length, 240)
    assert.equal('url' in item.blocks[0], false)
    assert.equal('extra' in item.blocks[0], false)
    assert.equal(item.growth.status, 'selected')
    assert.equal(item.growth.extraText.length, 300)

    assert.equal(res.rows[1].id, 'judgment-2')
    assert.equal(res.rows[1].blocks, undefined)
  } finally {
    db.close()
  }
})

test('note supports books view and book/chapter drilldown', () => {
  const db = createDb([
    {
      id: 'note-1', kind: 'note', grp: '设计', title: '设计心理学', lead: '可见性',
      day: '2026-04-03', ord: 1,
      payload: { blocks: [{ title: '第一章', body: '唐·诺曼' }] },
    },
    {
      id: 'note-2', kind: 'note', grp: '设计', title: '设计心理学', lead: '反馈',
      day: '2026-04-05', ord: 2,
      payload: { blocks: [{ title: '第二章', body: '唐·诺曼' }] },
    },
    {
      id: 'note-3', kind: 'note', grp: '设计', title: '设计心理学', lead: '概念模型',
      day: '2026-04-04', ord: 3,
      payload: { blocks: [{ title: '第一章', body: '唐·诺曼' }] },
    },
    {
      id: 'note-4', kind: 'note', grp: '系统', title: '系统之美', lead: '回路',
      day: '2026-04-06', ord: 4,
      payload: { blocks: [{ title: '导言', body: '梅多斯' }] },
    },
  ])
  try {
    const browse = makeBrowse(db)
    const shelf = browse('note', { view: 'books' })
    assert.equal(shelf.available, true)
    assert.equal(shelf.count, 4)
    assert.deepEqual(shelf.rows, [])
    assert.deepEqual(shelf.notes, {
      books: [
        { title: '系统之美', author: '梅多斯', n: 1, latest: '2026-04-06' },
        { title: '设计心理学', author: '唐·诺曼', n: 3, latest: '2026-04-05' },
      ],
    })

    const bookView = browse('note', { book: '设计心理学' })
    assert.equal(bookView.count, 3)
    assert.deepEqual(bookView.notes, {
      title: '设计心理学',
      chapter: '',
      chapters: [
        { name: '第一章', n: 2 },
        { name: '第二章', n: 1 },
      ],
    })

    const chapterView = browse('note', { book: '设计心理学', chapter: '第一章' })
    assert.equal(chapterView.count, 2)
    assert.equal(chapterView.notes.chapter, '第一章')
    assert.equal(chapterView.notes.chapters.length, 2)
    assert.deepEqual(chapterView.rows.map(r => r.id), ['note-3', 'note-1'])
  } finally {
    db.close()
  }
})

test('opportunity suggestions/facets and need dilemma facet', () => {
  const db = createDb([
    {
      id: 'opp-1', kind: 'opportunity', grp: '产品', title: 'A', day: '2026-04-03', ord: 1,
      payload: { blocks: [{ title: '建议 · 先试', body: '低成本验证' }] },
    },
    {
      id: 'opp-2', kind: 'opportunity', grp: '产品', title: 'B', day: '2026-04-02', ord: 2,
      payload: { blocks: [{ title: '建议 · 观察', body: '继续跟踪' }] },
    },
    {
      id: 'opp-3', kind: 'opportunity', grp: '产品', title: 'C', day: '2026-04-01', ord: 3,
      payload: { blocks: [{ title: '建议 · 先试', body: '二次验证' }] },
    },
    {
      id: 'need-1', kind: 'need', grp: '研发', title: '痛点1', day: '2026-04-03', ord: 1,
      payload: { blocks: [{ title: '两难之间', body: '速度与质量' }] },
    },
    {
      id: 'need-2', kind: 'need', grp: '研发', title: '痛点2', day: '2026-04-02', ord: 2,
      payload: { blocks: [{ title: '背景', body: '普通痛点' }] },
    },
  ])
  try {
    const browse = makeBrowse(db)
    const oppAll = browse('opportunity', {})
    assert.deepEqual(oppAll.suggestions, [
      { key: 'try', label: '先试', n: 2 },
      { key: 'observe', label: '观察', n: 1 },
    ])

    const oppTry = browse('opportunity', { facet: 'try' })
    assert.equal(oppTry.facet, 'try')
    assert.equal(oppTry.count, 2)
    assert.deepEqual(oppTry.rows.map(r => r.id), ['opp-1', 'opp-3'])
    assert.equal(oppTry.suggestions.length, 2)

    const oppBadFacet = browse('opportunity', { facet: 'dilemma' })
    assert.equal(oppBadFacet.facet, '')
    assert.equal(oppBadFacet.count, 3)

    const needDilemma = browse('need', { facet: 'dilemma' })
    assert.equal(needDilemma.facet, 'dilemma')
    assert.equal(needDilemma.count, 1)
    assert.equal(needDilemma.rows[0].id, 'need-1')
  } finally {
    db.close()
  }
})

test('future tabs, bucket counts, and recent sorting', () => {
  const dRecent1 = shiftDay(-2)
  const dRecent2 = shiftDay(-10)
  const dOld = shiftDay(-60)
  const dAttn = shiftDay(-5)

  const db = createDb([
    {
      id: 'future-1', kind: 'future', grp: '方向', title: '旧方向但推荐', day: dOld, ord: 1,
      payload: { growth: { status: 'candidate', created: dOld, recommendation: { recommend: true } } },
    },
    {
      id: 'future-2', kind: 'future', grp: '方向', title: '较早最近发现', day: dRecent2, ord: 2,
      payload: { growth: { status: 'selected', created: dRecent2, attention: dAttn } },
    },
    {
      id: 'future-3', kind: 'future', grp: '方向', title: '最新发现', day: dRecent1, ord: 3,
      payload: { growth: { status: 'candidate', created: dRecent1 } },
    },
    {
      id: 'future-4', kind: 'future', grp: '方向', title: '已归档方向', day: dRecent1, ord: 4,
      payload: { growth: { status: 'abandoned', created: dRecent1 } },
    },
  ])
  try {
    const browse = makeBrowse(db)
    const all = browse('future', {})
    assert.equal(all.tab, 'all')
    assert.deepEqual(all.buckets, {
      all: 3,
      recent: 2,
      attention: 2,
      selected: 1,
      archived: 1,
    })
    assert.deepEqual(all.rows.map(r => r.id), ['future-1', 'future-2', 'future-3'])

    const recent = browse('future', { tab: 'recent' })
    assert.equal(recent.tab, 'recent')
    assert.deepEqual(recent.rows.map(r => r.id), ['future-3', 'future-2'])

    const attention = browse('future', { tab: 'attention' })
    assert.deepEqual(attention.rows.map(r => r.id), ['future-1', 'future-2'])

    const selected = browse('future', { tab: 'selected' })
    assert.deepEqual(selected.rows.map(r => r.id), ['future-2'])

    const archived = browse('future', { tab: 'archived' })
    assert.deepEqual(archived.rows.map(r => r.id), ['future-4'])

    const fallback = browse('future', { tab: 'unknown' })
    assert.equal(fallback.tab, 'all')
  } finally {
    db.close()
  }
})

test('trend priority sort, topic search fields, and SQL injection safety', () => {
  const db = createDb([
    { id: 'trend-1', kind: 'trend', grp: '其他趋势', title: 'T1', day: '2026-04-05', ord: 1 },
    { id: 'trend-2', kind: 'trend', grp: '大趋势', title: 'T2', day: '2026-04-01', ord: 2 },
    { id: 'trend-3', kind: 'trend', grp: '本期变化', title: 'T3', day: '2026-04-02', ord: 3 },
    {
      id: 'topic-AC2', kind: 'topic', grp: '专题', title: '智能界面', lead: '交互重构', day: '2026-04-01', ord: 2,
      search: '智能界面 交互重构',
      payload: { guest: '王教授', ask: '如何评估Agent可靠性', angles: ['工程视角'], section: '前沿' },
    },
    {
      id: 'topic-F3', kind: 'topic', grp: '专题', title: '本地优先', lead: '离线同步', day: '2026-04-05', ord: 1,
      search: '本地优先 离线同步',
      payload: { guest: '李工', ask: '冲突解决' },
    },
  ])
  try {
    const browse = makeBrowse(db)
    const trends = browse('trend', {})
    assert.deepEqual(trends.rows.map(r => r.id), ['trend-3', 'trend-2', 'trend-1'])

    const topics = browse('topic', {})
    assert.deepEqual(topics.rows.map(r => r.id), ['topic-F3', 'topic-AC2'])

    const byGuestAndCode = browse('topic', { q: 'ac2 王教授 agent' })
    assert.equal(byGuestAndCode.count, 1)
    assert.equal(byGuestAndCode.rows[0].id, 'topic-AC2')

    const injected = browse('topic', {
      q: "' OR 1=1 --",
      group: "' OR 1=1 --",
      day: "' OR 1=1 --",
    })
    assert.equal(injected.available, true)
    assert.equal(injected.count, 0)
    assert.deepEqual(injected.rows, [])
  } finally {
    db.close()
  }
})

test('accepts all remaining non-pitches kinds under the unified contract', () => {
  const others = [
    'review', 'digest', 'case', 'pulse', 'product', 'tech',
    'innovation', 'story', 'weekly', 'fresh', 'new', 'angle', 'old',
  ]
  const db = createDb(others.map((kind, i) => ({
    id: `${kind}-1`,
    kind,
    grp: '默认',
    title: `Title ${kind}`,
    lead: `Lead ${kind}`,
    day: '2026-04-01',
    ord: i + 1,
  })))
  try {
    const browse = makeBrowse(db)
    for (const kind of others) {
      const res = browse(kind, {})
      assert.equal(res.available, true)
      assert.equal(res.count, 1)
      assert.equal(res.page, 1)
      assert.equal(res.pages, 1)
      assert.equal(res.rows[0].id, `${kind}-1`)
      assert.equal(res.rows[0].kind, kind)
      assert.equal(res.q, '')
      assert.equal(res.group, '')
      assert.equal(res.day, '')
      assert.equal(res.facet, '')
      assert.equal(res.tab, '')
    }
  } finally {
    db.close()
  }
})
