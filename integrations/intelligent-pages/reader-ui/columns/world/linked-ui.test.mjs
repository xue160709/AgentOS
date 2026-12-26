import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { encodeStructured } from '../../../reader-service/structured-wire.mjs'

// Exercise real route components, Suspense and the read-only wire protocol.
// All observations below are isolated test records.
const built = buildSync({
  stdin: {
    loader: 'tsx',
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    contents: `
      import { renderToReadableStream } from 'react-dom/server'
      import World from './index'
      import Ontology from '../ontology/index'
      import { ArticleConcepts } from '../ontology/ArticleConcepts'
      import { ReaderQueryContext, ReaderQueries } from '../../ui/runtime/client-query'
      import { ReaderNavigationContext } from '../../ui/runtime/client-router'
      export async function view(url, call, selection) {
        const page = new URL(url, 'https://reader.invalid')
        const nav = { selection, url, pathname: page.pathname, search: page.search, hash: page.hash }
        const stream = await renderToReadableStream(
          <ReaderNavigationContext.Provider value={nav}>
            <ReaderQueryContext.Provider value={new ReaderQueries(call)}>
              {page.pathname === '/Ontology' ? <Ontology url={page}/> :
                page.pathname === '/worldState' ? <World url={page}/> :
                <ArticleConcepts id={page.pathname.split('/').pop()} />}
            </ReaderQueryContext.Provider>
          </ReaderNavigationContext.Provider>
        )
        await stream.allReady
        return (await new Response(stream).text()).replaceAll('<!-- -->', '').replaceAll('&amp;', '&')
      }
    `,
  },
  loader: { '.css': 'empty' },
  bundle: true, platform: 'node', jsx: 'automatic', format: 'cjs', write: false,
  external: ['react', 'react/jsx-runtime', 'react-dom/server'],
})
const mod = { exports: {} }
Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url))
const render = (url, queries, selection = new Map()) => mod.exports.view(url, async (method, q) => {
  assert.equal(method, 'readerQuery')
  assert.ok(Object.hasOwn(queries, q.method), q.method)
  return { ok: true, wire: encodeStructured({ data: queries[q.method](...q.args) }) }
}, selection)

const concept = { namespace: 'tech', id: 'voice', name: '声音识别' }
const display = {
  'columnWorld.dashboard': () => ({
    domains: [], events: [], series: [], warnings: [], definitions: [], years: { from: 2010, until: 2026 },
  }),
  'columnWorld.research': () => ({
    pilots: [], requirements: [], asOf: '2026-01-01', warnings: [], speech: [], gaps: [], changes: [], context: [],
    series: [{
      id: 'test-a', cap: 'voice', domains: [], name: '声音识别', test: '同协议测量', metricName: '准确率',
      bound: 'lower', unit: '%', notices: [], history: [{
        day: '2025-02-24', first: '2025-02-24', value: 61.7, claim: 'claim-a', status: 'checked',
        scores: [{ id: 'claim-a', value: 61.7, status: 'checked' }],
      }],
    }],
  }),
}

test('world lookup keeps one-sided bounds, cut-off dates and exact series navigation', async () => {
  const route = '/worldState?tab=research&part=conditions&measure=voice&test=test-a'
  const known = await render(route + '&at=2025-03-01&goal=60', display)
  assert.match(known, /达到目标值/)
  assert.match(known, /61\.7/)
  assert.match(known, /href="\/worldState\?tab=trends&series=test-a"/)
  assert.match(await render(route + '&at=2025-03-01&goal=99', display), /现有记录不足以判断/)
  assert.match(await render(route + '&at=2025-02-23&goal=60', display), /没有公开测量/)
})

