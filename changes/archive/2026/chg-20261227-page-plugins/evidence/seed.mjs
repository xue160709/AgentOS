// All sources live in a new, empty temporary directory. There is no user-supplied source path.
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { seedReader } from './runtime/examples/project-apps/reference-fixtures/index.mjs'
import { createOntologyFixture } from './fixture/.agentos/pages/intelligent-pages/server/reader-service/columns/ontology/fixture.mjs'
import { sha, today } from './fixture/.agentos/pages/intelligent-pages/server/reader-service/library.mjs'

const base = join(process.argv[2], 'sources')
mkdirSync(base)
const { root: knowledge } = createOntologyFixture(base)
const convergence = join(knowledge, 'Convergence-Ontology/records')
mkdirSync(convergence, { recursive: true })
writeFileSync(join(convergence, '_research_updates.json'), JSON.stringify({ as_of: '2026-12-24', series: [], changes: [] }))
const { root, last, ids } = seedReader(join(base, 'agent'))
const save = (file, data) => {
  mkdirSync(dirname(join(root, file)), { recursive: true })
  writeFileSync(join(root, file), typeof data === 'string' ? data : JSON.stringify(data), { flag: 'wx' })
}

const reader = new DatabaseSync(join(root, 'learningOS/personal/weread/阅读站.sqlite'))
try {
  const insert = reader.prepare('INSERT INTO item VALUES (?,?,?,?,?,?,?,?,?)')
  for (const kind of ['quote', 'trend', 'future', 'need', 'opportunity', 'note', 'topic', 'review', 'product', 'judgment', 'case']) {
    const n = kind === 'quote' ? 36 : 3
    for (let i = 1; i <= n; i++) {
      const title = kind === 'note' && i < 3 ? '岸边札记' : (i === 2 ? '雨燕' : '海风') + kind + i
      const lead = (i === 2 ? '雨燕' : '海风') + '线索' + i
      const chapter = kind === 'need' && i === 2 ? '两难之间' :
        kind === 'opportunity' ? (i === 2 ? '建议 · 先试' : '建议 · 观察') : '第' + i + '章'
      const payload = {
        blocks: [{ title: chapter, body: '原文段落' + i, quote: lead }],
        ...(kind === 'future' ? { growth: { status: i === 2 ? 'selected' : 'candidate', created: last } } : {}),
      }
      insert.run(kind + '-' + i, kind, i === 2 ? '对照组' : '样本组', title, lead, kind === 'topic' ? today() : last,
        i, title + ' ' + lead, JSON.stringify(payload))
    }
  }
  const body = '---\nurl: https://example.test/source\n---\n临时材料\n可复核的合成引文\n第二条观察的合成引文\n'
  const hash = sha(body)
  const cid = '0123456789abcdef'
  const path = 'raw/bodies/' + last + '/' + cid + '-' + hash.slice(0, 16) + '.md'
  save(path, body)
  reader.prepare('INSERT INTO source_file VALUES(?,?,?)').run(path, hash, 'body')
  reader.prepare('INSERT INTO source VALUES(?,?)').run(ids[last].brief, path)
  save('learningOS/personal/weread/研究选读/' + last + '.json', { day: last, stories: [
    { id: 'first', title: '人工核对的边界', finding: '本期观察对象', sources: [{ path, sha256: hash, quote: '可复核的合成引文' }] },
    { id: 'next', title: '二次回访的结果', finding: '第二条观察', figure: { kind: 'bars', label: '分组样本数', items: [['对照', 2]] }, sources: [{ path, sha256: hash, line_start: 6, quote: '第二条观察的合成引文' }] },
    { id: 'missing-quote', title: '缺少摘录的选读', finding: '未核实的正文示例', sources: [{ path, sha256: hash }] },
  ] })
  save('runs/novelty/daily/' + last + '.json', { schema: 1, status: 'ok', date: last, items: [
    { title: '风向变化样本', topic_id: 'wind', rel: 'update', category: 'view',
      evidence: [{ cid, path, sha256: hash, line_start: 5, quote: '可复核的合成引文', url: 'https://example.test/source' }] },
    { title: '新视角样本', topic_id: 'new-angle', rel: 'new', category: 'view', evidence: [] },
  ] })
} finally { reader.close() }
save('runs/pipeline/attention/current.json', { selected: [{ ref: 'sample', query: '追踪测试', source_id: 'feed' }] })
save('wiki/entities/persons/样本研究者/index.md', '# 样本研究者\n\n研究者的公开介绍')
save('wiki/entities/persons/样本研究者/timeline.md', '早期经历样本')
save('cortexOS/pending/q-20261224-2.json', { id: 'q-20261224-2', question: '雨燕如何辨认方向', since: last, status: 'open',
  events: [{ at: last + 'T11:00:00Z', note: '观察飞行记录' }] })
