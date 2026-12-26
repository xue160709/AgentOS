// Adapted from IntelligentOS-APP agentos/tests/desk.test.mjs (MIT).
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { deskQueries } from './desk.mjs'
import { Library } from '../library.mjs'
import { deskActionLines } from '../format.mjs'

function readPersonalDesk(root, section) {
  const library = new Library(root)
  try { return deskQueries(library)['columnDesk.summary'](section) }
  finally { library.close() }
}

const at = '2026-12-22T10:00:00+08:00'
const receipt = { event_id: 'ev-1', type: 'judgment.propose', status: 'resolved', at, text: '提交原文' }
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(os.tmpdir(), 'reader-desk-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const save = (name, value) => {
    const target = join(root, name)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value))
  }
  const entry = {
    type: 'question.ask',
    event_id: 'ev-2',
    text: '问题正文',
    detail: '已受理',
    status: 'queued',
    at,
  }
  save('learningOS/personal/views/home.json', {
    open_actions: [
      { id: 'P-2026-12-22-1', date: '2026-12-22', text: '未结行动' },
      { id: 'P-2026-12-21-2', date: '2026-12-22', text: '日期冲突' },
    ],
    pending: [{ ...entry, target: { path: '不可下发' } }, null, entry],
    recent_receipts: [receipt],
    generated_at: at,
  })
  return { root, save }
}

test('Desk queries separate counts, actions, participation and receipts and reject invalid dates', (t) => {
  const { root } = fixture(t)
  const summary = { asOf: at, pending: 3, actionCount: 2, receiptCount: 1, agenda: 0 }
  assert.deepEqual(readPersonalDesk(root), summary)
  assert.deepEqual(readPersonalDesk(root, '../'), summary)
  const { actions } = readPersonalDesk(root, 'actions')
  assert.equal(actions[0].day, '2026-12-22')
  assert.equal(actions[1].day, '')
  const queue = readPersonalDesk(root, 'participation')
  assert.equal(queue.omitted, 2)
  assert.equal(queue.rows.length, 1)
  assert.equal(queue.rows[0].text, '问题正文')
  assert.doesNotMatch(JSON.stringify(queue), /不可下发|未结行动|提交原文/)
  assert.equal(readPersonalDesk(root, 'receipts').rows[0].claim, undefined)
})

test('A resolved receipt links only to the exact indexed judgment version cited by the matching event and time', (t) => {
  const { root, save } = fixture(t)
  const id = 'verified-claim'
  const filename = (n) => 'cortexOS/judgments/' + id + '/versions/' + String(n).padStart(8, '0') + '.json'
  const record = (n) => ({
    id,
    version: n,
    saved_at: at,
    record: { lifecycle: 'proposed', headline: '标题' + n, statement: '判断内容' },
  })
  save('cortexOS/index.json', { judgments: [{ id, version: 2, headline: '标题2', lifecycle: 'proposed' }] })
  save(filename(1), record(1))
  save(filename(2), record(2))
  const result = (...list) => {
    save('learningOS/personal/receipts.jsonl', 'invalid\n' + list.map((v) => JSON.stringify(v)).join('\n'))
    return readPersonalDesk(root, 'receipts').rows[0]?.claim
  }
  const row = { ...receipt, refs: [filename(1)] }
  assert.deepEqual(result(row), { id, version: 1, title: '标题1' })
  for (const patch of [
    { event_id: 'wrong' },
    { at: '2026-12-22T10:01:00+08:00' },
    { status: 'queued' },
    { refs: [filename(1), filename(2)] },
    { refs: ['../' + filename(1)] },
    { refs: [filename(3)] },
  ])
    assert.equal(result({ ...row, ...patch }), undefined)
  assert.equal(result(row, { ...row, refs: [filename(2)] }), undefined)
  save(filename(1), record(2))
  assert.equal(result(row), undefined)
})

