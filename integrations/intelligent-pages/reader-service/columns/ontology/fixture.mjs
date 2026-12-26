import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
const coreFile = (root) => join(root, 'Core-Ontology/dist/ontology_unified.sqlite')
const libraryFile = (reader) => join(reader, 'worldOS/library/library.sqlite')
const readerFile = (reader) => join(reader, 'learningOS/personal/weread/阅读站.sqlite')

const sha = 'a'.repeat(64)
export const current = 'doc.dimension.performance'
export const legacy = 'tech.dimension.performance'
export function createOntologyFixture(base) {
  const root = join(base, 'knowledge'),
    reader = join(base, 'reader')
  const create = (file, sql) => {
    mkdirSync(dirname(file), { recursive: true })
    const db = new DatabaseSync(file)
    try {
      db.exec(sql)
    } finally {
      db.close()
    }
  }
  create(
    coreFile(root),
    `
 CREATE TABLE ontology_nodes(namespace,id,kind,label,status,source_file,payload_json);
 INSERT INTO ontology_nodes VALUES
 ('tech','${current}','Dimension','Performance','active','tech.json','{"definition":"测试维度","aliases":["测试简称"]}'),
 ('tech','duplicate','Technology','Model','active','tech.json','{"domain":"voice"}'),
 ('org','duplicate','Organization','Organization','active','org.json','{}');
 CREATE TABLE node_i18n(namespace,id,zh,en);
 INSERT INTO node_i18n VALUES ('tech','${current}','性能','Performance'),('tech','duplicate','模型','Model'),('org','duplicate','机构','Organization');
 CREATE TABLE node_parents(namespace,id,parent_namespace,parent_id);
 INSERT INTO node_parents VALUES('tech','duplicate','tech','${current}');
 CREATE TABLE node_redirects(namespace,id,target_namespace,target_id);
 CREATE TABLE combination_links(namespace,combination_id,target_namespace,target_id,axis);
 CREATE TABLE cross_bridges(from_ref,to_ref,relation,rationale);
 INSERT INTO cross_bridges VALUES('org:duplicate','tech:duplicate','生产','显式登记');
 CREATE TABLE world_state_records(id,summary,bucket);
 CREATE TABLE event_ontology_links(event_id,namespace,node_id);
 INSERT INTO event_ontology_links VALUES ('event','tech','duplicate');`,
  )
  create(
    libraryFile(reader),
    `
 CREATE TABLE readings(run,record_id,date,title,raw_path,file_sha256,url,run_date,ontology_version);
 INSERT INTO readings VALUES ('R','source','2026-03-04','同标题','a.md','${sha}','https://example.test','2026-05-01','v2'),
 ('R','older','2025-01-01','历史资料','old.md','${sha}','https://example.test','2026-05-01','v1');
 CREATE TABLE statements(id,run,record_id,statement,current,evidence,epistemic_status);
 INSERT INTO statements VALUES ('s1','R','source','已发表的说法',1,'[{"quote":"原句"}]','source_reported_unverified'),
 ('s2','R','older','历史观点',0,'[]','source_reported_unverified');
 CREATE TABLE statement_tags(statement_id,node_id,view,result);
 INSERT INTO statement_tags VALUES ('s1','${legacy}','tech','matched'),('s1','${current}','tech','matched'),
 ('s1','duplicate','org','matched'),('s1','duplicate','tech','unmatched'),
 ('s1','tech.dimension.unrecognized','tech','matched'),('s2','${legacy}','tech','matched');`,
  )
  create(
    readerFile(reader),
    `
 CREATE TABLE source(id,path);
 INSERT INTO source VALUES('same','a.md'),('same-hash','b.md'),('stale','old.md');
 CREATE TABLE source_file(path,sha256);
 INSERT INTO source_file VALUES('a.md','${sha}'),('b.md','${sha}'),('old.md','${'b'.repeat(64)}');
 CREATE TABLE item(id,title,kind,day);
 INSERT INTO item VALUES('same','原文','report','2026-03-04'),('same-hash','同文异址','report','2026-03-04'),('stale','新版本','report','2025-01-01');
 ALTER TABLE item ADD COLUMN payload DEFAULT '{}';`,
  )
  const world = join(root, 'World-State')
  mkdirSync(join(world, 'data/events'), { recursive: true })
  writeFileSync(
    join(world, 'domains.json'),
    JSON.stringify({
      domains: [{ id: 'voice', label: '语音', l1_refs: { tech: [current] } }],
      years: { from: 2010, until: 2026 },
    }),
  )
  writeFileSync(
    join(world, 'data/events/sample.jsonl'),
    JSON.stringify({
      id: 'event',
      name: '发布',
      occurred_at: '2021-04-02',
      extensions: { ws: { domains: ['voice'] } },
      participants: [
        { ref_kind: 'entity', ref: { namespace: 'org', id: 'duplicate' } },
        { ref_kind: 'provisional', label: '机构' },
      ],
    }),
  )
  return { root, reader }
}
