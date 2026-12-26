import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'

const dir = path.dirname(fileURLToPath(import.meta.url))
const read = file => readFileSync(path.join(dir, file), 'utf8')
const require = createRequire(import.meta.url)
function load(file, sdk = {}) {
  const source = buildSync({
    entryPoints: [path.join(dir, file)], write: false, bundle: true,
    packages: 'external', platform: 'node', format: 'cjs', jsx: 'automatic',
  }).outputFiles[0].text
  const mod = { exports: {} }
  // 只加载本目录随附的例子。此处不从命令行或用户目录读取源码。
  new Function('module', 'require', source)(mod, id => id === '@agentos/sdk' ? sdk : require(id))
  return mod.exports
}

test('each folder can be imported alone and declares only the three needed permissions', () => {
  const ids = new Set()
  for (const mode of ['native', 'web']) {
    const manifest = JSON.parse(read(mode + '/agentos.json'))
    assert.equal(manifest.mode, mode)
    assert.equal(manifest.api, 2)
    assert.deepEqual(manifest.permissions.sort(), ['agent','group','node'])
    ids.add(manifest.id)
  }
  assert.equal(ids.size, 2)
  const lock = JSON.parse(read('web/client/package-lock.json'))
  assert.deepEqual(lock.packages[''].dependencies, JSON.parse(read('web/client/package.json')).dependencies)
  for (const [name, entry] of Object.entries(lock.packages)) {
    if (!name) continue
    assert.equal(new URL(entry.resolved).origin, 'https://registry.npmjs.org')
    assert.match(entry.integrity, /^sha512-/)
  }
  for (const file of ['client/review.ts', 'server/index.ts', 'server/metrics.ts']) {
    assert.equal(read('native/' + file), read('web/' + file), file)
  }
})

test('Node computes the relative change, distinguishes time from accuracy and rejects unknown methods', async () => {
  for (const mode of ['native','web']) {
    const handle = load(mode + '/server/index.ts').default
    const [first, second] = await handle('metrics')
    assert.deepEqual([first.before, first.after, first.reduction], [50,34,32])
    assert.notEqual(first.id, second.id)
    assert.match(first.label, /核查时间/)
    assert.doesNotMatch(first.quote, /准确率提高/)
    await assert.rejects(handle('run-anything'), /不支持/)
  }
})

test('requests stay stable across views, and a different subject or participant gets a distinct key', async () => {
  const { requestFor } = load('native/client/review.ts')
  const [first, second] = await load('native/server/index.ts').default('metrics')
  const direct = requestFor(first, 'bot', 'bot-1', [])
  assert.equal(direct.key, requestFor(first, 'bot', 'bot-1', []).key)
  assert.notEqual(direct.key, requestFor(first, 'bot', 'bot-2', []).key)
  assert.notEqual(direct.key, requestFor(second, 'bot', 'bot-1', []).key)
  assert.notEqual(direct.key, requestFor({...first, version: 'v2'}, 'bot', 'bot-1', []).key)
  assert.equal(requestFor(first, 'bot', '', []), undefined)
  assert.equal(requestFor(first, 'group', '', ['b','b']), undefined)
  const group = requestFor(first, 'group', '', ['b','a','b'])
  assert.deepEqual(group.candidates, ['a','b'])
  assert.equal(group.key, requestFor(first, 'group', '', ['a','b']).key)
  assert.notEqual(group.key, direct.key)
  assert.equal(group.botId, undefined)
  assert.match(direct.text, /50.*34/)
  assert.ok(direct.text.includes('32%'))
  assert.equal(direct.subject.id, first.id)
})

test('a late answer cannot overwrite a new selection, revision or changed note', async () => {
  const { canApply } = load('native/client/review.ts')
  const [first,second] = await load('native/server/index.ts').default('metrics')
  const draft = { subject:first, text:'测试回复', previous:'初稿' }
  assert.ok(canApply(first, draft, '初稿'))
  assert.ok(!canApply(second, draft, '初稿'))
  assert.ok(!canApply({...first, version:'v2'}, draft, '初稿'))
  assert.ok(!canApply(first, draft, '他人已改'))
  assert.ok(!canApply(first, {...draft, text:'  '}, '初稿'))
})

test('web application bundles tied to the real D3 scale, with SDK and ChatPanel supplied by the host', () => {
  const bundle = buildSync({
    entryPoints: [path.join(dir,'web/client/main.tsx')],
    bundle:true, platform:'browser', jsx:'automatic', metafile:true,
    external:['@agentos/sdk','@agentos/ui'], outdir:'unused',write:false,
  })
  assert.ok(Object.keys(bundle.metafile.inputs).some(x => x.includes('d3-scale/src/linear')))
  assert.ok(bundle.outputFiles.some(file => file.path.endsWith('.css')))
})

test('headless progress follows the current status and never replays stale generation text', () => {
  const { describeRun } = load('native/client/review.ts')
  const events = [
    { sequence: 2, status: 'running', progress: '正在生成' },
    { sequence: 3, status: 'waiting', progress: '请到原窗口回答' },
    { sequence: 4, status: 'waiting', progress: '下一轮' },
  ]
  assert.equal(describeRun({ status: 'waiting', sequence: 3, events }), '等待输入 · 请到原窗口回答')
  for (const [status, label] of Object.entries({
    completed: '已完成', cancelled: '已停止', partial: '部分完成', failed: '执行失败', interrupted: '已中断',
  })) {
    assert.equal(describeRun({ status, sequence: 5, progress: '正在生成', events }), label)
  }
  assert.equal(describeRun({ status: 'failed', error: '助手不可用' }), '执行失败 · 助手不可用')
})
