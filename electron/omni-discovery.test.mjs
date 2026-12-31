import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createOmniDiscovery, createCatalogReader } from './omni-discovery.mjs'
import { buildCatalog } from '../scripts/omni/catalog.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'agentos-omni-reader-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { revision } = buildCatalog(root)
  return { root, revision, host: createOmniDiscovery(root) }
}

test('AC-03: return verbs include the directional suffix without swallowing the destination', async t => {
  const { host } = fixture(t)
  for (const text of ['返回到首页。', '返回至项目首页', '请返回到首页', '回到首页', '返回首页']) {
    assert.equal(await host.resolve(text, false), 'home', text)
  }
  assert.equal(await host.resolve('返回到资料库。', false), 'library')
  assert.equal(await host.resolve('返回应用。', false), 'settings.leave')
  for (const text of ['打开应用', '打开返回应用', '不要返回应用', '关闭设置然后打开文档', 'open close settings',
    '不要返回到首页', '如何返回到首页', '返回到首页然后发消息', '在消息里搜索「返回到首页」']) {
    assert.ok((await host.resolve(text, false)) == null, text)
  }
})

test('settings destinations accept visible category names and keep older aliases', async t => {
  const { host } = fixture(t)
  for (const utterance of ['打开项目助手设置', '打开项目助手', '打开智能体设置', 'open Project assistant settings']) {
    assert.equal(await host.resolve(utterance, false), 'settings.agent', utterance)
  }
  for (const utterance of ['打开联网搜索设置', '打开搜索设置', 'open web search settings']) {
    assert.equal(await host.resolve(utterance, false), 'settings.search', utterance)
  }
  for (const utterance of ['项目助手怎么配置', '不要打开项目助手', '在消息里搜索「项目助手」', '打开项目设置']) {
    assert.ok((await host.resolve(utterance, false)) == null, utterance)
  }
})

test('AC-04: synthetic navigation pairs, new phrasing and protected payloads', async t => {
  const { host } = fixture(t)
  for (const [original, heard, id] of [
    ['打开模型设置', '打开模形设置', 'settings.general'],
    ['进入资料库', '进入资料裤', 'library'],
    ['切到智能体设置', '切到智能题设置', 'settings.agent'],
    ['打开网站连接设置', '打开网站连结设置', 'settings.website-bindings'],
  ]) {
    assert.equal(await host.resolve(original, true), id)
    assert.equal(await host.resolve(heard, false), undefined)
    assert.equal(await host.resolve(heard, true), id)
  }
  assert.equal(await host.resolve('麻烦帮我打开一下资料裤。', true), 'library')
  assert.equal(await host.resolve('请切换到网站连结', true), 'settings.website-bindings')
  for (const input of [
    '先别打开资料裤', '看看资料裤然后打开设置', '打开资料裤资料裤', '打开模形设置与资料裤',
    '把打开资料裤写进草稿', '我刚才说打开资料裤', '搜索文件「打开资料裤」', '在对话里查找打开资料裤',
    '发送消息 打开模形设置', '打开“资料裤”', '输入资料裤', '资料裤', '打开资料裤？', '如何打开模型设置',
    '打开第十个资料裤', '打开设置并删除对话', '执行打开设置', 'open settings and send',
    '关闭网站连结', '更新设置', '打开https://example.org', '打开资料裤项目',
  ]) assert.ok((await host.resolve(input, true)) == null, input)
})

test('AC-02: launcher reads fixed local paths only, with no symlink escapes', async t => {
  const { root } = fixture(t)
  const read = createCatalogReader(root)
  for (const input of ['/index.html', '/interface/../llms.txt', 'file:///llms.txt',
    '/interface/catalog-1234567890abcdef-0.md', '/interface/vocabulary.md?rev', '//llms.txt',
    '/interface/index.md#x', '/interface/%2e%2e%2findex.md', '/interface/other.md']) {
    await assert.rejects(read(input), /unsupported document/)
  }
  const link = join(root, 'interface', 'vocabulary.md')
  renameSync(link, link + '.old')
  symlinkSync(link + '.old', link)
  await assert.rejects(read('/interface/vocabulary.md'), /invalid document/)
})

test('AC-02/04: unavailable vocabulary disables corrections and allows retry without replay', async t => {
  const { root, revision, host } = fixture(t)
  const vocab = join(root, 'interface', 'vocabulary.md')
  const body = readFileSync(vocab, 'utf8')
  writeFileSync(vocab, body.replace(revision, 'invalid'))
  await assert.rejects(host.verify(), /stale vocabulary/)
  assert.equal(await host.resolve('打开资料库', true), 'library')
  assert.equal(await host.resolve('打开资料裤', true), undefined)
  writeFileSync(vocab, body)
  assert.equal(await host.resolve('打开资料裤', true), 'library')
  const index = join(root, 'interface', 'index.md')
  const entry = readFileSync(index, 'utf8')
  writeFileSync(index, entry.replaceAll(revision, 'f'.repeat(16)))
  await assert.rejects(host.verify())
  assert.equal(await host.resolve('打开资料裤', true), undefined)
})

test('AC-02: a changed or duplicated public destination cannot select a different action', async t => {
  const { root, revision, host } = fixture(t)
  const path = join(root, 'interface', 'catalog-' + revision + '.md')
  const original = readFileSync(path, 'utf8')
  writeFileSync(path, original.replace('label="记忆"', 'label="资料库"'))
  assert.equal(await host.resolve('打开资料库', false), null)
  assert.equal(await host.resolve('打开资料裤', true), undefined)
  assert.equal(await host.resolve('打开记忆', true), null)
})

test('AC-03: intent and UI suffixes generalize across pages without broad substring routing', async t => {
  const { host } = fixture(t)
  for (const [input, id] of [
    ['帮我看一下常规设置', 'settings.skills'],
    ['我想打开一下全局搜索窗口', 'search.all'],
    ['切换到资料库页面', 'library'],
    ['请帮我看一下版本更新', 'settings.updates'],
    ['show the memory screen', 'memory'],
    ['带我去网站连接界面', 'settings.website-bindings'],
    ['可以带我去记忆中心吗', 'memory'],
    ['请你调出搜索框好吗？', 'search.all'],
    ['能不能帮我打开资料库吗？', 'library'],
  ]) assert.equal(await host.resolve(input, false), id, input)
  for (const input of ['别看一下常规设置', '告诉我资料库页面', '打开设置窗口后发消息', '打开资料库项目', '打开「设置」']) {
    assert.ok((await host.resolve(input, true)) == null, input)
  }
  assert.match((await host.resolve('资料库页面有什么用？', true)).purpose, /浏览本地资料库/)
  assert.match((await host.resolve('搜索支持哪些范围', false)).purpose, /可搜索对话、文件/)
  assert.equal(await host.resolve('资料裤有什么用', true), undefined)
  for (const input of ['我可以打开资料库吗', '请问怎么打开设置', '能否告诉我如何进入常规设置']) {
    assert.ok((await host.resolve(input, true)) == null, input)
  }
  for (const name of ['微信设置', '微信聊天']) {
    assert.equal(await host.resolve('打开' + name + '页面', false), null)
    assert.match((await host.resolve(name + '有什么用', true)).purpose, /登录/)
  }
})
