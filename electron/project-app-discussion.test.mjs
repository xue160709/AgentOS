import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { buildSync } from 'esbuild'
import { groupHarness } from '../scripts/group-harness.mjs'

const mod = { exports: {} }
const code = buildSync({
  stdin: {
    contents: [
      'electron/project-app/discussion', 'electron/collaboration/service',
      'electron/project-chat-broker', 'src/chat-workspace-persistence',
    ].map((entry) => "export * from './" + entry + "'").join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', packages: 'external', write: false, format: 'cjs',
}).outputFiles[0].text
Function('require', 'module', 'exports', code)(createRequire(import.meta.url), mod, mod.exports)
const { AppDiscussion, Collaboration, ProjectChatBroker } = mod.exports
const assistant = { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-test' }
const base = () => ({ key: randomUUID(), kind: 'group', text: '核查时间是否缩短？', candidates: ['a1', 'a2', 'a3'] })
const reply = (text, tokens = 12) => ({ text, tokens })
const answer = (r) => {
  if (r.prompt.startsWith('You are the moderator')) return reply('{"criteria":"证据质量","tasks":["复算结果","寻找反例"]}')
  if (r.prompt.startsWith('Moderate the discussion')) return reply('{"action":"finish","summary":"可能更快","evidence":"不能推断准确率"}')
  if (r.prompt.startsWith('You are a guest')) return reply(r.botInstructions.includes('算术') ? '缩短 32%' : '准确率未知')
  return reply('{"members":["a1","a3"]}')
}

function setup(t, options = {}) {
  const bots = new Map(['算术', '编辑', '审稿', '主持'].map((name, n) => {
    const id = 'a' + (n + 1)
    return [id, { id, name, role: 'ROLE_' + id, instructions: 'DIRECTIVE_' + id, revision: 1, memory: 'PRIVATE_MEMORY' }]
  }))
  const getBot = (id) => bots.get(id)
  const calls = [], prompts = [], updates = []
  const controller = new AbortController()
  let service
  class RealCollaboration extends Collaboration {
    constructor(args) {
      super({ ...args, getBot })
      service = this
    }
  }
  class RealBroker extends ProjectChatBroker {
    constructor(args) {
      super({ ...args, bots: { get: getBot, context() { throw Error('private bot memory was read') } } })
    }
  }
  const turn = async (r) => {
    calls.push(r)
    return options.turn ? options.turn(r, calls, bots) : answer(r)
  }
  const h = groupHarness({ ...mod.exports, Collaboration: RealCollaboration, ProjectChatBroker: RealBroker }, assistant, turn)
  t.after(h.close)
  const host = {
    projectId: 'a', broker: () => h.broker, collaboration: () => service, workspace: h.state, getBot,
    defaultPick: () => assistant, valid: () => true, turn, locale: () => 'zh',
  }
  const ctx = {
    signal: controller.signal, check: () => controller.signal.throwIfAborted(),
    confirm: async (title, detail) => {
      prompts.push({ title, detail })
      return options.confirm ? options.confirm(bots) : true
    },
    update: (u) => updates.push(structuredClone(u)),
  }
  return { ...h, calls, prompts, updates, bots, controller, ctx, host, run: (input = base()) => new AppDiscussion(host).run(input, ctx) }
}

test('AC-APP-025 · real broker and group engine publish only this round, autonomous selection, public outputs and combined usage', async t => {
  const h = setup(t)
  const first = await h.run({ ...base(), botId: 'a4' })
  assert.equal(h.prompts.length, 1)
  for (const token of ['算术', '编辑', '审稿', '主持', '50000', '核查时间']) assert.ok(h.prompts[0].detail.includes(token), token)
  assert.equal(h.calls.length, 5)
  assert.equal(h.lookup(first.threadId).projectId, 'a')
  assert.equal(h.lookup(first.threadId).bot.active.id, 'a4')
  assert.deepEqual(first.result.members.map(p => p.id), ['a1', 'a3'])
  assert.deepEqual(first.lines.map(l => l.kind), ['plan', 'answer', 'answer', 'summary'])
  assert.ok(h.updates.some(u => u.lines?.length === 1 && u.lines[0].kind === 'plan'))
  assert.match(first.text, /准确率/)
  assert.doesNotMatch(JSON.stringify([first,h.updates,h.prompts]), /DIRECTIVE_|PRIVATE_MEMORY|ROLE_/)
  assert.doesNotMatch(JSON.stringify(h.calls), /DIRECTIVE_a2|PRIVATE_MEMORY|ROLE_a2/)
  assert.doesNotMatch(h.calls[0].prompt, /DIRECTIVE_|ROLE_/) // roster only
  const last = h.items(first.threadId).at(-1)
  assert.equal(last.group.round, first.round)
  assert.equal(last.group.outcome, 'done')
  assert.deepEqual(last.group.usage, { calls: 5, tokens: 60 })
})

test('AC-APP-026 · decline and preflight failures send nothing; invalid selections never become a group', async t => {
  const deny = setup(t, {confirm: () => false})
  await assert.rejects(deny.run())
  assert.equal(deny.calls.length, 0)
  const bad = setup(t)
  for (const candidates of [['a1'], ['a1','a1'], ['a1','absent'], [], ['a1','a3', null]]) {
    await assert.rejects(bad.run({ ...base(), candidates }))
  }
  for (const patch of [{budget:42}, {tools:true}, {botId:'a1'}, {targetId:'a1'}, {text:'/compact'}]) {
    await assert.rejects(bad.run({ ...base(), ...patch }))
  }
  assert.equal(bad.calls.length, 0)
  for (const members of [['a1','a4'], ['a1','a1'], ['a1'], [], ['a1','a2','a3','a4'], ['a2',null]]) {
    const h = setup(t, { turn: async () => reply(JSON.stringify({members})) })
    await assert.rejects(h.run(), /重新|重试/)
    assert.equal(h.calls.length, 1)
    assert.equal(h.state().threads.length, 1)
  }
})

test('AC-APP-026 · stale member after consent or host selection blocks dispatch', async t => {
  const h = setup(t, { confirm(bots) { bots.get('a1').revision++; return true } })
  await assert.rejects(h.run())
  assert.equal(h.calls.length, 0)
  const a = setup(t, { turn(r, _, bots) { bots.get('a3').archived = true; return answer(r) } })
  await assert.rejects(a.run())
  assert.equal(a.calls.length, 1)
  assert.equal(a.state().threads.length, 1)
})

test('AC-APP-027 · named followup keeps the thread, skips selection and moderator, does not return past or share private lines', async t => {
  const h = setup(t)
  const first = await h.run()
  h.items(first.threadId).push({ type:'message', role:'assistant', id:'private', content:'PRIVATE_NATIVE_MESSAGE', status:'done' })
  const follow = { ...base(), threadId: first.threadId, text:'再算一次', targetId:'a1' }
  const next = await h.run(follow)
  assert.equal(next.threadId, first.threadId)
  assert.notEqual(next.round, first.round)
  assert.equal(h.calls.length, 6)
  assert.match(h.calls.at(-1).botInstructions, /DIRECTIVE_a1/)
  assert.doesNotMatch(h.calls.at(-1).prompt, /PRIVATE_NATIVE_MESSAGE/)
  assert.deepEqual(next.lines.map(l => l.kind), ['answer'])
  assert.equal(next.text, '缩短 32%')
  await assert.rejects(h.run({ ...follow, targetId:'a2' }))
  await assert.rejects(new AppDiscussion({ ...h.host, projectId:'b' }).run(follow, h.ctx))
  assert.equal(h.calls.length, 6)
})

test('AC-APP-028 · partial reply survives a failed guest; selection counts towards budget', async t => {
  const h = setup(t, {turn(r) {
    if (r.botInstructions?.includes('审稿')) throw Error('SECRET_FAILURE')
    return answer(r)
  }})
  const result = await h.run()
  assert.equal(result.status, 'partial')
  assert.ok(result.lines.some(l => l.kind === 'answer' && l.text.includes('32%')))
  assert.ok(!result.lines.some(l => l.kind === 'summary'))
  assert.doesNotMatch(JSON.stringify(result), /SECRET_FAILURE/)
  assert.equal(h.calls.length, 4)
  assert.equal(result.result.failed[0].id,'a3')
  const bounded = setup(t, {turn(r, calls) { return calls.length === 1 ? reply(answer(r).text, 49992) : answer(r) }})
  const limited = await bounded.run()
  assert.equal(limited.status,'partial')
  assert.equal(limited.result.outcome, 'budget')
  assert.equal(bounded.calls.length, 2)
  assert.deepEqual(limited.lines.map(l => l.kind), ['plan'])
})

test('AC-APP-028 · stop during selection or an active turn cancels only that round', async t => {
  function pending(r) {
    return new Promise((_, reject) => r.signal.addEventListener('abort', () => reject(Error('interrupted')), {once:true}))
  }
  const h = setup(t, {turn: pending})
  const selection = h.run()
  await h.wait(() => h.calls.length === 1)
  h.controller.abort()
  await assert.rejects(selection)
  assert.equal(h.state().threads.length, 1)
  const a = setup(t, {turn(r) { return r.botInstructions?.includes('审稿') ? pending(r) : answer(r) }})
  const task = a.run()
  await a.wait(() => a.updates.some(u => u.lines?.some(l => l.kind === 'answer')))
  a.controller.abort()
  await assert.rejects(task)
  const id = a.updates.find(u => u.threadId).threadId
  assert.equal(a.items(id).at(-1).group.outcome, 'stopped')
  assert.equal(a.calls.length, 4)
  assert.equal(a.host.collaboration().isGroupBusy(id),false)
})

test('AC-APP-026/027 · excluding a guest while consent is pending invalidates a same-tail approval', async t => {
  const h = setup(t)
  const first = await h.run()
  const threadId = first.threadId
  const removed = h.items(threadId).at(-1).group.members[0]
  const ctx = { ...h.ctx, confirm: async () => {
    await h.send({ kind: 'excludeGuest', threadId, round:first.round, pick:removed })
    return true
  } }
  await assert.rejects(new AppDiscussion(h.host).run({ ...base(), threadId, targetId:removed.bot.id }, ctx))
  assert.equal(h.calls.length, 5)
  assert.equal(h.items(threadId).at(-1).group.round, first.round)
})

test('AC-APP-028 · host selection and end-of-turn limits stop before starting more work', async t => {
  for (const tokens of [undefined, 0, 50000]) {
    const h = setup(t, {turn:r => ({text:answer(r).text, tokens})})
    await assert.rejects(h.run(), /用量/)
    assert.equal(h.calls.length, 1)
    assert.equal(h.state().threads.length, 1)
  }
  const h = setup(t, {turn: (r, calls) => r.prompt.startsWith('Moderate the discussion')
    ? reply(JSON.stringify({action:'ask',member:1,reason:'另有解释',question:'请说明' + calls.length}))
    : r.prompt.startsWith('You are a guest') ? reply('独立回复 ' + calls.length) : answer(r) })
  const result = await h.run()
  assert.equal(result.status, 'partial')
  assert.equal(result.result.outcome,'limit')
  assert.equal(h.calls.length, 7)
  assert.equal(result.lines.filter(l => l.kind === 'question').length,1)
})

test('AC-APP-027/028 · same-thread concurrency cannot steal the active round or block native stop', async t => {
  let pause = false
  const h = setup(t, {turn: async r => {
    if (!pause) return answer(r)
    return new Promise((_, reject) => r.signal.addEventListener('abort',()=>reject(Error('interrupted')), {once:true}))
  }})
  const start = await h.run()
  pause = true
  const input = {...base(),threadId:start.threadId,targetId:'a1'}
  const live = h.run(input)
  await h.wait(() => h.calls.length === 6)
  await assert.rejects(h.run({...input,key:randomUUID()}))
  const round = h.items(start.threadId).at(-1).group.round
  await h.send({kind:'stopGroup',threadId:start.threadId,round})
  const result = await live
  assert.equal(result.status,'partial')
  assert.equal(result.result.outcome,'stopped')
  assert.equal(h.calls.length,6)
  assert.equal(h.host.collaboration().isGroupBusy(start.threadId),false)
})
