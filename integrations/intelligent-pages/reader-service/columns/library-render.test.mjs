import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { buildSync } from 'esbuild'
import { createReader } from '../service.mjs'

// 只在新的临时目录构造资料，复用真实查询、结构化传输、React 栏目和阅读正文。
function seed(dir) {
  const root = join(dir, 'fixture')
  const file = join(root, 'learningOS/personal/weread/阅读站.sqlite')
  mkdirSync(dirname(file), { recursive:true })
  const db = new DatabaseSync(file)
  try {
    db.exec(`CREATE TABLE item(id TEXT PRIMARY KEY,kind TEXT,grp TEXT,title TEXT,lead TEXT,
        day TEXT,ord INTEGER,search TEXT,payload TEXT);
      CREATE TABLE meta(k TEXT PRIMARY KEY,v TEXT);
      INSERT INTO meta VALUES ('stats','{"edition":"2026-01-01","counts":{}}');
      CREATE TABLE edge(a TEXT,b TEXT,reason TEXT,weight INTEGER);
      CREATE TABLE source(id TEXT,path TEXT);
      CREATE TABLE source_file(path TEXT PRIMARY KEY,sha256 TEXT,proof TEXT);`)
    const insert = db.prepare("INSERT INTO item VALUES(?,?, '测试组',?,?, '2026-01-01',?,?,?)")
    const put = (id,kind,title,payload={},ord=1) =>
      insert.run(id,kind,title,'材料摘要',ord,title,JSON.stringify(payload))
    for(let i=1;i<=28;i++) put('quote-'+i,'quote','片段'+i,{blocks:[{title:'原文定位',body:'原书第七章'}]},i)
    put('note-1','note','示例书',{blocks:[{title:'章节名称'.repeat(240),quote:'书中原文',body:'作者甲'}]})
    put('future-01','future','研究方向',{growth:{status:'candidate'},research:{missions:[],gaps:[]}})
    put('need-1','need','需求示例',{blocks:[{title:'两难之间',body:'降低成本\n保证质量\n如何取舍？\n保持对照'}]})
    put('topic-T1','topic','索引中的题目')
  } finally { db.close() }
  const pool = join(root, 'runs/pipeline/futures/exploration/pool.json')
  mkdirSync(dirname(pool), {recursive:true})
  writeFileSync(pool,JSON.stringify({items:[{
    id:'Q1',date:'2026-01-01',question:'要先验证哪个问题？',decision:{status:'filed',target:'F-01'},
    refs:[{id:'quote-1',title:'可核对的线索'},{id:'missing',title:'没有对应条目的线索'}],
  }]}))
  return createReader(root)
}

async function renderer(dir) {
  const out = join(dir,'library.cjs')
  buildSync({
    outfile:out, bundle:true,platform:'node',format:'cjs',jsx:'automatic',loader:{'.css':'empty'},
    stdin:{loader:'tsx',resolveDir:fileURLToPath(new URL('../../reader-ui/',import.meta.url)),contents:`
      import { renderToReadableStream } from 'react-dom/server'
      import { ReaderHost,defaults } from './host'
      import { ReaderNavigationContext } from './ui/runtime/client-router'
      import { ReaderQueryContext,ReaderQueries } from './ui/runtime/client-query'
      import LibraryColumn from './columns/library'
      import { LibraryBody } from './columns/library/Reading'
      import { Body } from './ui/components/Article'
      import { detail,sourceFiles } from './ui/client/data'
      function Detail({id}) {
        const x=detail(id), sources=sourceFiles(id)
        const props={x,sources,md:x.md,shared:[]}
        return <LibraryBody {...props}><Body {...props}/></LibraryBody>
      }
      export async function render(url,call) {
        const nav={selection:new Map(),url:url.pathname+url.search,search:url.search,pathname:url.pathname,hash:url.hash}
        const host={settings:defaults,sourceId:'fixture',call}
        const cache=new ReaderQueries(call)
        const stream=await renderToReadableStream(
          <ReaderHost.Provider value={host}><ReaderNavigationContext.Provider value={nav}>
            <ReaderQueryContext.Provider value={cache}>
              {url.pathname.startsWith('/read/')?<Detail id={url.pathname.slice(6)}/>:<LibraryColumn url={url}/>}
            </ReaderQueryContext.Provider>
          </ReaderNavigationContext.Provider></ReaderHost.Provider>)
        return (await new Response(stream).text()).replaceAll('<!-- -->','')
      }`},
  })
  const { render } = (await import(pathToFileURL(out).href)).default
  const reader = seed(dir)
  return async path => {
    const html = await render(new URL(path,'https://reader.invalid'),async (method,request)=>{
      assert.equal(method,'readerQuery')
      const response = await reader.readerQuery(request)
      assert.equal(response.ok,true,response.error)
      return response
    })
    const anchors = Array.from(html.matchAll(/\sid="([^"]+)"/g), m=>m[1])
    assert.equal(new Set(anchors).size,anchors.length,'同一页面不应有重复段落锚点')
    return html
  }
}

test('本地栏目、专用正文、失效线索和长章节链接可由同一只读宿主完整渲染',async t=>{
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(),'reader-library-')))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const render = await renderer(dir)
  const first = await render('/library/quote')
  assert.match(first,/打开记录 片段24/)
  assert.doesNotMatch(first,/打开记录 片段25/)
  assert.match(first,/连续加载/)
  assert.match(await render('/library/quote?page=2'),/打开记录 片段25/)
  const book = await render('/library/note?view=books')
  assert.match(book,/示例书/)
  const note = await render('/read/note-1')
  const href = note.match(/href="([^"]+chapterRef=note-1)"/)?.[1]?.replaceAll('&amp;','&')
  assert.ok(href && href.length<4096)
  assert.match(await render(href),/书中原文/)
  assert.match(await render('/read/need-1'),/如何取舍？/)
  assert.match(await render('/read/future-01'),/研究与缺口/)
  assert.match(await render('/library/topic'),/索引中的题目/)
  const pool = await render('/library/future?tab=explore')
  assert.match(pool,/要先验证哪个问题？/)
  assert.match(pool,/href="\/read\/future-01"/)
  assert.match(pool,/href="\/read\/quote-1"/)
  assert.doesNotMatch(pool,/href="\/read\/missing"/)
})