test('Research agenda points to current interests, original challenges and verified questions only', (t) => {
  const { root, save } = fixture(t)
  const id = 'agenda-item'
  const qid = 'q-20261220-1'
  const items = [
    { why: 'interested', judgment: id, since: at },
    { why: 'challenge', judgment: id, version: 1, text: '旧版质疑' },
    { why: 'challenge', judgment: id, version: 3, text: '未找到版本' },
    { why: 'question', pending_id: qid },
    { why: 'question', pending_id: '../unknown' },
    { why: 'proposition', text: '仅供查看', private: '不下发' },
  ]
  save('learningOS/personal/views/home.json', {
    open_actions: [],
    pending: [],
    research_agenda: items.length,
  })
  save('learningOS/personal/views/research_agenda.json', { items })
  save('cortexOS/index.json', { judgments: [{ id, version: 2, headline: '版本2', lifecycle: 'proposed' }] })
  for (const version of [1, 2]) {
    save('cortexOS/judgments/' + id + '/versions/0000000' + version + '.json', {
      id,
      version,
      saved_at: at,
      record: { headline: '版本' + version, lifecycle: 'proposed', statement: '判断' },
    })
  }
  save('cortexOS/pending/' + qid + '.json', {
    id: qid,
    since: '2026-12-20',
    question: '原问题',
    events: [],
    status: 'open',
  })
  const agenda = () => readPersonalDesk(root, 'agenda').agendaItems
  const entries = agenda()
  assert.equal(entries[0].claim.version, 2)
  assert.equal(entries[1].claim.version, 1)
  assert.equal(entries[2].claim, undefined)
  assert.deepEqual(entries[3].question, { id: qid, title: '原问题' })
  assert.equal(entries[4].question, undefined)
  assert.doesNotMatch(JSON.stringify(entries), /不下发|unknown/)
  assert.equal(readPersonalDesk(root).agendaItems, undefined)
  save('learningOS/personal/views/research_agenda.json', { items: items.slice(1) })
  assert.equal(agenda(), null)
})

test('Participation uses the matching status within the same second and only known pending children', (t) => {
  const { root, save } = fixture(t)
  const parent = { event_id: 'ev-a', at, status: 'in_progress', type: 'viewpoint.add', text: '我的原话' }
  const question = { event_id: 'ev-b', at, status: 'queued', type: 'question.ask', text: '我的提问' }
  save('learningOS/personal/views/home.json', {
    open_actions: [],
    pending: [parent, question],
    generated_at: at,
  })
  const start = { ...parent, status: 'queued', split: { awaiting_confirmation: [{ text: '旧状态' }] } }
  const receipt = {
    ...parent,
    split: { awaiting_confirmation: [{ text: '待确认内容', quote: '不可下发' }] },
    children: [
      question,
      { ...question, event_id: 'unknown' },
      { ...question, type: 'challenge' },
      { ...question, status: 'applied' },
    ],
  }
  const queued = { ...question, candidates: [{ text: '候选线索', pointer: { path: '不可下发' } }] }
  const read = (...entries) => {
    save('learningOS/personal/receipts.jsonl', entries.map((e) => JSON.stringify(e)).join('\n'))
    return readPersonalDesk(root, 'participation').rows
  }
  const result = read(start, receipt, queued)
  assert.deepEqual(result[0].proposals, ['待确认内容'])
  assert.deepEqual(result[0].questions, ['ev-b'])
  assert.deepEqual(result[1].clues, ['候选线索'])
  assert.doesNotMatch(JSON.stringify(result), /不可下发|旧状态|unknown/)
  assert.equal(read(receipt, receipt)[0].proposals, undefined)
  assert.equal(read({ ...receipt, children: [{ ...question, status: 'applied' }] })[0].questions, undefined)
  assert.equal(read({ ...queued, at: '2026-12-22T11:08:00+08:00' })[1].clues, undefined)
})

