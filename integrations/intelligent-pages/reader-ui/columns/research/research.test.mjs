import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { buildSync } from 'esbuild'
import { createReader } from '../../../reader-service/service.mjs'

const built = buildSync({
  stdin: {
    loader:'tsx', resolveDir:fileURLToPath(new URL('.',import.meta.url)), contents:`
      import { renderToReadableStream } from 'react-dom/server'
      import Research from './index'
      export {decisionKey, decisionSchema, appendDecision} from './decision-controls'
      export {LocalStore, internalLink} from './local-store'
      export {participationSchema, editParticipation} from './participation'
      export {timeline} from './choices'
      import { ReaderHost, defaults } from '../../host'
      import { ReaderQueryContext, ReaderQueries } from '../../ui/runtime/client-query'
      import { ReaderNavigationContext } from '../../ui/runtime/client-router'
      export async function render(call, page) {
        const url = new URL(page, 'https://reader.invalid')
        const host = { call, sourceId:'example',settings: defaults, notify() {}, patch() {} }
        const nav = { selection:new Map(), search:url.search, url:page, pathname:url.pathname, hash:url.hash }
        const cache = new ReaderQueries(call)
        const stream = await renderToReadableStream(
          <ReaderHost.Provider value={host}>
            <ReaderNavigationContext.Provider value={nav}>
              <ReaderQueryContext.Provider value={cache}>
                <Research url={url}/>
              </ReaderQueryContext.Provider>
            </ReaderNavigationContext.Provider>
          </ReaderHost.Provider>
        )
        return (await new Response(stream).text()).replaceAll('<!-- -->', '')
      }
    `
  },
  bundle:true, platform:'node', jsx:'automatic', format:'cjs', write:false,
  loader:{'.css':'empty'}, external:['react','react/jsx-runtime','react-dom/server'],
})
const mod = {exports:{}}
Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url))
const {render} = mod.exports


const {decisionKey,decisionSchema,appendDecision,timeline,LocalStore,internalLink,participationSchema,editParticipation} = mod.exports
const target = {kind:'stance',id:'sample',version:1,title:'判断第一版',link:'/research/judgment-sample?v=1',action:'yes',reason:'依据一'}
const decision = (patch={}) => ({...target,...patch})
test('reading, pitch and history reuse the same versioned decisions without losing sibling kinds', async () => {
  const values = new Map()
  const host = async (op,key,value) => {
    if (op === 'get') return structuredClone(values.get(key))
    assert.equal(op,'set')
    await Promise.resolve()
    values.set(key,structuredClone(value))
    return true
  }
  const a = new LocalStore(host,'source-A',decisionSchema)
  const b = new LocalStore((...args) => host(...args),'source-A',decisionSchema)
  const c = new LocalStore(host,'source-B',decisionSchema)
  const off = b.subscribe(() => {})
  await Promise.all([a.reload(),b.reload(),c.reload()])
  await Promise.all([
    a.update(value => appendDecision(value,target,'one')),
    b.update(value => appendDecision(value,decision({kind:'pitch'}),'two')),
    a.update(value => appendDecision(value,decision({version:2}),'three')),
  ])
  await b.reload()
  assert.equal(b.snapshot().data.records.length,3)
  assert.equal(c.snapshot().data.records.length,0)
  await b.update(value => appendDecision(value,decision({version:2,action:'reset'}),'four'))
  await a.update(value => appendDecision(value,target,'one'))
  const rows = timeline([],a.snapshot().data.records)
  assert.equal(rows.length,4)
  assert.deepEqual(rows.filter(row => row.current).map(r => r.event).sort(),['four','one','two'])
  assert.equal(rows.find(row => row.event === 'four').op,'revoke')
  assert.equal(rows.find(row => row.event === 'four').version,2)
  assert.notEqual(decisionKey(target),decisionKey(decision({version:2})))
  assert.equal(decisionKey(target),decisionKey(decision({version:'1'})))
  const raw = values.get('reader.decisions.v1.source-A')
  assert.equal(decisionSchema.parse(raw.records).records.length,4)
  const damaged = {version:1,records:[...raw.records,{broken:true}]}
  values.set('reader.decisions.v1.source-A',damaged)
  await assert.rejects(a.update(value => appendDecision(value,target,'five')),/格式异常/)
  assert.equal(values.get('reader.decisions.v1.source-A'),damaged)
  off()
})

test('retry after an ambiguous write replays the same event, and source feedback stays isolated', async () => {
  let saved
  const host = async (op,_key,value) => {
    if (op === 'get') return structuredClone(saved)
    saved = structuredClone(value)
    return {ok:false,error:'响应丢失'}
  }
  const store = new LocalStore(host,'source',decisionSchema)
  await store.reload()
  const save = value => appendDecision(value,target,'saved-once')
  await assert.rejects(store.update(save),/响应丢失/)
  await store.update(save)
  assert.equal(saved.records.length,1)
  const source = {...saved.records[0],current:true,effects:['已执行']}
  const result = timeline([source],saved.records)
  assert.equal(result.length,2)
  assert.deepEqual(result.find(r => r.origin === 'local').effects,[])
  assert.deepEqual(result.find(r => r.origin === 'source').effects,['已执行'])
  for (const href of ['https://other','//other','/\\host','/read/../x','/read/%2e%2e/x','javascript:foo']) assert.equal(internalLink(href),'')
  assert.equal(internalLink(target.link),target.link)
})

