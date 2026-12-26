import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, it } from 'node:test'

import { Library, today } from '../library.mjs'
import { browsePitches } from './pitches.mjs'

const DB_REL = 'learningOS/personal/weread/阅读站.sqlite'
const EVENTS_REL = 'learningOS/personal/events.jsonl'
const RECEIPTS_REL = 'learningOS/personal/receipts.jsonl'
const RECOMMEND_REL = 'learningOS/personal/参与/推荐.json'
const PREP_REL = 'learningOS/personal/参与/备料.json'

function shiftDay(dayStr, deltaDays) {
  const ms = Date.parse(`${dayStr}T00:00:00Z`)
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10)
}

function writeRel(root, rel, content) {
  const full = join(root, rel)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content, 'utf8')
}

function createFixture({ items = [], createItemTable = true, createDb = true, events = null, receipts = null, recommend = null, prep = null } = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'pitches-test-')))
  if (createDb) {
    const dbPath = join(root, DB_REL)
    mkdirSync(dirname(dbPath), { recursive: true })
    const db = new DatabaseSync(dbPath)
    if (createItemTable) {
      db.exec(`
        CREATE TABLE item (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          grp TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL DEFAULT '',
          lead TEXT NOT NULL DEFAULT '',
          day TEXT NOT NULL DEFAULT '',
          ord INTEGER NOT NULL DEFAULT 0,
          search TEXT NOT NULL DEFAULT '',
          payload TEXT
        );
        CREATE INDEX bykind ON item(kind, day DESC, ord);
        CREATE INDEX bygroup ON item(kind, grp, day DESC, ord);
      `)
      const stmt = db.prepare(`
        INSERT INTO item (id, kind, grp, title, lead, day, ord, search, payload)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      for (const it of items) {
        stmt.run(
          it.id,
          it.kind,
          it.grp ?? '',
          it.title ?? '',
          it.lead ?? '',
          it.day ?? '',
          it.ord ?? 0,
          it.search ?? '',
          it.payload == null ? null : (typeof it.payload === 'string' ? it.payload : JSON.stringify(it.payload))
        )
      }
    } else {
      db.exec('CREATE TABLE other (id TEXT PRIMARY KEY);')
    }
    db.close()
  }

  if (events !== null) {
    const body = Array.isArray(events) ? events.map(e => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n') + '\n' : events
    writeRel(root, EVENTS_REL, body)
  }
  if (receipts !== null) {
    const body = Array.isArray(receipts) ? receipts.map(r => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n' : receipts
    writeRel(root, RECEIPTS_REL, body)
  }
  if (recommend !== null) {
    writeRel(root, RECOMMEND_REL, typeof recommend === 'string' ? recommend : JSON.stringify(recommend))
  }
  if (prep !== null) {
    writeRel(root, PREP_REL, typeof prep === 'string' ? prep : JSON.stringify(prep))
  }

  const library = new Library(root)
  const cleanup = () => {
    library.close()
    rmSync(root, { recursive: true, force: true })
  }
  return { root, library, cleanup }
}

describe('browsePitches', () => {
  it('returns available:false on missing database or missing item table without fabricating rows', () => {
    const missing = createFixture({ createDb: false })
    try {
      const res = browsePitches(missing.library, { state: 'invalid' })
      assert.equal(res.available, false)
      assert.equal(res.state, 'inbox')
      assert.equal(res.count, 0)
      assert.equal(res.page, 1)
      assert.equal(res.pages, 0)
      assert.deepEqual(res.rows, [])
      assert.deepEqual(res.groups, [])
      assert.deepEqual(res.counts, { inbox: 0, pool: 0, selected: 0, prep: 0, done: 0, declined: 0 })
    } finally {
      missing.cleanup()
    }

    const noTable = createFixture({ createDb: true, createItemTable: false })
    try {
      const res = browsePitches(noTable.library)
      assert.equal(res.available, false)
      assert.deepEqual(res.rows, [])
    } finally {
      noTable.cleanup()
    }
  })

  it('filters candidate kinds, orders pool by day desc/ord/id, and projects only safe fields', () => {
    const d0 = today()
    const d1 = shiftDay(d0, -1)
    const fx = createFixture({
      items: [
        { id: 'weekly-1', kind: 'weekly', grp: '周报', title: '不该进入候选', lead: 'lead', day: d0, ord: 1 },
        { id: 'quote-1', kind: 'quote', grp: '金句', title: '也不该进入', lead: 'lead', day: d0, ord: 1 },
        { id: 'topic-b', kind: 'topic', grp: '选题库', title: '同日同ord按id', lead: 'lead-b', day: d0, ord: 2 },
        {
          id: 'topic-a',
          kind: 'topic',
          grp: '选题库',
          title: '安全投影测试',
          lead: 'lead-a',
          day: d0,
          ord: 2,
          search: 'secret-search-token',
          payload: {
            revision: 'r1',
            secret: 'must-not-leak',
            code: 'P-01',
            ask: '核心问题',
            guest: '张三',
            growth: '+20%',
            blocks: [{ title: '块标题', body: '正文', quote: '引文', meta: '来源', privateNote: 'drop' }],
          },
        },
        { id: 'angle-1', kind: 'angle', grp: '切口', title: '较早一天', lead: 'lead-old', day: d1, ord: 1 },
      ],
    })
    try {
      const res = browsePitches(fx.library, { state: 'pool' })
      assert.equal(res.available, true)
      assert.equal(res.state, 'pool')
      assert.deepEqual(res.rows.map(r => r.id), ['topic-a', 'topic-b', 'angle-1'])
      const first = res.rows[0]
      assert.deepEqual(first, {
        id: 'topic-a',
        kind: 'topic',
        grp: '选题库',
        title: '安全投影测试',
        lead: 'lead-a',
        day: d0,
        blocks: [{ title: '块标题', body: '正文', quote: '引文', meta: '来源' }],
        code: 'P-01',
        ask: '核心问题',
        guest: '张三',
        growth: '+20%',
      })
      assert.equal('secret' in first, false)
      assert.equal('revision' in first, false)
      assert.equal('search' in first, false)
      assert.equal('ord' in first, false)
    } finally {
      fx.cleanup()
    }
  })

  it('applies receipts, retracts, last-write-wins, pitch lanes, and same-source pool exclusion', () => {
    const d0 = today()
    const fx = createFixture({
      items: [
        { id: 'topic-1', kind: 'topic', grp: 'A', title: '选中且被同源排除', lead: 'l1', day: d0, ord: 1 },
        { id: `pitch-${d0}-topic-1`, kind: 'topic', grp: 'A', title: '同源跟进应排除pool', lead: 'l2', day: d0, ord: 2 },
        { id: 'topic-2', kind: 'story', grp: 'B', title: '不写', lead: 'l3', day: d0, ord: 3 },
        { id: 'topic-3', kind: 'fresh', grp: 'B', title: '已写完后被撤回回selected', lead: 'l4', day: d0, ord: 4 },
        { id: 'topic-4', kind: 'new', grp: 'C', title: 'reset后回到pool', lead: 'l5', day: d0, ord: 5 },
        { id: `pitch-${d0}-topic-4`, kind: 'topic', grp: 'C', title: 'reset后同源也可回pool', lead: 'l6', day: d0, ord: 6 },
        { id: 'topic-5', kind: 'old', grp: 'C', title: '未applied事件忽略', lead: 'l7', day: d0, ord: 7 },
        { id: 'topic-6', kind: 'innovation', grp: 'D', title: '已写完', lead: 'l8', day: d0, ord: 8 },
        { id: `pitch-${d0}-innovation-1`, kind: 'innovation', grp: 'D', title: '非topic前缀不去重', lead: 'l9', day: d0, ord: 9 },
        { id: 'innovation-1', kind: 'innovation', grp: 'D', title: '原innovation选中', lead: 'l10', day: d0, ord: 10 },
      ],
      events: [
        'not-valid-json',
        { event_id: 'e1', type: 'desk.set', value: { kind: 'pitch', id: 'topic-1', action: 'yes' } },
        { event_id: 'e2', type: 'desk.set', value: { kind: 'pitch', id: 'topic-2', action: 'no' } },
        { event_id: 'e3', type: 'desk.set', value: { kind: 'pitch', id: 'topic-3', action: 'yes' } },
        { event_id: 'e4', type: 'desk.set', value: { kind: 'pitch', id: 'topic-3', action: 'done' } },
        { event_id: 'e5', type: 'retract', target: { id: 'e4' } },
        { event_id: 'e6', type: 'desk.set', value: { kind: 'pitch', id: 'topic-4', action: 'yes' } },
        { event_id: 'e7', type: 'desk.set', value: { kind: 'pitch', id: 'topic-4', action: 'reset' } },
        { event_id: 'e8', type: 'desk.set', value: { kind: 'pitch', id: 'topic-5', action: 'no' } },
        { event_id: 'e9', type: 'desk.set', value: { kind: 'pitch', id: 'topic-6', action: 'done' } },
        { event_id: 'e10', type: 'retract', target: { id: 'e9' } },
        { event_id: 'e11', type: 'desk.set', value: { kind: 'pitch', id: 'innovation-1', action: 'yes' } },
        { event_id: 'e12', type: 'other.set', value: { kind: 'pitch', id: 'topic-5', action: 'yes' } },
      ],
      receipts: [
        { event_id: 'e1', status: 'applied' },
        { event_id: 'e2', status: 'applied' },
        { event_id: 'e3', status: 'applied' },
        { event_id: 'e4', status: 'applied' },
        { event_id: 'e5', status: 'applied' },
        { event_id: 'e6', status: 'applied' },
        { event_id: 'e7', status: 'applied' },
        { event_id: 'e8', status: 'pending' },
        { event_id: 'e9', status: 'applied' },
        { event_id: 'e10', status: 'rejected' },
        { event_id: 'e11', status: 'applied' },
        { event_id: 'e12', status: 'applied' },
      ],
    })
    try {
      const selected = browsePitches(fx.library, { state: 'selected' })
      assert.deepEqual(selected.rows.map(r => r.id), ['topic-1', 'topic-3', 'innovation-1'])

      const declined = browsePitches(fx.library, { state: 'declined' })
      assert.deepEqual(declined.rows.map(r => r.id), ['topic-2'])

      const done = browsePitches(fx.library, { state: 'done' })
      assert.deepEqual(done.rows.map(r => r.id), ['topic-6'])

      const pool = browsePitches(fx.library, { state: 'pool' })
      assert.deepEqual(pool.rows.map(r => r.id), [
        'topic-4',
        `pitch-${d0}-topic-4`,
        'topic-5',
        `pitch-${d0}-innovation-1`,
      ])
    } finally {
      fx.cleanup()
    }
  })

  it('resolves prep packets via pitch.event_id or revision-matching proof.event_id and sanitizes packet fields', () => {
    const d0 = today()
    const fx = createFixture({
      items: [
        { id: 'topic-pitch-prep', kind: 'topic', grp: 'A', title: 'pitch备料', lead: 'l1', day: d0, ord: 1 },
        {
          id: 'topic-proof-match',
          kind: 'topic',
          grp: 'A',
          title: 'proof版本一致',
          lead: 'l2',
          day: d0,
          ord: 2,
          payload: { revision: 'rev-2' },
        },
        {
          id: 'topic-proof-mismatch',
          kind: 'topic',
          grp: 'A',
          title: 'proof版本不一致',
          lead: 'l3',
          day: d0,
          ord: 3,
          payload: { revision: 'rev-3' },
        },
        {
          id: 'topic-proof-norev',
          kind: 'topic',
          grp: 'A',
          title: 'proof无revision限制',
          lead: 'l4',
          day: d0,
          ord: 4,
        },
      ],
      events: [
        { event_id: 'ev-pitch-1', type: 'desk.set', value: { kind: 'pitch', id: 'topic-pitch-prep', action: 'yes' } },
        { event_id: 'ev-proof-ok', type: 'desk.set', value: { kind: 'proof', id: 'topic-proof-match', revision: 'rev-2' } },
        { event_id: 'ev-proof-bad', type: 'desk.set', value: { kind: 'proof', id: 'topic-proof-mismatch', revision: 'rev-2' } },
        { event_id: 'ev-proof-any', type: 'desk.set', value: { kind: 'proof', id: 'topic-proof-norev' } },
      ],
      receipts: [
        { event_id: 'ev-pitch-1', status: 'applied' },
        { event_id: 'ev-proof-ok', status: 'applied' },
        { event_id: 'ev-proof-bad', status: 'applied' },
        { event_id: 'ev-proof-any', status: 'applied' },
      ],
      prep: {
        'ev-pitch-1': {
          counter: '反例1',
          gap: '缺口1',
          next: '核实1',
          guest: '嘉宾1',
          originals: [{ sha: 'abc', link: '/private' }],
          secretPath: '/etc/secret',
        },
        'ev-proof-ok': { counter: '反例2', gap: '缺口2' },
        'ev-proof-bad': { counter: '不应出现', gap: '不应出现' },
        'ev-proof-any': { counter: '反例4', gap: '缺口4', next: '核实4' },
      },
    })
    try {
      const prepRes = browsePitches(fx.library, { state: 'prep' })
      assert.deepEqual(prepRes.rows.map(r => r.id), [
        'topic-pitch-prep',
        'topic-proof-match',
        'topic-proof-norev',
      ])
      assert.deepEqual(prepRes.rows[0].packet, {
        counter: '反例1',
        gap: '缺口1',
        next: '核实1',
        guest: '嘉宾1',
      })
      assert.equal('originals' in prepRes.rows[0].packet, false)
      assert.equal('secretPath' in prepRes.rows[0].packet, false)

      // Also remains in selected lane with packet attached
      const selRes = browsePitches(fx.library, { state: 'selected' })
      assert.deepEqual(selRes.rows.map(r => r.id), ['topic-pitch-prep'])
      assert.equal(selRes.rows[0].packet.counter, '反例1')
      assert.equal(selRes.counts.prep, 3)
      assert.equal(selRes.counts.selected, 1)
    } finally {
      fx.cleanup()
    }
  })

  it('reproduces inbox recommendation algorithm: 7-day window, 推荐.json priority, innovation-first, cap-2-then-relax, max 6, source dedup', () => {
    const d0 = today()
    const d1 = shiftDay(d0, -1)
    const d6 = shiftDay(d0, -6)
    const d7 = shiftDay(d0, -7)
    const dFuture = shiftDay(d0, 1)

    const fx = createFixture({
      items: [
        // Out of window: 8th day (d0 - 7) and future (d0 + 1)
        { id: 'topic-too-old', kind: 'topic', grp: 'G', title: '超出7天', lead: 'old', day: d7, ord: 1 },
        { id: 'topic-future', kind: 'topic', grp: 'G', title: '未来日期', lead: 'fut', day: dFuture, ord: 1 },
        // In window boundary (d0 - 6), promoted by 推荐.json
        { id: 'story-rec-1', kind: 'story', grp: 'G', title: '推荐第1', lead: 'r1', day: d6, ord: 5 },
        // Same canonical source as topic-dup (both in pool, inbox must dedup)
        { id: `pitch-${d0}-topic-dup`, kind: 'topic', grp: 'G', title: '同源新', lead: 'dup1', day: d0, ord: 1 },
        { id: 'topic-dup', kind: 'topic', grp: 'G', title: '同源旧', lead: 'dup2', day: d1, ord: 1 },
        // Three innovation items on d0 (same day innovation priority over topic)
        { id: 'inn-1', kind: 'innovation', grp: 'G', title: '创新1', lead: 'i1', day: d0, ord: 10 },
        { id: 'inn-2', kind: 'innovation', grp: 'G', title: '创新2', lead: 'i2', day: d0, ord: 11 },
        { id: 'inn-3', kind: 'innovation', grp: 'G', title: '创新3(放宽后补入)', lead: 'i3', day: d0, ord: 12 },
        // Two more topics on d0 and d1
        { id: 'topic-d0', kind: 'topic', grp: 'G', title: '今天topic', lead: 't0', day: d0, ord: 2 },
        { id: 'topic-d1', kind: 'topic', grp: 'G', title: '昨天topic', lead: 't1', day: d1, ord: 1 },
      ],
      recommend: {
        pitches: ['story-rec-1', { id: `pitch-${d0}-topic-dup` }],
      },
    })
    try {
      const inbox = browsePitches(fx.library, { state: 'inbox' })
      // Pass 1 (max 2 per kind, dedup source):
      // 1. story-rec-1 (rank 0, story #1)
      // 2. pitch-d0-topic-dup (rank 1, topic #1, source=topic-dup)
      // 3. inn-1 (d0 innovation #1)
      // 4. inn-2 (d0 innovation #2)
      // [skip inn-3: innovation cap=2]
      // 5. topic-d0 (d0 topic #2)
      // [skip topic-dup: duplicate source; skip topic-d1: topic cap=2]
      // Pass 2 (relax kind cap, still dedup source, up to 6):
      // 6. inn-3 (first skipped unique-source item)
      assert.deepEqual(inbox.rows.map(r => r.id), [
        'story-rec-1',
        `pitch-${d0}-topic-dup`,
        'inn-1',
        'inn-2',
        'topic-d0',
        'inn-3',
      ])
      assert.equal(inbox.count, 6)
      assert.equal(inbox.counts.inbox, 6)
      assert.equal(inbox.counts.pool, 10)
    } finally {
      fx.cleanup()
    }
  })

  it('returns empty inbox without fabricating when no pool items fall within 7 days', () => {
    const oldDay = shiftDay(today(), -10)
    const fx = createFixture({
      items: [
        { id: 'topic-old-1', kind: 'topic', grp: 'G', title: '旧题', lead: 'old', day: oldDay, ord: 1 },
      ],
    })
    try {
      const res = browsePitches(fx.library)
      assert.equal(res.available, true)
      assert.equal(res.state, 'inbox')
      assert.equal(res.count, 0)
      assert.equal(res.pages, 0)
      assert.deepEqual(res.rows, [])
      assert.equal(res.counts.pool, 1)
    } finally {
      fx.cleanup()
    }
  })

  it('supports case-insensitive q search on title/grp/lead only, safe 12-per-page pagination, and fixed-path access', () => {
    const d0 = today()
    const items = []
    for (let i = 1; i <= 15; i++) {
      items.push({
        id: `topic-${String(i).padStart(2, '0')}`,
        kind: 'topic',
        grp: i === 2 ? 'AgentOS栏目' : '常规',
        title: i === 1 ? 'Hello World Title' : `选题 ${i}`,
        lead: i === 3 ? 'Special LEAD text' : `开场 ${i}`,
        day: d0,
        ord: i,
        search: 'hidden-search-only-token',
        payload: { secret: 'hidden-payload-only-token' },
      })
    }

    const fx = createFixture({ items })
    const accessed = []
    const trackedLibrary = {
      book: () => fx.library.book(),
      bytes: name => {
        accessed.push(['bytes', name])
        return fx.library.bytes(name)
      },
      json: name => {
        accessed.push(['json', name])
        return fx.library.json(name)
      },
    }

    try {
      // Safe pagination (12 per page)
      const p1 = browsePitches(trackedLibrary, { state: 'pool', page: '-3' })
      assert.equal(p1.page, 1)
      assert.equal(p1.pages, 2)
      assert.equal(p1.count, 15)
      assert.equal(p1.rows.length, 12)

      const p2 = browsePitches(trackedLibrary, { state: 'pool', page: '999' })
      assert.equal(p2.page, 2)
      assert.equal(p2.pages, 2)
      assert.equal(p2.rows.length, 3)

      // Verify only allowed fixed paths were touched
      for (const [method, path] of accessed) {
        if (method === 'bytes') {
          assert.ok(path === EVENTS_REL || path === RECEIPTS_REL, `unexpected bytes path: ${path}`)
        } else {
          assert.ok(path === RECOMMEND_REL || path === PREP_REL, `unexpected json path: ${path}`)
        }
      }

      // Case-insensitive search across title, grp, lead
      assert.deepEqual(
        browsePitches(fx.library, { state: 'pool', q: 'hello world' }).rows.map(r => r.id),
        ['topic-01']
      )
      assert.deepEqual(
        browsePitches(fx.library, { state: 'pool', q: 'agentos' }).rows.map(r => r.id),
        ['topic-02']
      )
      assert.deepEqual(
        browsePitches(fx.library, { state: 'pool', q: 'special lead' }).rows.map(r => r.id),
        ['topic-03']
      )
      // Must not match search column or payload
      assert.deepEqual(
        browsePitches(fx.library, { state: 'pool', q: 'hidden-search-only-token' }).rows,
        []
      )
      assert.deepEqual(
        browsePitches(fx.library, { state: 'pool', q: 'hidden-payload-only-token' }).rows,
        []
      )
    } finally {
      fx.cleanup()
    }
  })

  it('filters full candidate pool by q (title + grp + lead) before building top-6 inbox shortlist (rank #7 matching q)', () => {
    const d0 = today()
    const topKinds = ['topic', 'story', 'innovation', 'topic', 'story', 'innovation']
    const items = []
    for (let i = 1; i <= 6; i++) {
      items.push({
        id: `topic-rank-${i}`,
        kind: topKinds[i - 1],
        grp: '日常',
        title: `热门候选 ${i}`,
        lead: `普通摘要 ${i}`,
        day: d0,
        ord: i,
      })
    }
    // Ranked 7th overall, would be dropped if inbox shortlisted 6 before filtering by q
    items.push({
      id: 'topic-rank-7',
      kind: 'topic',
      grp: '量子专题',
      title: 'Frontier Chip',
      lead: 'NeedleMatch summary',
      day: d0,
      ord: 7,
    })
    // Ranked 8th overall, does not match
    items.push({
      id: 'topic-rank-8',
      kind: 'angle',
      grp: '日常',
      title: '其他候选 8',
      lead: '其他摘要 8',
      day: d0,
      ord: 8,
    })

    const fx = createFixture({
      items,
      recommend: {
        pitches: [
          'topic-rank-1',
          'topic-rank-2',
          'topic-rank-3',
          'topic-rank-4',
          'topic-rank-5',
          'topic-rank-6',
          'topic-rank-7',
        ],
      },
    })
    try {
      // Without q, inbox takes top 6 and excludes rank 7
      const unfiltered = browsePitches(fx.library, { state: 'inbox' })
      assert.equal(unfiltered.rows.length, 6)
      assert.equal(unfiltered.rows.some(r => r.id === 'topic-rank-7'), false)

      // With q matching rank 7, rank 7 is found across the full pool and shortlisted into inbox
      const matched = browsePitches(fx.library, { state: 'inbox', q: 'needlematch' })
      assert.deepEqual(matched.rows.map(r => r.id), ['topic-rank-7'])
      assert.equal(matched.count, 1)
      assert.equal(matched.counts.inbox, 1)
      assert.equal(matched.counts.pool, 1)

      // Matches across title + " " + grp + " " + lead boundary (case-insensitive)
      const crossField = browsePitches(fx.library, { state: 'inbox', q: 'frontier chip 量子专题 needle' })
      assert.deepEqual(crossField.rows.map(r => r.id), ['topic-rank-7'])
      assert.equal(crossField.counts.inbox, 1)
    } finally {
      fx.cleanup()
    }
  })

  it('completely skips undecided items excluded by decidedSources so they never enter pool, inbox, or prep', () => {
    const d0 = today()
    const fx = createFixture({
      items: [
        { id: 'topic-10', kind: 'topic', grp: 'A', title: '已选题源', lead: 'l1', day: d0, ord: 1 },
        {
          id: `pitch-${d0}-topic-10`,
          kind: 'topic',
          grp: 'A',
          title: '同源未决定且带备料',
          lead: 'l2',
          day: d0,
          ord: 2,
          payload: { revision: 'r1' },
        },
        {
          id: 'topic-11',
          kind: 'topic',
          grp: 'A',
          title: '独立未决定带备料',
          lead: 'l3',
          day: d0,
          ord: 3,
          payload: { revision: 'r2' },
        },
      ],
      events: [
        { event_id: 'ev-p10', type: 'desk.set', value: { kind: 'pitch', id: 'topic-10', action: 'yes' } },
        { event_id: 'ev-dup-proof', type: 'desk.set', value: { kind: 'proof', id: `pitch-${d0}-topic-10`, revision: 'r1' } },
        { event_id: 'ev-p11-proof', type: 'desk.set', value: { kind: 'proof', id: 'topic-11', revision: 'r2' } },
      ],
      receipts: [
        { event_id: 'ev-p10', status: 'applied' },
        { event_id: 'ev-dup-proof', status: 'applied' },
        { event_id: 'ev-p11-proof', status: 'applied' },
      ],
      prep: {
        'ev-p10': { counter: '源反例' },
        'ev-dup-proof': { counter: '不应进入prep' },
        'ev-p11-proof': { counter: '独立反例' },
      },
    })
    try {
      const prepRes = browsePitches(fx.library, { state: 'prep' })
      assert.deepEqual(prepRes.rows.map(r => r.id), ['topic-10', 'topic-11'])
      assert.equal(prepRes.counts.prep, 2)
      assert.equal(prepRes.counts.selected, 1)
      assert.equal(prepRes.counts.pool, 1)
      assert.equal(prepRes.counts.inbox, 1)

      const poolRes = browsePitches(fx.library, { state: 'pool' })
      assert.deepEqual(poolRes.rows.map(r => r.id), ['topic-11'])
    } finally {
      fx.cleanup()
    }
  })

  it('scans only base columns + json_valid revision and fetches payload only for the <=12 paginated rows', () => {
    const d0 = today()
    const items = []
    for (let i = 1; i <= 16; i++) {
      let payload = {
        revision: `rev-${i}`,
        code: `CODE-${i}`,
        blocks: [{ title: `B-${i}`, body: `Body-${i}` }],
      }
      if (i === 14) payload = '{malformed-json'
      if (i === 15) payload = '[1, 2, 3]'
      items.push({
        id: `topic-${String(i).padStart(2, '0')}`,
        kind: 'topic',
        grp: 'G',
        title: `条目 ${i}`,
        lead: `导语 ${i}`,
        day: d0,
        ord: i,
        payload,
      })
    }

    const fx = createFixture({
      items,
      events: [
        { event_id: 'ev-proof-16', type: 'desk.set', value: { kind: 'proof', id: 'topic-16', revision: 'rev-16' } },
        { event_id: 'ev-proof-14', type: 'desk.set', value: { kind: 'proof', id: 'topic-14', revision: 'rev-14' } },
        { event_id: 'ev-proof-15', type: 'desk.set', value: { kind: 'proof', id: 'topic-15', revision: 'rev-15' } },
      ],
      receipts: [
        { event_id: 'ev-proof-16', status: 'applied' },
        { event_id: 'ev-proof-14', status: 'applied' },
        { event_id: 'ev-proof-15', status: 'applied' },
      ],
      prep: {
        'ev-proof-16': { counter: '匹配rev-16' },
        'ev-proof-14': { counter: '坏JSON不应匹配' },
        'ev-proof-15': { counter: '数组JSON不应匹配' },
      },
    })

    const queries = []
    const realDb = fx.library.book()
    const spyDb = {
      prepare(sql) {
        const stmt = realDb.prepare(sql)
        return {
          get: (...args) => stmt.get(...args),
          all: (...args) => {
            queries.push({ sql, args })
            return stmt.all(...args)
          },
        }
      },
    }
    const spyLibrary = {
      book: () => spyDb,
      bytes: name => fx.library.bytes(name),
      json: name => fx.library.json(name),
    }

    try {
      // Page 1: 12 rows
      queries.length = 0
      const p1 = browsePitches(spyLibrary, { state: 'pool', page: 1 })
      assert.equal(p1.rows.length, 12)
      assert.equal(p1.rows[0].code, 'CODE-1')
      assert.deepEqual(p1.rows[0].blocks, [{ title: 'B-1', body: 'Body-1' }])
      assert.equal(p1.counts.prep, 1)

      assert.equal(queries.length, 2)
      assert.match(queries[0].sql, /json_valid\(payload\)/i)
      assert.doesNotMatch(queries[0].sql, /,\s*payload\b/i)
      assert.match(queries[1].sql, /SELECT\s+id,\s*payload\s+FROM\s+item\s+WHERE\s+id\s+IN/i)
      assert.equal(queries[1].args.length, 12)

      // Page 2: remaining 4 rows (including malformed & array JSON payloads safely ignored)
      queries.length = 0
      const p2 = browsePitches(spyLibrary, { state: 'pool', page: 2 })
      assert.equal(p2.rows.length, 4)
      assert.equal(p2.rows[0].code, 'CODE-13')
      assert.equal('code' in p2.rows[1], false)
      assert.equal('code' in p2.rows[2], false)
      assert.equal(p2.rows[3].code, 'CODE-16')
      assert.equal(p2.rows[3].packet.counter, '匹配rev-16')
      assert.equal(queries.length, 2)
      assert.equal(queries[1].args.length, 4)

      // Empty result: skips payload fetch query altogether
      queries.length = 0
      const empty = browsePitches(spyLibrary, { state: 'pool', q: 'definitely-no-match' })
      assert.equal(empty.rows.length, 0)
      assert.equal(queries.length, 1)
    } finally {
      fx.cleanup()
    }
  })
})
