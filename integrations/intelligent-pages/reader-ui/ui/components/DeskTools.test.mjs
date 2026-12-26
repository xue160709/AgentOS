// Native React rendering and scoped read-only queries against temporary synthetic records.
import test from 'node:test'
import React from 'react'
import Renderer from 'react-reconciler'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { buildSync } from 'esbuild'
import { Library } from '../../../reader-service/library.mjs'
import { encodeStructured } from '../../../reader-service/structured-wire.mjs'
import { deskQueries } from '../../../reader-service/columns/desk.mjs'
import { deliveryQueries } from '../../../reader-service/delivery.mjs'
import { linkQueries } from '../../../reader-service/links.mjs'
import { seedReader } from '../../../../../examples/project-apps/reference-fixtures/index.mjs'

const bundle = buildSync({
  stdin: {
    loader: 'tsx', resolveDir: fileURLToPath(new URL('.', import.meta.url)), contents: `
      import { renderToReadableStream } from 'react-dom/server'
      import { Bookmarks, Choose, Save, ReaderTools } from './DeskTools'
      export { Bookmarks, Choose, Save, ReaderTools, ReaderHost, defaults, ReaderQueries, ReaderQueryContext, ReaderNavigationContext }
      export { savedMarkdown, exportSaved } from './DeskTools'
      export { bookmark, itemURL, updateMarks, verifiedPin } from './DeskMarks'
      export { createPageSession } from '../../../writing-ui/bridge'
      import { ReaderHost, defaults } from '../../host'
      import { ReaderQueryContext, ReaderQueries } from '../runtime/client-query'
      import { ReaderNavigationContext } from '../runtime/client-router'
      export async function render(call, page, options = {}) {
        const url = new URL(page, 'https://reader.invalid')
        const host = { call, settings: { ...defaults, saved: options.saved || [] }, sharedDesk: options.shared, notify() {}, patch() {} }
        const nav = { selection:new Map(options.filters), search:url.search, url:page, pathname:url.pathname, hash:url.hash,
          hasOrigin:true, returnLabel:'返回研究' }
        const cache = new ReaderQueries(call)
        const stream = await renderToReadableStream(
          <ReaderHost.Provider value={host}>
            <ReaderNavigationContext.Provider value={nav}>
              <ReaderQueryContext.Provider value={cache}>
                {options.item ? <><Save item={options.item} full/><Choose item={options.item} angle={options.angle}/></> :
                  <Bookmarks view={url.searchParams.get('view') || undefined}
                    localParticipation={<aside>本地参与记录区</aside>} />}
              </ReaderQueryContext.Provider>
            </ReaderNavigationContext.Provider>
          </ReaderHost.Provider>
        )
        return (await new Response(stream).text()).replaceAll('<!-- -->', '')
      }
    `,
  },
  bundle: true, platform: 'node', jsx: 'automatic', format: 'cjs', write: false,
  loader: { '.css': 'empty' }, external: ['react', 'react/jsx-runtime', 'react-dom/server'],
})
const mod = { exports: {} }
Function('module', 'exports', 'require', bundle.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url))
const { render, createPageSession, bookmark, itemURL, updateMarks, verifiedPin, savedMarkdown, exportSaved } = mod.exports
const at = '2026-12-24T12:00:00+08:00'
const personal = 'learningOS/personal/'