test('Original report navigation ignores prose, fenced samples, other dates and duplicated action numbers', () => {
  const id = 'P-2026-12-22-4'
  const item = '- [ ] 〔' + id + '〕行动'
  const atDay = (md) => [...deskActionLines(md, '2026-12-22')]
  assert.deepEqual(atDay('## 行动\n\n' + item), [[3, id]])
  assert.deepEqual(atDay('~~~md\n' + item + '\n~~~\n' + item), [[4, id]])
  assert.deepEqual(atDay(item + '\n' + item), [])
  assert.deepEqual(atDay('〔' + id + '〕'), [])
  assert.deepEqual(atDay(item.replace('22-4', '23-4')), [])
})

test('history stays within a single event, status snapshot and authorized Library', t => {
  const { root, save } = fixture(t)
  const initial = { ...receipt, at: '2026-12-22T09:00:00+08:00', status: 'queued', payload: '原始数据' }
  const unrelated = { ...initial, event_id: 'other', status: 'other-event' }
  const future = { ...receipt, at: '2026-12-22T11:00:00+08:00', status: 'future' }
  const log = [initial, unrelated, { ...initial, type: 'challenge', status: 'other-type' }, receipt, future]
  save('learningOS/personal/receipts.jsonl', log.map(row => JSON.stringify(row)).join('\n'))
  const result = readPersonalDesk(root, 'receipts')
  assert.deepEqual(result.rows[0].history, [
    { at: initial.at, status: initial.status }, { at, status: receipt.status },
  ])
  assert.doesNotMatch(JSON.stringify(result), /原始数据|other-event|future|other-type/)
  save('learningOS/personal/receipts.jsonl', [...log, receipt].map(row => JSON.stringify(row)).join('\n'))
  assert.equal(readPersonalDesk(root, 'receipts').rows[0].history, undefined)
  mkdirSync(join(root, 'daily-reports'))
  assert.equal(readPersonalDesk(join(root, 'daily-reports'), 'receipts'), null)
})

test('agenda drops ambiguous, private and unindexed targets, keeping the original memo', t => {
  const { root, save } = fixture(t)
  const id = 'sample'
  const entry = { id, version: 1, lifecycle: 'proposed', headline: '登记标题' }
  const items = [
    { why: 'challenge', judgment: id, version: 1, text: '当时质疑' },
    { why: 'interested', judgment: id },
    { why: 'question', pending_id: 'q-20261221-1' },
  ]
  save('learningOS/personal/views/home.json', { open_actions: [], pending: [], research_agenda: items.length })
  save('learningOS/personal/views/research_agenda.json', { items })
  save('cortexOS/pending/q-20261221-1.json', {
    id: 'q-20261221-1', since: '2026-12-21', question: '不公开的问题', private: true, events: [],
  })
  save('cortexOS/judgments/sample/versions/00000001.json', {
    id, version: 1, saved_at: at, record: { lifecycle: 'proposed', headline: '登记标题', statement: '正文' },
  })
  for (const judgments of [[entry, entry], [{ ...entry, private: true }], [{ ...entry, version: 2 }], []]) {
    save('cortexOS/index.json', { judgments })
    const rows = readPersonalDesk(root, 'agenda').agendaItems
    assert.equal(rows[0].text, '当时质疑')
    assert.ok(rows.every(row => !row.claim && !row.question))
    assert.doesNotMatch(JSON.stringify(rows), /不公开的问题|登记标题/)
  }
})

test('a malformed source cannot supply a date or expose fields to the summary', t => {
  const { root, save } = fixture(t)
  save('learningOS/personal/views/home.json', { pending: [receipt], open_actions: 'invalid' })
  assert.equal(readPersonalDesk(root, 'participation'), null)
  save('learningOS/personal/views/home.json', {
    pending: [{ ...receipt, at: '2026-02-31T11:00:00Z', target: '未授权目标' }],
    generated_at: '2026-12-22T01:00:01', open_actions: [], research_agenda: -1,
  })
  const summary = readPersonalDesk(root, { key: 'participation' })
  assert.equal(summary.asOf, '')
  assert.equal(summary.agenda, 0)
  assert.equal(summary.rows, undefined)
  assert.equal(readPersonalDesk(root, 'participation').rows[0].at, '')
  assert.doesNotMatch(JSON.stringify(summary), /未授权目标|提交原文/)
})