test('six rotating words exclude entities, cancelled words and duplicate choices', () => {
  let data = decisionSchema.parse(null)
  const follow = (id,action='yes') => { data = appendDecision(data,decision({kind:'follow',id,action})) }
  for (let i=0;i<6;i++) follow('term-' + i)
  follow('term-4')
  follow('entity-' + 'a'.repeat(24))
  assert.throws(() => follow('term-6'),/最多固定 6 个/)
  follow('term-1','no')
  follow('term-6')
  follow('term-6','reset')
  follow('term-7')
})

test('draft recovery, record retry and revocation keep the original version and unrelated drafts', () => {
  const ask = {reader_id:'judgment-example',type:'question.ask',target_version:1,event_id:'ask',text:'一条问题',
    at:'2025-03-17',title:'判断',href:'/research/judgment-example?v=1'}
  const challenge = {...ask,type:'challenge',event_id:'challenge',text:'旧版质疑'}
  const initial = participationSchema.parse(null)
  const drafted = editParticipation(editParticipation(initial,ask,'draft'),challenge,'draft')
  const read = participationSchema.parse(structuredClone(drafted))
  assert.equal(read.drafts.find(d => d.event_id === 'challenge').target_version,1)
  const next = editParticipation(read,challenge,'save')
  assert.deepEqual(next.drafts,[ask])
  assert.equal(editParticipation(next,challenge,'save'),next)
  const revoked = editParticipation(next,challenge,'revoke')
  assert.equal(revoked.records[0].target_version,1)
  assert.ok(revoked.records[0].revoked_at)
  assert.deepEqual(revoked.drafts,[ask])
  assert.throws(() => participationSchema.parse({version:1,drafts:[{}],records:[]}),/格式/)
})

function reader(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()),'ui-research-'))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const api = createReader(root)
  const call = async (method,params) => {
    assert.equal(method,'readerQuery')
    const result = await api[method](params)
    assert.equal(result.ok,true,JSON.stringify(params) + ': ' + result.error)
    return result
  }
  const put = (path,record) => {
    const name = join(root,path)
    mkdirSync(dirname(name),{recursive:true})
    writeFileSync(name,typeof record === 'string' ? record : JSON.stringify(record))
  }
  return {put,page:url => render(call,url)}
}

test('native today, board, decisions, pinned questions and missions render through the read-only RPC bridge', async t => {
  const {put,page} = reader(t)
  const day = '2025-03-17'
  const id = 'q-20250317-1'
  put('cortexOS/pending/' + id + '.json',{id,since:day,question:'同一来源能否复查？',status:'open',
    events:[{kind:'answer',round:1,at:day+'T11:00:00Z',note:'仍需另一份来源'}],facets:[{text:'适用范围',required:true}]})
  put('cortexOS/index.json',{judgments:[{id:'sample',version:2,lifecycle:'published',headline:'第二版'}]})
  for (const version of [1,2]) {
    put('cortexOS/judgments/sample/versions/0000000'+version+'.json',{id:'sample',version,base_version:version-1,
      saved_at:day+'T10:00:00Z',record:{lifecycle:'published',headline:version===1 ? '第一版' : '第二版',statement:'判断正文'+version}})
  }
  put('researchOS/missions/task/versions/00000001.json',{version:1,record:{mission_id:'task',question:'核对实际情况',
    validation:{criteria:[{id:'C1',rule:'要有反例'}],observations:[{kind:'real',result:'观察实例'}]}}})
  put('learningOS/personal/weread/研究选读/'+day+'.json',{day,stories:[{id:'story',title:'当天选读'}]})
  put('runs/pipeline/'+day+'/research/selection.json',{date:day,items:[{id,title:'选读事项',state:'queued',pending_id:id}]})
  put('learningOS/personal/events.jsonl',{event_id:'history-one',type:'desk.set',recorded_at:day+'T10:30:00Z',
    value:{title:'先查原件',id,kind:'research',action:'yes',link:'/research/'+id}})
  put('learningOS/personal/receipts.jsonl',{event_id:'history-one',status:'applied'})
  const routes = [
    ['/today?day='+day,/当天选读/],['/today',/今天需要你判断/],['/research',/同一来源能否复查/],
    ['/research?view=board&day='+day,/选读事项/],['/research?view=map&item=test',/文章与研究的关联/],
    ['/research?view=map&day='+day+'&signal=abc',/指定日期没有可核对/],
    ['/research?view=changes',/第二版/],['/research?view=missions',/自主发现与专项研究/],
    ['/research/'+id,/仍需另一份来源/],['/research/judgment-sample?v=1',/对第 1 版判断提出质疑/],
    ['/research/judgment-sample?v=2',/与第 1 版对照/],['/research/mission-task?v=1',/观察实例/],
    ['/decisions?event=history-one',/判断后的研究进展/],['/decisions',/先查原件/],
  ]
  for (const [url,pattern] of routes) {
    const html = await page(url)
    assert.match(html,pattern,url)
    assert.doesNotMatch(html,/<(?:script|webview|iframe)\b/)
  }
})