function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'reader-desk-ui-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { last, ids } = seedReader(root)
  const brief = ids[last].brief
  const put = (file, data) => {
    const path = join(root, personal + file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data))
  }
  const parent = { event_id: 'parent', type: 'viewpoint.add', status: 'in_progress', at, text: '参与原文' }
  const child = { event_id: 'child', type: 'question.ask', status: 'queued', at, text: '关联提问原文' }
  const receipt = { event_id: 'finished', type: 'judgment.propose', status: 'resolved', at, text: '处理完的原文' }
  const records = [
    { ...parent, children: [child], split: { awaiting_confirmation: [{ text: '待确认的观点' }] } },
    { ...child, candidates: [{ text: '待核对的线索' }] },
    { ...receipt, refs: ['cortexOS/judgments/reading-resume/versions/00000001.json'] },
  ]
  put('receipts.jsonl', records.map(r => JSON.stringify(r)).join('\n'))
  put('views/home.json', {
    generated_at: at, open_actions: [
      { id: 'P-' + last + '-5', date: last, status: 'presented', text: '个人行动内容' },
      { id: 'P-' + last + '-6', date: '2026-12-23', text: '日期冲突' },
    ], pending: [parent, child], recent_receipts: [receipt], research_agenda: 3,
  })
  put('views/research_agenda.json', { items: [
    { why: 'interested', judgment: 'reading-resume', since: at },
    { why: 'challenge', judgment: 'reading-resume', version: 1, text: '历史质疑' },
    { why: 'question', pending_id: 'q-20261224-1' },
  ] })
  const db = new DatabaseSync(join(root, personal + 'weread/阅读站.sqlite'))
  const data = JSON.parse(db.prepare('select payload from item where id=?').get(brief).payload)
  data.md += '\n- [ ] 〔P-' + last + '-5〕个人行动内容\n'
  db.prepare('update item set payload=? where id=?').run(JSON.stringify(data), brief)
  db.close()
  const exports = []
  const call = createPageSession(async (method, request) => {
    if (method === 'exportMarkdown') { exports.push(request); return true }
    assert.equal(method, 'readerQuery')
    const library = new Library(root)
    try {
      const queries = { ...deskQueries(library), ...deliveryQueries(library), ...linkQueries(library) }
      const wires = []
      for (const { method, args = [] } of request.batch || [request]) {
        assert.ok(Object.hasOwn(queries, method))
        wires.push(encodeStructured(await queries[method](...args)))
      }
      return request.batch ? { ok: true, wires } : { ok: true, wire: wires[0] }
    } finally { library.close() }
  })
  t.after(() => call.dispose())
  return { put, brief, call, exports, page: (path, options) => render(call, path, options) }
}