save('learningOS/personal/events.jsonl', { event_id: 'e1', type: 'desk.set', value: {
  kind: 'research', id: 'q-20261224-2', title: '待复核的判断', action: 'yes', link: '/research/q-20261224-2',
} })
save('learningOS/personal/receipts.jsonl', { event_id: 'e1', status: 'applied' })

mkdirSync(join(base, 'hci/data'), { recursive: true })
const atlas = new DatabaseSync(join(base, 'hci/data/atlas.sqlite'))
try {
  atlas.exec(`
    CREATE TABLE topics(id, family, label, en, description, parent, n);
    CREATE TABLE tags(tid, pid, score);
    CREATE TABLE scholars(id INTEGER PRIMARY KEY, name, affiliation, alias, bio, links, localName, keywords, n, deep);
    CREATE TABLE institutions(id INTEGER PRIMARY KEY, name, en, country, abbr, alias, n, people);
    CREATE TABLE affiliations(org, kind);
    CREATE TABLE membership(aid, org, rank);
    CREATE TABLE byline(pid, aid, seq);
    CREATE TABLE studies(pid, detail);
    CREATE TABLE pains(pid, number, pain, need, role, body, goal, tier);
    CREATE TABLE questions(pid, number, tid, body, kind, note);
    CREATE TABLE papers(id TEXT PRIMARY KEY, title, en, year INTEGER, venue, category, doi, award, brief, overview, problem, method, authorText, origin, legacy INTEGER, match, href, video, cause);
    CREATE TABLE observation(id INTEGER PRIMARY KEY, pid, number, role, method, confidence, cluster);
    CREATE TABLE pain_locations(pid, number, locations);
    INSERT INTO topics VALUES ('birds','fields','视觉辅助','Visual Assistance','观察者的任务',NULL,2);
    INSERT INTO scholars VALUES (1,'Example',1,NULL,'样本作者经历',NULL,'样本作者',NULL,2,0);
    INSERT INTO institutions VALUES (1,'样本实验室','Lab','CN',NULL,NULL,2,1);
    INSERT INTO membership VALUES (1,1,1);
    INSERT INTO affiliations VALUES (1,'高校与学校');
    INSERT INTO papers(id,title,en,year,venue,category,doi,award,brief,overview,problem,method,authorText) VALUES ('p1','天际线标注','Paper A',2026,'CHI','research','10.1145/123.111',NULL,'论文甲摘要','论文甲发现','甲问题','甲方法','[]'),
                              ('p2','雨燕飞行轨迹','Paper B',2025,'UIST','research','10.1145/123.222',NULL,'论文乙摘要','论文乙发现','乙问题','乙方法','[]');
    INSERT INTO tags VALUES ('birds','p1',1),('birds','p2',1);
    INSERT INTO studies VALUES ('p1','{}'), ('p2','{}');
    INSERT INTO byline VALUES ('p1',1,1),('p2',1,1);
  `)
} finally { atlas.close() }
