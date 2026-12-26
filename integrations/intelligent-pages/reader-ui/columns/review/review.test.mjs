import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { buildSync } from 'esbuild'
import { Library, sha } from '../../../reader-service/library.mjs'
import { reportQueries } from '../../../reader-service/reports.mjs'
import { statusQueries } from '../../../reader-service/columns/status.mjs'
import { participation } from '../../../reader-service/columns/research-activity.mjs'
import { articleReviewQueries } from '../../../reader-service/columns/article-review.mjs'
import { encodeStructured } from '../../../reader-service/structured-wire.mjs'
import { seedReader } from '../../../../../examples/project-apps/reference-fixtures/index.mjs'

const bundle = buildSync({
  stdin: {
    loader:'tsx', resolveDir:fileURLToPath(new URL('.', import.meta.url)), contents:`
      import { renderToReadableStream } from 'react-dom/server'
      import { ArticleReview, IntoResearch } from './index'
      import { BoundSourceLinks } from '../../ui/views/SourceView'
      import { ReaderHost, defaults } from '../../host'
      import { ReaderQueryContext, ReaderQueries } from '../../ui/runtime/client-query'
      import { ReaderNavigationContext } from '../../ui/runtime/client-router'
      export async function render(call,item) {
        const host = { call, sourceId:'fixture', settings:defaults, notify() {}, patch() {} }
        const nav = { selection:new Map(), search:'', pathname:'/read/' + item.id, hash:'#review', refresh() {} }
        const stream = await renderToReadableStream(
          <ReaderHost.Provider value={host}>
            <ReaderNavigationContext.Provider value={nav}>
              <ReaderQueryContext.Provider value={new ReaderQueries(call)}>
                <IntoResearch item={item}/>
                <ArticleReview item={item}><BoundSourceLinks id={item.id}/></ArticleReview>
              </ReaderQueryContext.Provider>
            </ReaderNavigationContext.Provider>
          </ReaderHost.Provider>
        )
        return (await new Response(stream).text()).replaceAll('<!-- -->','')
      }
    `
  },
  bundle:true, platform:'node', jsx:'automatic', format:'cjs', write:false,
  loader:{'.css':'empty'}, external:['react','react/jsx-runtime','react-dom/server'],
})
const mod = { exports:{} }
Function('module','exports','require',bundle.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url))
const { render } = mod.exports

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'reader-review-ui-')))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const {last,ids} = seedReader(root)
  const brief = ids[last].brief
  const claim = 'judgment-reading-resume'
  const db = new DatabaseSync(join(root,'learningOS/personal/weread/阅读站.sqlite'))
  const insert = db.prepare('INSERT INTO item(id,kind,grp,title,lead,day,ord,search,payload) VALUES (?,?,?,?,?,?,1,?,?)')
  insert.run(claim,'judgment','判断','恢复定位','',last,'','{}')
  insert.run('topic-local','topic','专题','私人内容','',last,'','{"private":true}')
  const bytes = '# 复核原件\n只读内容'
  const path = 'raw/bodies/' + last + '/0123456789abcdef-' + sha(bytes).slice(0,16) + '.md'
  mkdirSync(dirname(join(root,path)),{recursive:true})
  writeFileSync(join(root,path),bytes)
  db.prepare('INSERT INTO source VALUES (?,?)').run(brief,path)
  db.prepare('INSERT INTO source_file VALUES (?,?,?)').run(path,sha(bytes),'body')
  db.close()
  const log = (file,rows) => writeFileSync(join(root,'learningOS/personal/' + file + '.jsonl'),rows.map(r => JSON.stringify(r)).join('\n'))
  log('events',[
    {event_id:'event1',type:'question.ask',reader_id:brief,text:'这版如何定位',target_version:'entry@1'},
    {event_id:'event2',type:'question.ask',reader_id:'topic-local',text:'私人提问'},
  ])
  log('receipts',[
    {event_id:'event1',status:'queued',at:last,detail:'已收下'},
    {event_id:'event1',status:'resolved',at:last,detail:'已核对改版前后的段落'},
    {event_id:'event2',status:'queued',at:last,detail:'敏感回应'},
  ])
  const calls = []
  const call = async (method,request) => {
    assert.equal(method,'readerQuery')
    const library = new Library(root)
    try {
      const q = { ...articleReviewQueries(library), ...statusQueries(library),
        'columnResearch.participation':id => participation(library,id) }
      calls.push(request.method)
      assert.ok(Object.hasOwn(q,request.method))
      return {ok:true,wire:encodeStructured(q[request.method](...request.args))}
    } finally { library.close() }
  }
  const page = async (id,override = {}) => {
    const library = new Library(root)
    try { return await render(call,{...reportQueries(library)['data.detail'](id),...override}) }
    finally { library.close() }
  }
  return { brief,claim,page,calls }
}

test('文章标题和末尾复用同一次查询，展示历史版本、原件、问题、提问和严格匹配的回应',async t => {
  const {brief,page,calls} = fixture(t)
  const html = await page(brief)
  for (const label of ['问题回查','核对本地原件','复核原件','本文引用','关联问题与进度','同日浏览',
    '/research/judgment-reading-resume?v=1','/research/judgment-reading-resume?v=2',
    '/research/q-20261224-1','/research?view=map&amp;item=' + brief,'/today?day=2026-12-24',
    'id="review"','id="participate"','来源系统的提问与回应','这版如何定位','已核对改版前后的段落']) {
    assert.ok(html.includes(label),label)
  }
  assert.doesNotMatch(html,/私人提问|敏感回应|undefined/)
  assert.equal(calls.filter(c => c === 'columnReview.inspect').length,1)
  assert.equal(html.match(/id="review"/g).length,1)
  assert.equal(html.match(/id="participate"/g).length,1)
  assert.ok(html.indexOf('核对本地原件') < html.indexOf('id="participate"'))
})

test('判断页质疑锁定当前版本，私有和旧快照不查询原件或参与记录',async t => {
  const {page,calls,claim,brief} = fixture(t)
  const claimPage = await page(claim)
  assert.match(claimPage,/对第 2 版判断提出质疑/)
  assert.match(claimPage,/判断版本和反证/)
  for (const [id,override,text] of [['topic-local',{},'私人阅读内容'],[brief,{linkHash:'f'.repeat(64)},'暂时无法核对当前阅读版本']]) {
    calls.length = 0
    const html = await page(id,override)
    assert.ok(html.includes(text),text)
    assert.doesNotMatch(html,/私人提问|敏感回应|提问与质疑|核对本地原件|沿研究继续/)
    assert.deepEqual(calls,['columnReview.inspect'])
  }
})