test('all tabs, action anchors, date mismatch and verified historical links render distinctly', async t => {
  const { page, brief } = fixture(t)
  const actions = await page('/desk')
  for (const label of ['收藏与笔记', '素材与关联', '未结行动', '参与进度', '最近回执', '研究议程', '个人行动内容',
    '行动编号与日期无法对应', '返回研究', '2026-12-24 12:00']) assert.ok(actions.includes(label), label)
  assert.ok(actions.includes('/read/' + brief + '#P-2026-12-24-5'))
  assert.doesNotMatch(actions, /#P-2026-12-24-6|参与原文|历史质疑|处理完的原文/)
  assert.match(await page('/desk?view=links#actions'), /个人行动内容/)
  const agenda = await page('/desk?view=agenda')
  for (const link of ['/research/judgment-reading-resume?v=2', '/research/judgment-reading-resume?v=1',
    '/research/q-20261224-1', '历史质疑']) assert.ok(agenda.includes(link), link)
  const receipts = await page('/desk?view=receipts')
  assert.match(receipts, /查看判断第 1 版/)
  assert.match(receipts, /judgment-reading-resume\?v=1/)
  assert.doesNotMatch(receipts, /judgment-reading-resume\?v=2|本地参与记录区|个人行动内容/)
})

test('scoped activity filters survive a return and local participation stays separate from source receipts', async t => {
  const { page, put } = fixture(t)
  const all = await page('/desk?view=participation')
  for (const text of ['本地参与记录区', '查看待确认命题', '关联提问 · 排队中', '查看候选线索', '处理中', '处理状态'])
    assert.ok(all.includes(text), text)
  const filtered = await page('/desk?view=participation', { filters: [
    ['desk:participation:query', '待核对的线索'], ['desk:participation:status', 'queued'],
  ] })
  assert.match(filtered, /关联提问原文/)
  assert.doesNotMatch(filtered, /参与原文|查看待确认命题/)
  put('views/home.json', 'partial')
  const local = await page('/desk?view=participation')
  assert.match(local, /本地参与记录区/)
  assert.match(local, /暂无可读取的行动与参与记录/)
  assert.doesNotMatch(local, /参与原文/)
})

test('personal source records never appear in saved notes, links or Markdown exports', async t => {
  const { page, call, brief, exports } = fixture(t)
  const item = {
    id: brief, kind: 'report', title: '从一份原稿开始核对', grp: '情报日报', day: '2026-12-24',
    linkHash: '0'.repeat(64),
  }
  const angle = { name: '人物采访', plan: '先联系作者' }
  const old = { ...bookmark(item), note: '私人的采写笔记', angle }
  const notes = await page('/desk?view=saved', { shared: true, saved: [old] })
  for (const text of ['私人的采写笔记', '人物采访', '先联系作者', '取消所选写法', '在同一资料库的阅读项目间共享'])
    assert.ok(notes.includes(text), text)
  assert.doesNotMatch(notes, /个人行动内容|参与原文|历史质疑/)
  assert.match(await page('/desk?view=links'), /素材和关联仅保存在本项目/)
  const existing = await page('/desk', { item, angle, saved: [old] })
  assert.match(existing, /已选到书桌/)
  assert.match(existing, /已在书桌/)
  const changed = { ...item, linkHash: '1'.repeat(64) }
  assert.match(await page('/desk', { item: changed, angle, saved: [old] }), /加入书桌/)
  assert.ok(await exportSaved(call, [old]))
  assert.match(exports[0].text, /### 人物采访\n\n先联系作者\n\n私人的采写笔记/)
  assert.doesNotMatch(exports[0].text, /回到资料|个人行动内容|参与原文|历史质疑/)
  const unpinned = bookmark({ ...item, linkHash: '' })
  assert.ok(await exportSaved(call, [unpinned]))
  assert.ok(exports[1].text.includes('[回到资料](/read/' + brief + ')'))
})

test('reused source IDs keep separate notes, moved items need a verified hash, and native links retain their version', () => {
  const original = { id: 'story-1', kind: 'story', title: '我的选题', day: '2026-12-24', linkHash: 'a'.repeat(64) }
  const old = { ...bookmark(original), note: '旧稿' }
  const recent = bookmark({ ...original, linkHash: 'b'.repeat(64) })
  const all = updateMarks([old], undefined, recent)
  assert.ok(all[0].slot)
  const updated = updateMarks(all, all[0], { ...all[0], note: '新稿' })
  assert.deepEqual(updated.map(x => x.note), ['新稿', '旧稿'])
  assert.deepEqual(updateMarks(updated, updated[0], null), [old])
  const moved = { status: 'moved', pin: { ...old.pin, id: 'story-7' } }
  assert.equal(verifiedPin(old, moved)?.id, 'story-7')
  assert.equal(verifiedPin(recent, moved), undefined)
  assert.ok(savedMarkdown([old], [moved]).includes('[回到资料](/read/story-7)'))
  for (const url of ['/research/judgment-example?v=3#participate', '/today?day=2026-12-24#topic',
    '/attention/entity/author', '/hci?tab=papers&focus=1', '/worldState?tab=changes', '/Ontology?id=task']) {
    const mark = bookmark({ id: 'native-article', title: '研究', url })
    assert.equal(mark.url, url)
    assert.ok(savedMarkdown([mark]).includes('[回到资料](' + url + ')'))
  }
  for (const url of ['https://invalid.test', '//invalid.test', '/research/../writing', '/writing?file=other',
    '/%2Fexternal', '/research/%2e%2e', 'javascript:alert(0)', '/read/other', '/today\n//invalid'])
    assert.equal(itemURL({ id: 'safe-id', url }), '/read/safe-id')
})

// Exercise actual submit/cancel handlers without a browser, a desktop session or host storage.
const { DefaultEventPriority } = createRequire(import.meta.url)('react-reconciler/constants')
const noop = () => {}, never = () => false, hostContext = {}
const append = (p,n) => { remove(p,n); p.children.push(n) }
const insert = (p,n,b) => { remove(p,n); p.children.splice(p.children.indexOf(b),0,n) }
const remove = (p,n) => { const i = p.children.indexOf(n); if (i >= 0) p.children.splice(i,1) }
let priority = 0
const renderer = Renderer({
  supportsMutation:true, isPrimaryRenderer:false, supportsPersistence:false, supportsHydration:false,
  getRootHostContext:()=>hostContext, getChildHostContext:p=>p, getPublicInstance:n=>n,
  prepareForCommit:noop, resetAfterCommit:noop, preparePortalMount:noop,
  createInstance:(type,props)=>({type,props,children:[],isConnected:true,closest:()=>null,
    getRootNode:()=>({}),ownerDocument:{getSelection:()=>null}}),
  createTextInstance:text=>({text,children:[]}), shouldSetTextContent:never,
  appendInitialChild:append, finalizeInitialChildren:never,
  appendChild:append, appendChildToContainer:append, insertBefore:insert, insertInContainerBefore:insert,
  removeChild:remove, removeChildFromContainer:remove, clearContainer:p=>{p.children=[]},
  commitUpdate:(n,t,old,props)=>{n.props=props}, commitTextUpdate:(n,a,b)=>{n.text=b},
  resetTextContent:noop, hideInstance:noop, hideTextInstance:noop, unhideInstance:noop, unhideTextInstance:noop,
  scheduleTimeout:setTimeout, cancelTimeout:clearTimeout, noTimeout:-1,
  getCurrentUpdatePriority:()=>priority,setCurrentUpdatePriority:v=>priority=v,resolveUpdatePriority:()=>priority||DefaultEventPriority,
  supportsMicrotasks:true, scheduleMicrotask:queueMicrotask, maySuspendCommit:never, maySuspendCommitOnUpdate:never,
  maySuspendCommitInSyncRender:never, preloadInstance:()=>true,startSuspendingCommit:noop,suspendInstance:noop,
  waitForCommitToBeReady:()=>null,getSuspendedCommitReason:()=>null,
  trackSchedulerEvent:noop,resolveEventType:()=>null, resolveEventTimeStamp:()=>-1, shouldAttemptEagerTransition:never,
  detachDeletedInstance:noop, resetFormInstance:noop, NotPendingTransition:null,HostTransitionContext:React.createContext(null),
})

function noteEditor(t, page, extra = {}) {
  const { Bookmarks, ReaderTools, ReaderHost, defaults, ReaderQueries, ReaderQueryContext, ReaderNavigationContext } = mod.exports
  const root = {children:[]}
  const fail = e => { throw e }
  const tree = renderer.createContainer(root,1,null,false,null,'',fail,fail,fail,noop)
  const citations = []
  const call = createPageSession(async (method, payload) => {
    if (method === 'cite') { citations.push(payload); return true }
    assert.equal(method,'get')
    return null
  })
  const cache = new ReaderQueries(call)
  cache.set('columnDesk.summary[]',{status:'resolved',value:{actionCount:0,agenda:0,receiptCount:0,pending:0}})
  const nav = {selection:new Map(),hash:'',pathname:'/desk',search:''}
  const item = {id:'story-1',kind:'story',title:'复查资料',day:'2026-12-24',url:'/today?day=2026-12-24&story=story-1',...extra}
  const saved = {...bookmark(item),note:'已保存的笔记',angle:{name:'第一种',plan:'采访'}}
  const writes = [], notices = []
  let settings = {...defaults,saved:[saved]}
  let sourceId = 'library-a'
  let legacy = false
  const h = React.createElement
  const renderPage = () => {
    const host = { call, sourceId, settings, notify:s => notices.push(s), patch }
    const content = page === 'article' ? h(ReaderTools,{item,source:'正文'},'正文') : h(Bookmarks,{view:'saved'})
    renderer.updateContainerSync(h(ReaderHost.Provider,{value:host},
      h(ReaderNavigationContext.Provider,{value:nav},h(ReaderQueryContext.Provider,{value:cache},content))),tree,null,noop)
  }
  function patch(update) {
    const started = sourceId
    const pending = Promise.withResolvers()
    const commit = ok => {
      if (ok && started === sourceId) {
        settings = {...settings,...update}
        renderPage()
      }
      pending.resolve(ok)
    }
    writes.push({update,commit,reject:pending.reject})
    if (legacy) { commit(true); return }
    return pending.promise
  }
  const nodes = node => [node,...node.children.flatMap(nodes)]
  const find = label => nodes(root).find(n => n.props?.['data-mm-label'] === label)
  const get = label => {
    const field = find(label)
    assert.ok(field,'缺少控件 ' + label)
    return field.props
  }
  async function change(run) {
    await React.act(async () => {
      renderer.flushSyncFromReconciler(run)
    })
  }
  const click = label => change(() => {
    const button = get(label)
    assert.ok(!button.disabled,label)
    button.onClick({preventDefault:noop})
  })
  const field = page === 'article' ? '阅读笔记' : '书桌笔记'
  const open = () => click(page === 'article' ? '笔记' : '编辑笔记')
  const type = value => change(() => get(field).onChange({currentTarget:{value}}))
  const submit = () => {
    const event = {preventDefault:noop,currentTarget:{reportValidity:()=>true}}
    nodes(root).find(n => n.type === 'form').props.onSubmit(event)
  }
  const prior = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  React.act(() => renderer.flushSyncFromReconciler(renderPage))
  t.after(() => {
    React.act(() => renderer.flushSyncFromReconciler(() => renderer.updateContainerSync(null,tree,null,noop)))
    if (prior === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT
    else globalThis.IS_REACT_ACT_ENVIRONMENT = prior
    call.dispose()
  })
  return {writes,notices,citations,get,find,field,open,click,type,submit,change,
    saved:() => settings.saved, legacy:() => {legacy = true},
    switchSource:() => change(() => {sourceId = 'library-b'; renderPage()})}
}

test('未选中读书笔记正文时仅摘录书中原文，不带个人想法或书桌笔记', async t => {
  const ui = noteEditor(t,'article',{kind:'note',url:'/read/story-1',
    blocks:[{title:'我的想法',body:'不在引用中'},{quote:'保留的书中原文'}]})
  await ui.click('加入待引用')
  assert.equal(ui.citations.length,1)
  assert.equal(ui.citations[0].text,'保留的书中原文')
  assert.doesNotMatch(JSON.stringify(ui.citations),/不在引用中|已保存的笔记/)
})

test('读书笔记没有可摘录原文时不自动传出评论', async t => {
  const ui = noteEditor(t,'article',{kind:'note',url:'/read/story-1',blocks:[{title:'我的想法',body:'不传出'}]})
  await ui.click('加入待引用')
  assert.equal(ui.citations.length,0)
  assert.match(ui.notices.at(-1),/选中需要引用的正文/)
})

for (const page of ['article','desk']) {
  test(page + ' 笔记保存失败保留原文和编辑框，拒绝重复提交并允许重试',async t => {
    const ui = noteEditor(t,page)
    await ui.open()
    await ui.type('  这一段还没有写完  ')
    await ui.change(() => {
      const cancel = ui.get('取消编辑').onClick
      ui.submit()
      ui.submit()
      cancel()
    })
    assert.equal(ui.writes.length,1)
    assert.equal(ui.get(ui.field).disabled,true)
    assert.equal(ui.get('保存笔记').disabled,true)
    assert.equal(ui.get('取消编辑').disabled,true)
    assert.equal(ui.saved()[0].note,'已保存的笔记')
    await ui.change(() => ui.writes[0].commit(false))
    assert.equal(ui.get(ui.field).value,'  这一段还没有写完  ')
    assert.equal(ui.get('保存笔记').disabled,false)
    await ui.change(ui.submit)
    await ui.change(() => ui.writes[1].reject(new Error('本地写入被拒绝')))
    assert.equal(ui.get(ui.field).value,'  这一段还没有写完  ')
    assert.match(ui.notices.at(-1),/本地写入被拒绝/)
    assert.equal(ui.saved()[0].note,'已保存的笔记')
    await ui.type('确认后的笔记')
    await ui.change(ui.submit)
    assert.equal(ui.get(ui.field).value,'确认后的笔记')
    await ui.change(() => ui.writes[2].commit(true))
    assert.equal(ui.saved()[0].note,'确认后的笔记')
    assert.equal(ui.saved()[0].angle.plan,'采访')
    assert.equal(ui.find(ui.field),undefined)
  })

  test(page + ' 迟到的成功回执不会关闭新资料的编辑器，旧同步宿主仍可保存',async t => {
    const ui = noteEditor(t,page)
    await ui.open()
    await ui.type('旧资料笔记')
    await ui.change(ui.submit)
    await ui.switchSource()
    await ui.open()
    await ui.type('另一份资料的新笔记')
    await ui.change(() => ui.writes[0].commit(true))
    assert.equal(ui.get(ui.field).value,'另一份资料的新笔记')
    assert.equal(ui.saved()[0].note,'已保存的笔记')
    ui.legacy()
    await ui.change(ui.submit)
    assert.equal(ui.saved()[0].note,'另一份资料的新笔记')
    assert.equal(ui.find(ui.field),undefined)
  })
}

test('显式移除失败保留确认和已存笔记，重试成功才移除',async t => {
  const ui = noteEditor(t,'desk')
  await ui.click('移除')
  await ui.click('取消移除')
  assert.equal(ui.writes.length,0)
  await ui.click('移除')
  await ui.change(() => {
    const confirm = ui.get('确认移除').onClick
    const cancel = ui.get('取消移除').onClick
    confirm()
    confirm()
    cancel()
  })
  assert.equal(ui.writes.length,1)
  assert.equal(ui.get('取消移除').disabled,true)
  await ui.change(() => ui.writes[0].commit(false))
  assert.equal(ui.saved()[0].note,'已保存的笔记')
  await ui.click('确认移除')
  await ui.change(() => ui.writes[1].commit(true))
  assert.deepEqual(ui.saved(),[])
})
