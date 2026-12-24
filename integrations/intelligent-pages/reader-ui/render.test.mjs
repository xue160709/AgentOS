// Render the real React pages against the read-only service and deterministic fixtures.
// No local archive, active application, network, model or browser is involved.
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { sha } from '../reader-service/library.mjs'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { seedReader } from '../../../examples/project-apps/reference-fixtures/index.mjs'
import { createReader } from '../reader-service/service.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(import.meta.url)

function loadView() {
  const built = buildSync({
    stdin: {
      loader: 'tsx', resolveDir: here, contents: `
        import { renderToReadableStream } from 'react-dom/server'
        import { ShelfContents, shelfPins } from './ui/links/ShelfView'
        export { sendMaterial } from './ui/links/SendToWriting'
        export { exportSaved } from './ui/components/DeskTools'
        export { setMaterial, linkPair, bindDocument } from '../writing-ui/agentos/ui/links/store'
        export { connectMaterials } from './ui/links/LibraryLinks'
        export { AppData } from '../../../electron/project-app/data'
        export { resolvePins, queryLinks } from '../writing-ui/agentos/ui/links/client'
        import { ReaderRoute } from './index'
        import { ReaderHost, defaults } from './host'
        import { ReaderQueryContext, ReaderQueries } from './ui/runtime/client-query'
        import { ReaderNavigationContext } from './ui/runtime/client-router'
        export { openEntry, returnLabel } from './ui/runtime/history'
        export { createPageSession } from '../writing-ui/bridge'
        export { updateShelf } from '../writing-ui/agentos/ui/links/store'
        export async function render(call, page, raw = false, options = {}) {
          const url = new URL(page, 'https://reader.invalid')
          const value = { call, writingAvailable: options.writingAvailable, settings: { ...defaults, raw, saved: options.saved || [] }, notify() {}, patch() {} }
          const nav = { selection: new Map(), search: url.search, url: page, pathname: url.pathname, hash: url.hash }
          const cache = new ReaderQueries(call)
          const stream = await renderToReadableStream(
            <ReaderHost.Provider value={value}>
              <ReaderNavigationContext.Provider value={nav}>
                <ReaderQueryContext.Provider value={cache}>
                  {options.shelf
                    ? <ShelfContents shelf={options.shelf} pins={shelfPins(options.shelf)} result={options.resolved}/>
                    : <ReaderRoute url={url}/>}
                </ReaderQueryContext.Provider>
              </ReaderNavigationContext.Provider>
            </ReaderHost.Provider>,
            { onError: () => {} }
          )
          return new Response(stream).text()
        }
      `,
    },
    bundle: true, platform: 'node', jsx: 'automatic', format: 'cjs', write: false,
    loader: { '.css': 'empty' },
    external: ['react', 'react/jsx-runtime', 'react-dom/server'],
  })
  const mod = { exports: {} }
  Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require)
  return mod.exports
}

const {
  render, createPageSession, updateShelf, openEntry, returnLabel, resolvePins, queryLinks, AppData, connectMaterials,
  sendMaterial, exportSaved, setMaterial, linkPair, bindDocument,
} = loadView()
function readerCall(root) {
  const service = createReader(root)
  return async (method, request) => {
    assert.equal(method, 'readerQuery')
    const response = await service.readerQuery(request)
    assert.equal(response.ok, true, JSON.stringify(request))
    return response
  }
}