test('the source version controls concept chips, and unverified papers have no HCI route', async () => {
  const tags = { 'columnOntology.article': id => id === 'same' ? [concept] : [] }
  const article = await render('/read/same', tags)
  assert.match(article, /原文关联概念/)
  assert.match(article, /href="\/Ontology\?ns=tech&id=voice"/)
  assert.doesNotMatch(await render('/read/stale', tags), /原文关联概念/)
  const list = await render('/worldState?tab=research&part=papers&q=voice', {
    ...display,
    'columnWorld.papers': ({ q, searchAll }) => {
      assert.equal(q, 'voice')
      assert.equal(searchAll, true)
      return { total: 2, items: [
        { id: 'a', title: '唯一对应', doi: '10.1111/Voice', refs: ['q1'], hci: true },
        { id: 'b', title: '另一条', doi: '10.1111/Other', refs: [], hci: false },
      ] }
    },
  })
  assert.match(list, /href="\/hci\?tab=papers&doi=10\.1111%2FVoice"/)
  assert.doesNotMatch(list, /doi=10\.1111%2FOther/)
  assert.match(list, /https:\/\/doi.org\/10\.1111\/Other/)
  assert.match(list, /论文原句 · 1/)
})

test('a later directory batch links back to the same filtered results and embeds HCI research', async () => {
  const items = Array.from({ length: 33 }, (_, i) => ({ ...concept, id: 'voice-' + i, kind: 'Technology' }))
  const directory = {
    'columnOntology.catalog': ({ start }) => ({
      total: items.length, all: items.length, hci: 33, groups: [], warnings: [], kinds: [], items: items.slice(start),
    }),
  }
  const html = await render('/Ontology?q=sound&hci=1', directory)
  const page = html.match(/href="([^"]*id=voice-32[^"]*)"/)?.[1]
  assert.ok(page && page.includes('back=32'))
  const detail = await render(page, {
    ...directory,
    'columnOntology.concept': (namespace, id) => ({
      namespace, id, name: '声音识别', kind: 'Technology', warnings: [], aliases: [], attributes: [], related: [],
      historical: [], events: [], series: [], domains: [{ id: 'voice', label: '语音' }], definitions: [],
    }),
    'columnHci.concept': (namespace, id) => {
      assert.equal(namespace, 'tech')
      assert.equal(id, 'voice-32')
      return { direct: 2, summary: { id, family: 'tech', n: 3, counts: { n: 7, needs: 2, pains: 5 }, top: [] } }
    },
    'columnOntology.activity': () => ({ total: 0, items: [], histogram: [], warnings: [] }),
  })
  assert.match(detail, /33 \/ 33/)
  assert.match(detail, /href="\/Ontology\?q=sound&hci=1"/)
  assert.match(detail, /href="\/hci\?family=tech&id=voice-32"/)
  assert.match(detail, /href="\/worldState\?domain=voice"/)
})

test('hardware uses the selected component, with no substitution for a stale slot', async () => {
  const device = { 'columnOntology.hardware': () => ({
    slug: 'recorder', id: 'hw.recorder', form: '录音设备', parts: [{
      id: 'recorder/input', name: '输入', role: '采集环境音', components: [], sources: [], papers: [],
      issues: [{ prompt: '录音', action: '核查收音', doi: '10.1111/Voice', hci: true }],
    }],
  }) }
  const route = '/Ontology?tab=graph&mode=hardware&slug=recorder&slot='
  const valid = await render(route + 'input', device)
  assert.match(valid, /采集环境音/)
  assert.match(valid, /href="\/hci\?tab=papers&doi=10\.1111%2FVoice"/)
  const unknown = await render(route + 'unknown', device)
  assert.match(unknown, /未找到对应部件/)
  assert.doesNotMatch(unknown, /采集环境音/)
})

test('returning from a source restores the opened statement only in its reader and date filter', async () => {
  const url = '/Ontology?tab=activity&month=2025-01'
  const selection = new Map([['knowledge:fold:' + JSON.stringify([url, 'statement:first']), '1']])
  const queries = { 'columnOntology.activity': () => ({
    warnings: [], total: 2, histogram: [{ month: '2025-01', n: 2 }],
    items: ['first', 'second'].map(id => ({
      id, text: '来源陈述', date: '2025-01-02', refs: [], quotes: ['引用-' + id],
      links: [{ id: 'report-' + id, title: '阅读来源' }],
    })),
  }) }
  const restored = await render(url, queries, selection)
  assert.match(restored, /引用-first/)
  assert.match(restored, /href="\/read\/report-first"/)
  assert.doesNotMatch(restored, /引用-second/)
  assert.doesNotMatch(await render(url, queries), /引用-first/)
  assert.doesNotMatch(await render(url + '&current=1', queries, selection), /引用-first/)
})