test('calendar, delivery receipts and report details render using only the scoped Reader protocol', async t => {
  const root = mkdtempSync(join(here, '.ui-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { last, ids } = seedReader(root)
  const body = '第一段背景。\n精确定位到测试原文。\n'
  const digest = sha(body)
  const path = 'raw/bodies/' + last + '/0123456789abcdef-' + digest.slice(0, 16) + '.md'
  const ref = sha(path).slice(0, 20)
  mkdirSync(join(root, 'raw/bodies', last), { recursive: true })
  writeFileSync(join(root, path), body)
  const archive = join(root, 'learningOS/personal/weread/选题库')
  mkdirSync(archive, { recursive: true })
  const records = new DatabaseSync(join(archive, '索引.sqlite'))
  try {
    records.exec(`CREATE TABLE records(id INTEGER PRIMARY KEY, kind TEXT, title TEXT, note TEXT, d TEXT,
      who TEXT, tag TEXT, quote TEXT, url TEXT, src TEXT);
      INSERT INTO records VALUES (123, '摘录', '历史资料样本', '归档摘要', '2026-12-19',
        '测试作者', '阅读', '归档引文', 'https://example.invalid/123', '测试来源');`)
  } finally { records.close() }
  const db = new DatabaseSync(join(root, 'learningOS/personal/weread/阅读站.sqlite'))
  try {
    db.prepare("UPDATE item SET payload=json_set(payload,'$.records',json('[123]')) WHERE id=?").run(ids[last].brief)
    db.prepare('INSERT INTO source_file VALUES(?,?,?)').run(path, digest, 'body')
    db.prepare('INSERT INTO source VALUES(?,?)').run(ids[last].brief, path)
  } finally { db.close() }
  const call = readerCall(root)
  const day = await render(call, '/runs?day=' + last)
  for (const label of ['日历指标', '四报交付', '正文失败', '正文暂缓', '运行耗时', '采集量', 'Jev 调用', 'Token', '估算费用',
    '采集模块与执行通道', '统计说明', '历史缺报', '查看当日回执', '流程进度', '用量明细']) assert.ok(day.includes(label), label)
  assert.ok(day.includes('/read/' + ids[last].brief))
  const selected = await render(call, '/?day=' + last)
  const entry = 'B-' + last + '-1'
  for (const label of ['当日选读', '当日情报', '当日底稿', '今日主线', '/runs?day=' + last, '/research/' + entry])
    assert.ok(selected.includes(label), label)
  const trace = await render(call, '/research/' + entry)
  for (const label of ['回到日报原文', '加入待引用', '/read/' + ids[last].brief + '#' + entry]) assert.ok(trace.includes(label), label)
  const methods = await render(call, '/research?view=methods&day=' + last)
  for (const label of ['从采集到交付', '当日底稿', '已核对', '核对记录']) assert.ok(methods.includes(label), label)
  const latest = await render(call, '/library/report')
  assert.match(latest, /各栏最新一期/)
  assert.match(latest, /今日主线/)
  const byIssue = await render(call, '/library/report?view=archive&day=' + last)
  assert.match(byIssue, /archiveGrid/)
  assert.ok(byIssue.includes('/read/' + ids[last].brief))
  const draft = await render(call, '/library/report?view=local')
  for (const label of ['原稿期次', '原稿栏目', '筛选原稿', '源码', '复制此块 Markdown']) assert.ok(draft.includes(label), label)
  const doc = await render(call, '/read/' + ids[last].brief)
  for (const label of ['复制全文', '加入待引用', '关联材料', '核对本期交付', '原件', '上一期']) assert.ok(doc.includes(label), label)
  assert.ok(doc.includes('/original/' + ids[last].brief + '?ref=' + ref + '&amp;digest=' + digest))
  assert.ok(!doc.includes('?n=0'))
  assert.ok(!/<script|<iframe| src="https?:/i.test(doc))
  const original = await render(call, '/original/' + ids[last].brief + '?ref=' + ref + '&sha=' + digest + '&at=2')
  for (const view of [original, doc, selected, trace, methods]) assert.match(view, /data-reader-back/)
  for (const home of [day, latest, draft]) assert.doesNotMatch(home, /data-reader-back|reader-toolbar|data-mm-label="刷新"/)
  for (const label of ['本地正文', '精确定位到测试原文', 'line-2', '回到关联材料']) assert.ok(original.includes(label), label)
  assert.ok(doc.includes('/read/record-123'))
  const history = await render(call, '/read/record-123')
  for (const label of ['历史资料样本', '归档引文', '归档摘要', '测试作者', '测试来源', '打开原网页', '加入待引用']) assert.ok(history.includes(label), label)
  assert.doesNotMatch(history, /加入写作素材|核对本期交付/)
  const raw = await render(call, '/read/' + ids[last].brief, true)
  assert.match(raw, /data-testid="report-source"/)
  const thread = await render(call, '/read/' + ids[last].thread)
  assert.match(thread, /读这期/)
  const threads = await render(call, '/library/thread?day=' + last + '&q=上次')
  assert.ok(threads.includes('/read/' + ids[last].thread))
})


test('local-only and runs-only folders do not claim indexed content or a verified delivery', async t => {
  const root = mkdtempSync(join(here, '.ui-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { last, ids } = seedReader(root)
  const local = readerCall(join(root, 'daily-reports'))
  const runs = readerCall(join(root, 'runs'))
  const home = await render(local, '/library/report')
  assert.match(home, /未核对发布状态/)
  assert.match(home, /阅读同期原稿/)
  assert.doesNotMatch(home, /各栏最新一期|已核对|data-mm-label="去写作"/)
  assert.match(await render(local, '/runs'), /没有可用的运行统计/)
  assert.match(await render(local, '/library/report?view=archive'), /暂无已收录/)
  assert.match(await render(runs, '/runs?day=' + last), /日历指标/)
  assert.doesNotMatch(await render(runs, '/runs?day=' + last), new RegExp('/read/' + ids[last].brief))
  assert.doesNotMatch(await render(runs, '/research?view=methods&day=' + last), /已核对/)
  await assert.rejects(render(local, '/read/' + ids[last].brief), /未找到这份资料/)
  const path = join(root, 'daily-reports', '今日主线', last + '.md')
  writeFileSync(path, '# 安全测试\n\n![图片](https://invalid.example/a)\n\n<script>alert(1)</script>\n\n[坏链接](javascript:alert(1))\n\n[来源](https://invalid.example/report)')
  const safe = await render(local, '/library/report')
  assert.match(safe, /href="https:\/\/invalid.example\/report"/)
  assert.doesNotMatch(safe, /<script|<iframe|<img|javascript:|target="_blank"/i)
  assert.match(await render(local, '/library/report', true), /&lt;script&gt;/)
})

test('switching the native reader session discards stale reads and pending shelf writes', async () => {
  const started = Promise.withResolvers()
  const pending = Promise.withResolvers()
  const old = createPageSession(async method => {
    assert.equal(method, 'get')
    started.resolve()
    return pending.promise
  })
  const work = updateShelf(value => ({ ...value, materials: [{ id: 'old' }] }), old)
  await started.promise
  const requests = []
  const current = createPageSession(async method => { requests.push(method); return null })
  pending.resolve(null)
  assert.equal(await work, false)
  assert.equal(await updateShelf(value => ({ ...value, materials: [{ id: 'late' }] }), old), false)
  assert.deepEqual(requests, [])
  await assert.rejects(old('get', 'reader.shelf.v1'), /页面已关闭/)
  assert.equal(await updateShelf(value => ({ ...value, materials: [{ id: 'new' }] }), current), true)
  assert.deepEqual(requests, ['get', 'set'])
  current.dispose()
})

test('source, selection and report links return to their parent without trapping the reader', () => {
  const home = { url: '/runs?day=2026-12-24' }
  const reading = openEntry([home], '/read/report-1', 272)
  const source = openEntry(reading, '/original/report-1?ref=abc', 510)
  const back = openEntry(source, '/read/report-1#sources', 42)
  assert.deepEqual(back, [{ ...home, top: 272 }, { url: '/read/report-1#sources' }])
  assert.equal(returnLabel(back.at(-2).url), '返回运行日历')
  const selected = openEntry(back, '/research/B-2026-12-24-1', 82)
  const restored = openEntry(selected, '/read/report-1#B-2026-12-24-1', 0)
  assert.deepEqual(restored, [{ ...home, top: 272 }, {url: '/read/report-1#B-2026-12-24-1'}])
  let stack = restored
  for (let i = 0; i < 150; i++) stack = openEntry(stack, '/read/report-' + i, 1)
  assert.equal(stack.length, 64)
  const versions = openEntry(selected, '/research/judgment-test?v=1&entry=B-2026-12-24-1', 20)
  const live = openEntry(versions, '/research/judgment-test?entry=B-2026-12-24-1', 0)
  const progress = openEntry(live, '/research/q-20261224-1?entry=B-2026-12-24-1', 0)
  const origin = openEntry(progress, '/research/B-2026-12-24-1', 0)
  assert.equal(origin.length, selected.length)
  assert.equal(origin.at(-1).url, selected.at(-1).url)
})

test('both desk routes keep notes and links local. Only an explicit, verified excerpt reaches citation confirmation', async t => {
  const root = mkdtempSync(join(here, '.ui-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { last, ids } = seedReader(root)
  const query = readerCall(root)
  const transfers = [], exports = []
  let shelf = null
  let approve = false
  const call = createPageSession(async (method, ...args) => {
    switch (method) {
      case 'readerQuery': return query(method, args[0])
      case 'get': assert.equal(args[0], 'reader.shelf.v1'); return shelf
      case 'set': assert.equal(args[0], 'reader.shelf.v1'); shelf = args[1]; return
      case 'exportMarkdown': exports.push(args[0]); return approve
      case 'cite':
        transfers.push(args[0])
        if (!approve) throw Error('已取消加入待引用')
        return true
      default: assert.fail('unexpected method ' + method)
    }
  })
  t.after(() => call.dispose())
  const saved = [{ id: ids[last].brief, url: '/read/' + ids[last].brief, title: '收藏标题', note: '书桌私人笔记', date: last, group: '日报' }]
  const notes = await render(call, '/desk?view=saved', false, { saved })
  for (const text of ['收藏与笔记', '素材与关联', '书桌私人笔记', '编辑笔记', '导出 Markdown', '/desk?view=links'])
    assert.ok(notes.includes(text), text)
  const links = await render(call, '/desk?view=links')
  assert.match(links, /素材和关联仅保存在本项目/)
  assert.doesNotMatch(links, /href="\/writing/)
  assert.equal(await exportSaved(call, saved), false)
  assert.ok(exports[0].text.includes('书桌私人笔记'))
  assert.equal(exports[0].title, '我的书桌')
  const records = await resolvePins([ids[last].brief, ids[last].tech].map(id => ({ space:'read', id })))
  const [a, b] = records.map(row => row.pin)
  assert.ok(a && b && a.excerpt)
  const doc = { id:'sample', name:'本地文章' }
  assert.ok(await updateShelf(setMaterial(a, true), call))
  assert.ok(await updateShelf(linkPair(a, b, '对照两条不同材料'), call))
  assert.ok(await updateShelf(bindDocument(doc, a, true), call))
  const options = { shelf, resolved: records }
  const panel = await render(call, '/desk?view=links', false, options)
  for (const text of ['写作素材', '筛选个人关联', '手动关联', '对照两条不同材料', '本地文章', '移出素材', '解除关联', '取消参考', '送到写作'])
    assert.ok(panel.includes(text), text)
  assert.doesNotMatch(panel, /href="\/writing/)
  const embedded = await render(call, '/desk?view=links', false, { ...options, writingAvailable: true })
  assert.match(embedded, /href="\/writing/)
  assert.doesNotMatch(embedded, /data-mm-label="送到写作"/)
  assert.equal(transfers.length, 0)
  await assert.rejects(sendMaterial(call, a), /已取消加入待引用/)
  approve = true
  assert.ok(await exportSaved(call, saved))
  await sendMaterial(call, { ...a, excerpt: '勿信缓存里的预览' })
  assert.equal(transfers.length, 2)
  assert.equal(transfers[1].text, a.excerpt)
  assert.equal(transfers[1].url, '/read/' + a.id)
  assert.doesNotMatch(JSON.stringify(transfers), /书桌私人笔记|对照两条不同材料|勿信缓存/)
  const stale = { ...a, hash: 'a'.repeat(64) }
  await assert.rejects(sendMaterial(call, stale), /原条目有变化/)
  const stalePanel = await render(call, '/desk?view=links', false, {
    shelf: { materials: [stale], relations: [], uses: [], posts: [] }, resolved: [{status:'changed'}],
  })
  assert.match(stalePanel, /核对同编号条目/)
  assert.doesNotMatch(stalePanel, /data-mm-label="送到写作"/)
  assert.equal(transfers.length, 2)
  assert.ok(await updateShelf(setMaterial(a, false), call))
  assert.deepEqual(shelf.materials, [])
  assert.equal(shelf.uses.length, 1)
  assert.equal(shelf.relations.length, 1)
  assert.ok(await updateShelf(linkPair(a, b, '', false), call))
  assert.deepEqual(shelf.relations, [])
  assert.ok(await updateShelf(bindDocument(doc, a, false), call))
  assert.deepEqual(shelf.uses, [])
  const history = openEntry([{ url: '/library/report' }, { url: '/desk?view=saved' }], '/desk?view=links', 0)
  assert.deepEqual(history, [{ url: '/library/report' }, { url: '/desk?view=links' }])
})

test('a verified briefing opens its historical judgment, current revision and question progress only within that entry', async t => {
  const root = mkdtempSync(join(here, '.ui-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { last, ids } = seedReader(root)
  const call = readerCall(root)
  const origin = 'B-' + last + '-1'
  const base = '/research/judgment-reading-resume'
  const previous = base + '?v=1&entry=' + origin
  const current = base + '?entry=' + origin
  const question = '/research/q-20261224-1?entry=' + origin
  const doc = await render(call, '/read/' + ids[last].brief)
  assert.match(doc, /追踪这条情报/)
  assert.ok(doc.includes('id="' + origin + '"'))
  const entry = await render(call, '/research/' + origin)
  for (const target of ['当时引用的判断', '判断第 1 版', '查看最新第2版', '由这条情报提出的问题', '部分回答',
    previous.replace('&', '&amp;'), current, question]) assert.ok(entry.includes(target), target)
  const old = await render(call, previous)
  for (const label of ['正在读历史版本', '重新打开时回到上次的文稿', '起初观察的是', '查看原情报', current])
    assert.ok(old.includes(label), label)
  assert.doesNotMatch(old, /把结论限定在正文未变化的长稿/)
  const latest = await render(call, current)
  for (const label of ['恢复阅读还要定位到原段落', '把结论限定在正文未变化的长稿', '查看当时引用的判断'])
    assert.ok(latest.includes(label), label)
  const timeline = await render(call, question)
  for (const label of ['每次查到了什么', '先记录中断前正在读的句子', '已核对正文未变化时的段落定位', '还需核对原段落被移走',
    '阅读中断后重新打开长稿的编辑', '保留修改前后的两份文稿', 'receipt-1', 'receipt-2', '/research/' + origin])
    assert.ok(timeline.includes(label), label)
  for (const path of [base + '?v=3&entry=' + origin, base + '?entry=B-2026-12-23-1',
    '/research/q-20261224-9?entry=' + origin, '/research/q-20261224-1']) {
    const forbidden = await render(call, path)
    assert.match(forbidden, /不属于这条情报|请从当日情报进入/)
    assert.doesNotMatch(forbidden, /恢复阅读还要定位到原段落|原文改版后/)
  }
  const empty = await render(call, '/research/B-2026-12-23-1')
  assert.match(empty, /此条暂未关联待查问题/)
  assert.match(empty, /当时没有可核对的判断版本/)
})

test('manual linking persists verified pins to AppData, never transient fields from a search hit', async t => {
  const root = mkdtempSync(join(here, '.ui-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { last, ids } = seedReader(root)
  const service = readerCall(root)
  const storage = new AppData({ directory: join(root, 'test-storage'), folders: [], check() {}, confirm: async () => false })
  const call = createPageSession(async (method, ...args) => {
    if (method === 'readerQuery') return service(method, args[0])
    assert.ok(['get', 'set'].includes(method))
    return storage.call('storage.' + method, args)
  })
  t.after(() => call.dispose())
  const [brief] = await resolvePins([{ space: 'read', id: ids[last].brief }])
  const from = brief.pin
  assert.ok(from && await updateShelf(setMaterial(from, true), call))
  const [hit] = await queryLinks('search', '技术日报', 'reader')
  assert.ok(hit.id && hit.id !== from.id)
  assert.ok(Object.hasOwn(hit, 'preview'))
  assert.equal(hit.preview, undefined)
  const to = hit
  const prior = await call('get', 'reader.shelf.v1')
  await assert.rejects(call('set', 'reader.shelf.v1', linkPair(from, to, '复现旧数据')(prior)), /仅支持 JSON 数据/)
  const matches = pin => pin.id === from.id
  const note = '同日对照'
  const target = await connectMaterials(call, from, to, note, prior.relations, matches)
  assert.equal(target?.id, to.id)
  const stored = await call('get', 'reader.shelf.v1')
  assert.equal(stored.materials.length, 1)
  assert.equal(stored.relations.length, 1)
  assert.equal(stored.relations[0].note, note)
  assert.equal(stored.relations[0].to.id, hit.id)
  assert.equal(Object.hasOwn(stored.relations[0].to, 'preview'), false)
  await connectMaterials(call, from, { ...hit, preview: '临时预览' }, '更新理由', stored.relations, matches)
  const updated = await call('get', 'reader.shelf.v1')
  assert.equal(updated.relations.length, 1)
  assert.equal(updated.relations[0].note, '更新理由')
  assert.equal(Object.hasOwn(updated.relations[0].to, 'preview'), false)
  assert.ok(await updateShelf(linkPair(from, hit, '', false), call))
  const removed = await call('get', 'reader.shelf.v1')
  assert.equal(removed.relations.length, 0)
  assert.equal(removed.materials.length, 1)
})
