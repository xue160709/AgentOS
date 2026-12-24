import { groupHarness } from '../scripts/group-harness.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
const m = { exports: {} }
const js = buildSync({
  stdin: {
    contents: [
      'src/group-chat',
      'src/chat-handoff',
      'src/group-intent',
      'src/thread-family',
      'src/chat-workspace-persistence',
      'electron/project-chat-broker',
      'electron/collaboration/service',
      'electron/collaboration/group-context',
      'electron/workspace-mirror-policy',
    ]
      .map((p) => "export * from './" + p + "'")
      .join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  packages: 'external',
  write: false,
  format: 'cjs',
}).outputFiles[0].text
Function('require', 'module', 'exports', js)(createRequire(import.meta.url), m, m.exports)
const {
  groupIntent,
  orderedFamily,
  normalizeChatWorkspaceState,
  publicContext,
  currentGuests,
  groupDelta,
  publicGroup,
  lastGroup,
} = m.exports
const pick = (backendId, anthropicModel) => ({ backendId, providerId: backendId, anthropicModel })
const host = pick('codex', 'gpt-5.6-luna'),
  neon = pick('antigravity', 'gemini-4-neon-high'),
  opus = pick('antigravity', 'claude-opus-5-5-high'),
  deep = pick('deepseek-harness', 'deepseek-flash')
const all = [host, neon, opus, deep]
const base = (id = 'main', parent, projectId = 'a') => ({
  id,
  projectId,
  title: id,
  creationSource: parent ? { kind: 'user', parentThreadId: parent } : { kind: 'user' },
  createdAt: 1,
  updatedAt: 1,
  chatState: { model: host.anthropicModel, modelPick: host, items: [] },
})
test('AC-GT-001/2 only explicit invites or direct addresses dispatch; ambiguity stays visible', () => {
  const resolve = (text, roster = []) => groupIntent(text, all, roster, host)
  for (const s of [
    '和 Neon、Opus 交流一下架构',
    '请和neon，opus讨论',
    '让 Neon 和 Opus 一起看看',
    'Discuss with Neon and Opus',
    'Discuss with Neon and Opus. First question.',
    '和 Neon、Opus 讨论下这个功能怎么实现？',
  ])
    assert.deepEqual(resolve(s)?.targets, [neon, opus], s)
  for (const s of [
    '比较一下 Neon 和 Opus',
    '先别和 Neon 讨论',
    '不要找 Opus 交流',
    '“和 Neon、Opus 讨论”是什么意思',
    '如果我说和 Neon、Opus 交流一下',
    '解释 @Neon 的含义',
    '`@Neon`',
    '> 和 Neon 讨论',
    '/btw 和 Neon 交流',
    '请阅读这段话：和 Neon、Opus 交流一下',
    '参考 Neon、Opus 的意见',
  ])
    assert.equal(resolve(s), undefined, s)
  assert.deepEqual(resolve('你们再聊聊', [neon, opus]).targets, [neon, opus])
  assert.deepEqual(resolve('Opus 反驳一下 Neon', [neon, opus]).targets, [opus])
  assert.deepEqual(resolve('@Neon 继续', [neon, opus]).targets, [neon])
  assert.deepEqual(resolve('@Neon？', [neon, opus]).targets, [neon])
  assert.equal(resolve('展开第二点', [neon, opus]), undefined)
  assert.equal(resolve('接下来你自己做', [neon, opus]).leave, true)
  assert.deepEqual(resolve('和 Neon、Opus 讨论时间安排').targets, [neon, opus])
  assert.deepEqual(resolve('和 Neon、Opus 讨论后端架构').targets, [neon, opus])
  assert.deepEqual(
    groupIntent('和 agy CLI 的 Neon 和 Opus 一起交流一下', all.concat(pick('claude-code', 'opus')), [], host)
      .targets,
    [neon, opus],
  )
  assert.equal(resolve('和 Neon 讨论是什么意思？'), undefined)
  assert.equal(resolve('@Luna 提个建议', [neon, opus]), undefined)
  assert.deepEqual(resolve('让 Neon 单独负责这部分', [neon, opus]), {
    targets: [neon],
    unresolved: [],
    branch: true,
  })
  assert.deepEqual(resolve('Neon 的方案不错，让它单独负责这个功能的设计', [neon, opus]).targets, [neon])
  assert.equal(resolve('和 Neon、未配置 交流一下'), undefined)
  assert.deepEqual(resolve('和 Neon、foobar 交流一下').unresolved, [{ name: 'foobar', choices: [] }])
  assert.ok(groupIntent('和 Opus 讨论', all.concat(pick('claude-code', 'opus')), [], host).unresolved.length)
})
test('AC-GT-008 order families, orphan, cycle, cross-project and detached roots once', () => {
  const rows = [
    base('d', 'b'),
    base('b', 'main'),
    base('c', 'main'),
    base(),
    base('o', 'gone'),
    base('x', 'y'),
    base('y', 'x'),
    base('z', 'main', 'b'),
  ]
  const sorted = orderedFamily(rows)
  assert.deepEqual(
    sorted.slice(0, 4).map((r) => [r.thread.id, r.depth]),
    [
      ['main', 0],
      ['b', 1],
      ['d', 2],
      ['c', 1],
    ],
  )
  assert.equal(new Set(sorted.map((r) => r.thread.id)).size, 8)
  assert.equal(sorted.find((r) => r.thread.id === 'z').depth, 0)
})
test('AC-GT-003 public context bounded, attributed and redacted', () => {
  const messages = [
    { type: 'tool', output: 'HIDDEN' },
    { type: 'thinking', content: 'HIDDEN' },
    { type: 'message', role: 'user', content: 'HIDDEN', status: 'streaming' },
    { type: 'message', role: 'user', content: 'A'.repeat(23000), status: 'done' },
    {
      type: 'message',
      role: 'assistant',
      content: 'CLOCK-72 api_key=SECRET8984 /Users/private/test.txt',
      status: 'done',
      attachments: [{ name: 'HIDDEN' }],
    },
  ]
  const text = JSON.stringify(publicContext(messages))
  assert.match(text, /CLOCK-72/)
  assert.doesNotMatch(text, /HIDDEN|SECRET8984|private/)
  assert.ok(text.length < 15000)
})

function setup(t, simulate) {
  const calls = []
  const app = groupHarness(m.exports, host, async (r) => {
    const payload = JSON.parse(r.prompt.split('\n').at(-1))
    calls.push({ ...r, ...payload })
    const override = await simulate?.(r, payload, calls)
    if (override) return override
    const text = payload.members
      ? payload.revisionsRemaining === undefined
        ? JSON.stringify({ criteria: 'compare', tasks: payload.members.map((m) => 'task ' + m.member) })
        : JSON.stringify({ action: 'finish', summary: 'Final-clock', evidence: 'checked' })
      : 'says ' + r.pick.anthropicModel
    return { text, tokens: 22 }
  })
  t.after(() => app.close())
  const main = app.lookup()
  main.chatState.sessionId = 'native-main'
  main.chatState.sessionBackendId = 'codex'
  main.chatState.items = [
    { type: 'message', id: 'initial', role: 'user', content: 'CLOCK-72', status: 'done' },
    { type: 'thinking', id: 'th', thinkingId: 't', content: 'HIDDEN', status: 'done' },
  ]
  return { ...app, calls }
}
test('AC-GT-001/2/3/5 host, concurrent answers, directed rebuttal and attribution survive restart and resume', async (t) => {
  const h = setup(t, (r, p) =>
    p.revisionsRemaining === 1
      ? {
          text: JSON.stringify({ action: 'ask', member: 2, reason: 'verify', question: 'measure again' }),
          tokens: 20,
        }
      : p.task === 'measure again'
        ? { text: 'confirmed', tokens: 32 }
        : undefined,
  )
  const cmd = h.group([neon, opus])
  await h.send(cmd)
  await h.idle()
  const rows = h.items().filter((i) => i.group)
  assert.deepEqual(
    rows.map((i) => i.group.kind),
    ['request', 'plan', 'answer', 'answer', 'question', 'answer', 'summary'],
  )
  assert.equal(rows.at(-1).group.outcome, 'done')
  assert.equal(h.calls.length, 6)
  assert.deepEqual(h.calls[1].publicMessages, h.calls[2].publicMessages)
  assert.ok(!h.calls[1].prompt.includes('says '))
  assert.ok(h.calls[4].prompt.includes('says ' + neon.anthropicModel))
  assert.equal(h.calls[4].pick.anthropicModel, opus.anthropicModel)
  assert.ok(
    h.calls.every(
      (c) => c.prompt.includes('CLOCK-72') && !c.prompt.includes('HIDDEN') && !c.prompt.includes('native-main'),
    ),
  )
  assert.equal(h.state().threads.length, 1)
  h.restart()
  assert.equal(h.items().at(-1).group.outcome, 'done')
  await h.send(cmd)
  assert.equal(h.calls.length, 6)
  await h.send(h.group([neon], { members: [neon, opus], text: '@Neon address the summary' }))
  await h.idle()
  assert.equal(h.calls.length, 7)
  assert.ok(h.calls[6].prompt.includes('Final-clock'))
  assert.equal(h.lookup().chatState.sessionId, 'native-main')
  await h.send({ kind: 'leaveGroup', round: h.items().at(-1).group.round })
  assert.equal(h.items().at(-1).group.closed, true)
  const result = await h.broker.submitRun({
    projectId: 'a',
    threadId: 'main',
    text: 'Continue',
    routeGeneration: 1,
  })
  assert.ok(result.ok)
  assert.match(h.submissions[0].discussionDelta, /Final-clock/)
  assert.equal(h.submissions[0].sessionId, 'native-main')
})
test('AC-GT-004 interrupt supersedes pending output even if backend ignores cancellation', async (t) => {
  let release
  const h = setup(t, (r, p) =>
    p.task === 'task 2'
      ? new Promise((resolve) => {
          release = resolve
        })
      : undefined,
  )
  const cmd = h.group([neon, opus])
  await h.send(cmd)
  await h.wait(() => h.items().at(-1)?.group?.kind === 'answer')
  await h.send(h.group([deep], { text: 'Talk only about performance' }))
  await h.idle()
  release({ text: 'STALE', tokens: 30 })
  await new Promise((r) => setImmediate(r))
  assert.equal(h.calls[2].signal.aborted, true)
  assert.ok(!JSON.stringify(h.items()).includes('STALE'))
  assert.equal(h.items().at(-1).group.speaker.backendId, 'deepseek-harness')
  assert.equal(h.items().find((i) => i.group?.kind === 'answer').group.outcome, 'interrupted')
  assert.equal(h.calls.length, 4)
})
for (const failure of ['format', 'failed', 'budget', 'unknown', 'repeat', 'stopped', 'changed', 'restart']) {
  test('AC-GT-004 bounded stop ' + failure, async (t) => {
    let release
    const h = setup(t, (r, p) => {
      if (p.revisionsRemaining !== undefined && ['format', 'repeat'].includes(failure))
        return {
          text:
            failure === 'format'
              ? 'no json'
              : JSON.stringify({ action: 'ask', member: 1, reason: 'check', question: 'again' }),
          tokens: 10,
        }
      if (!p.task) return
      if (p.task === 'task 2') {
        if (failure === 'failed') throw Error('server failure')
        if (failure === 'budget') return { text: 'cap', tokens: 50000 }
        if (failure === 'unknown') return { text: 'no reading' }
        if (failure === 'changed')
          return new Promise((resolve) => {
            release = resolve
          })
        if (['stopped', 'restart'].includes(failure))
          return new Promise((resolve) =>
            r.signal.addEventListener('abort', () => resolve({ text: 'LATE', tokens: 10 })),
          )
      }
    })
    const cmd = h.group([neon, opus], { budget: 50000 })
    await h.send(cmd)
    await h.wait(() => h.items().some((m) => m.group?.kind === 'answer'))
    if (failure === 'restart') {
      h.restart()
      assert.equal((await h.send({ kind: 'get' })).group, undefined)
    }
    if (failure === 'stopped') await h.send({ kind: 'stopGroup', round: cmd.id })
    if (failure === 'changed') {
      assert.ok(
        (await h.broker.setThreadModel({ projectId: 'a', threadId: 'main', modelPick: deep, routeGeneration: 1 }))
          .ok,
      )
      release({ text: 'LATE', tokens: 22 })
    }
    await h.idle()
    if (failure !== 'restart') assert.equal(h.items().at(-1).group.outcome, failure)
    if (failure === 'format' || failure === 'repeat') {
      assert.equal(h.items().at(-1).group.usage.calls, h.calls.length)
      assert.ok(h.items().at(-1).group.usage.tokens > h.items().reduce((n, m) => n + (m.group?.tokens || 0), 0))
      return
    }
    if (failure === 'failed' || failure === 'unknown') assert.deepEqual(h.items().at(-1).group.failed, [opus])
    assert.doesNotMatch(JSON.stringify(h.items()), /LATE|Final-clock/)
    assert.equal(h.calls.length, 3)
  })
}
test('AC-GT-006/7/8 child, siblings, reply, cross-project, fork, promote, detach, archive & restore', async (t) => {
  const h = setup(t)
  const branch = { kind: 'branch', pick: neon, id: randomUUID(), title: 'first', brief: 'Check it' }
  const a = (await h.send(branch)).createdThread
  assert.equal((await h.send(branch)).createdThread, a)
  assert.equal(h.lookup(a).creationSource.parentThreadId, 'main')
  assert.match(JSON.stringify(h.items(a)), /CLOCK-72/)
  assert.doesNotMatch(JSON.stringify(h.lookup(a)), /native-main|HIDDEN/)
  const mail = (threadId, target) => ({
    threadId,
    kind: 'start',
    id: randomUUID(),
    mode: 'mail',
    text: 'note',
    targets: [target],
    budget: 50000,
    revisions: 0,
  })
  const sendMail = async (id, target) => (await h.send(mail(id, target))).discussions[0]
  const b = (await sendMail('main', { projectId: 'a', title: 'second', pick: opus })).peers[0].threadId
  const cross = (await sendMail('main', { projectId: 'b', title: 'outside', pick: deep })).peers[0].threadId
  assert.equal(h.lookup(b).creationSource.parentThreadId, 'main')
  assert.deepEqual(h.lookup(cross).creationSource, { kind: 'user', originThreadId: 'main' })
  assert.doesNotMatch(JSON.stringify(h.items(cross)), /CLOCK/)
  for (const [from, to] of [
    ['main', a],
    [a, b],
    [b, 'main'],
  ]) {
    const d = await sendMail(from, { projectId: 'a', threadId: to })
    await h.send({ kind: 'reply', threadId: to, discussion: d.id, id: randomUUID(), text: 'ok' })
    assert.equal((await h.send({ kind: 'get', threadId: from })).discussions[0].lines.at(-1).text, 'ok')
  }
  assert.equal(h.calls.length, 0)
  await h.send({ kind: 'btw', id: randomUUID(), question: 'one', pick: neon })
  await h.wait(async () => (await h.send({ kind: 'get' })).aside.turns[0].state === 'done')
  const promoted = (await h.send({ kind: 'promote', id: randomUUID() })).createdThread
  assert.equal(h.lookup(promoted).creationSource.parentThreadId, 'main')
  const fork = await h.broker.forkThread({
    projectId: 'a',
    threadId: 'main',
    messageId: 'initial',
    routeGeneration: 1,
  })
  assert.equal(h.lookup(fork.value.threadId).creationSource.parentThreadId, 'main')
  h.restart()
  assert.equal(h.lookup(a).creationSource.parentThreadId, 'main')
  assert.equal(h.lookup(cross).creationSource.originThreadId, 'main')
  await h.send({ kind: 'detach', threadId: b })
  assert.deepEqual(h.lookup(b).creationSource, { kind: 'user' })
  assert.ok((await h.broker.archiveThread({ threadId: 'main', projectId: 'a', routeGeneration: 1 })).ok)
  h.restart()
  assert.equal(h.lookup(a).archivedAt, undefined)
  assert.ok((await h.broker.submitRun({ projectId: 'a', threadId: a, text: 'continue', routeGeneration: 1 })).ok)
  assert.match(h.submissions[0].handoffContext, /CLOCK-72/)
})
test('AC-GT-008 unknown models, nonmembers, malformed and unauthorized payloads cannot dispatch', async (t) => {
  const h = setup(t)
  for (const input of [
    { members: [opus] },
    { targets: [neon, neon] },
    { members: [neon, host] },
    { cwd: '/private' },
    { revisions: 9 },
    { members: [] },
    { targets: [{ ...neon, sessionId: 'bad' }] },
    { threadId: 'absent' },
  ])
    await assert.rejects(h.send(h.group([neon], { ...input })))
  await assert.rejects(
    h.send({ kind: 'branch', title: 'x', pick: opus, id: randomUUID(), parentThreadId: 'forged' }),
  )
  assert.equal(h.calls.length, 0)
  assert.equal(h.state().threads.length, 1)
})

test('AC-GT-002 guest takes over as moderator, original roles and precise removal survive restart', async (t) => {
  const h = setup(t)
  await h.send(h.group([neon, opus]))
  await h.idle()
  const previous = lastGroup(h.items())
  assert.ok(
    (await h.broker.setThreadModel({ projectId: 'a', threadId: 'main', modelPick: neon, routeGeneration: 1 })).ok,
  )
  const guests = currentGuests(previous, neon)
  assert.deepEqual(guests, [host, opus])
  assert.equal(h.lookup().chatState.sessionId, undefined)
  await h.send(h.group(guests, { text: '你们再聊聊' }))
  await h.idle()
  const current = lastGroup(h.items())
  assert.deepEqual(current.host, neon)
  assert.deepEqual(
    h.calls.slice(4).map((c) => c.pick),
    [neon, host, opus, neon],
  )
  assert.ok(h.calls[4].prompt.includes('Final-clock'))
  const exclude = { kind: 'excludeGuest', round: current.round, pick: opus }
  await assert.rejects(h.send({ ...exclude, round: previous.round }))
  await assert.rejects(h.send({ ...exclude, pick: deep }))
  await h.send(exclude)
  h.restart()
  assert.deepEqual(currentGuests(lastGroup(h.items())), [host])
  assert.deepEqual(lastGroup(h.items()).members, [host, opus])
  assert.deepEqual(h.items().find((i) => i.group?.kind === 'plan').group.host, host)
  await h.send({ ...exclude, pick: host })
  assert.equal(lastGroup(h.items()), undefined)
})
test('AC-GT-003/4 do not share a stopped prompt or private IDs in later native turns and branches', async (t) => {
  const h = setup(t, (r, p) =>
    p.goal === 'DROP-ME'
      ? new Promise((resolve) => r.signal.addEventListener('abort', () => resolve({ text: 'stale', tokens: 5 })))
      : undefined,
  )
  const cmd = h.group([neon], { text: 'DROP-ME' })
  await h.send(cmd)
  await h.send({ kind: 'stopGroup', round: cmd.id })
  await h.send(h.group([neon, opus]))
  await h.idle()
  assert.doesNotMatch(h.calls.at(-1).prompt, /DROP-ME/)
  assert.doesNotMatch(groupDelta(h.items()), /DROP-ME/)
  const branch = await h.send({ kind: 'branch', id: randomUUID(), title: 'Check', pick: deep })
  h.restart()
  const items = h.items(branch.createdThread)
  const copied = items.filter((i) => i.group)
  assert.equal(copied.length, 5)
  assert.ok(copied.every((m) => m.group.closed && !m.group.tokens && !m.group.usage))
  assert.deepEqual(copied.at(-1).group.speaker, host)
  assert.equal(lastGroup(items), undefined)
  assert.doesNotMatch(JSON.stringify(items), /DROP-ME|HIDDEN|native-main/)
  const normalized = publicGroup({
    ...copied.at(-1).group,
    sessionId: 'NEVER',
    usage: { calls: 3, tokens: 52, apiKey: 'NEVER' },
    reportedModel: 'NEVER @bad',
  })
  assert.doesNotMatch(JSON.stringify(normalized), /NEVER/)
})
test('AC-GT-003 preserve the original question and recent turns in a long discussion within the shared limit', async (t) => {
  const h = setup(t)
  await h.send(h.group([neon, opus]))
  await h.idle()
  h.items().push(
    ...Array.from({ length: 50 }, (_, i) => ({
      type: 'message',
      role: 'user',
      id: 'm' + i,
      content: 'x'.repeat(3000) + 'END' + i,
      status: 'done',
    })),
  )
  const context = publicContext(h.items())
  assert.ok(context.length <= 18)
  assert.ok(context.reduce((n, line) => n + line.text.length, 0) <= 12000)
  assert.match(JSON.stringify(context), /CLOCK-72/)
  assert.match(context.at(-1).text, /END49$/)
  assert.doesNotMatch(JSON.stringify(context), /END19|HIDDEN/)
})
test('AC-GT-004 only a requested guest is retried following partial failure, no duplicate usage or automatic recall', async (t) => {
  let fail = true
  const h = setup(t, (r, p) => {
    if (p.task === 'task 2' && fail) throw Error('server')
    if (!fail) return { text: 'recovered', reportedModel: 'resolved-guest', tokens: 75 }
  })
  const first = h.group([neon, opus])
  await h.send(first)
  await h.idle()
  assert.equal(lastGroup(h.items()).outcome, 'failed')
  assert.deepEqual(lastGroup(h.items()).usage, { calls: 3, tokens: 44 })
  assert.equal(h.items().at(-1).group.speaker.anthropicModel, neon.anthropicModel)
  fail = false
  await h.send(first)
  assert.equal(h.calls.length, 3)
  await h.send(h.group([opus], { members: [neon, opus], text: '@Opus please retry' }))
  await h.idle()
  h.restart()
  assert.equal(h.calls.length, 4)
  assert.equal(h.calls.at(-1).pick.anthropicModel, opus.anthropicModel)
  assert.equal(lastGroup(h.items()).reportedModel, 'resolved-guest')
  assert.deepEqual(lastGroup(h.items()).usage, { calls: 1, tokens: 75 })
})

test('AC-GT-001/002 mentioning a prior answer or cancelling a request never authorizes another round', () => {
  const observers = [neon, opus]
  for (const text of [
    '和 Neon、Opus 讨论过的内容，帮我整理一下。',
    '和 Neon、Opus 讨论这件事就不用了，你自己回答就行。',
    '大家讨论得很充分，接下来只问你一个问题。',
    '和 Neon、Opus 交流的那次结果能再解释下吗？',
    '和 Neon 讨论了一天，结果如何？',
    '让 Opus 评估过的方案是什么？',
    '邀请 Neon 和 Opus 讨论的记录在哪里？',
    '和 Neon、Opus 交流一下。\n算了，别再问他们。',
    '和 Neon、Opus 交流一下这句话怎么翻译？',
    '和 Neon 讨论已经结束了。',
    '大家怎么看过的材料？',
    '大家讨论完的记录在哪里？',
    '大家聊得不错，谢谢。',
    '你们说的第二点是什么意思？',
    'Opus 回答过的那道题',
    '@Neon 的答复很有道理，麻烦你整理一下',
    '@Neon 不用回答，主持人自己总结',
    '问问 Neon 讨论进度就算了。',
    'Discuss with Neon and Opus? Actually, do not ask them.',
    'Everyone, thanks for the input.',
    'All of you agreed earlier.',
    'Ask Neon and Opus. Never mind.',
  ]) {
    for (const roster of [[], observers]) assert.equal(groupIntent(text, all, roster, host), undefined, text)
  }
  for (const text of [
    '和 Neon、Opus 讨论一下，不要改代码。',
    '请和 Neon、Opus 讨论该怎么实现？',
    '你们再聊聊',
    '你们说说第二个风险',
    '大家继续讨论',
    'Everyone, please review the plan',
    '@all please continue',
  ])
    assert.deepEqual(groupIntent(text, all, observers, host)?.targets, observers, text)
})

test('AC-GT-008 restore breaks cyclic parent and origin navigation while retaining valid descendants and history', (t) => {
  const h = setup(t)
  const input = {
    ...h.state(),
    threads: [
      base('a1', 'a2'),
      base('a2', 'a1'),
      base('descendant', 'a2'),
      base('root'),
      base('solo', 'solo'),
      base('other', 'root', 'b'),
      base('origin'),
      base('peer', null, 'b'),
    ],
  }
  input.threads[6].creationSource = { kind: 'user', originThreadId: 'peer' }
  input.threads[7].creationSource = { kind: 'user', originThreadId: 'origin' }
  input.threads[0].chatState.items = [
    { type: 'message', role: 'user', status: 'done', content: 'keep me', id: 'history' },
  ]
  for (const peers of [input.threads, [...input.threads].reverse()]) {
    const normalized = normalizeChatWorkspaceState({ ...input, threads: peers })
    const rows = normalized.threads
    assert.equal(rows.length, 8)
    assert.equal(rows.find((t) => t.id === 'a1').chatState.items[0].content, 'keep me')
    for (const t of rows)
      assert.deepEqual(
        t.creationSource,
        t.id === 'descendant' ? { kind: 'user', parentThreadId: 'a2' } : { kind: 'user' },
        t.id,
      )
    assert.deepEqual(normalizeChatWorkspaceState(normalized).threads, rows)
  }
  const chain = Array.from({ length: 7500 }, (_, i) => base('n' + i, i ? 'n' + (i - 1) : undefined)).reverse()
  const deep = normalizeChatWorkspaceState({ ...input, threads: chain })
  assert.equal(deep.threads.length, 7500)
  assert.equal(deep.threads[0].creationSource.parentThreadId, 'n7498')
})

test('AC-GT-008 legacy mirror retains ordinary updates but cannot create, replace or silently remove discussion records', async (t) => {
  const h = setup(t)
  await h.send(h.group([neon, opus]))
  await h.idle()
  const { createdThread } = await h.send({ kind: 'branch', id: randomUUID(), pick: opus, title: 'child' })
  const current = normalizeChatWorkspaceState(h.state())
  const mirror = m.exports.validatedWorkspaceMirror
  const roundtrip = mirror(JSON.parse(JSON.stringify(current)), current)
  assert.deepEqual(roundtrip.threads, current.threads)
  const next = structuredClone(current)
  next.threads[0].title = 'Edited title'
  assert.equal(mirror(next, current).threads[0].title, 'Edited title')
  for (const alter of [
    (state) => {
      state.threads.find((t) => t.id === createdThread).creationSource = { kind: 'user' }
    },
    (state) => {
      state.threads.find((t) => t.id === 'main').creationSource = { kind: 'user', originThreadId: 'untrusted' }
    },
    (state) => {
      state.threads = state.threads.filter((t) => t.id !== createdThread)
    },
    (state) => {
      state.threads.find((t) => t.id === 'main').chatState.items.at(-1).content = 'forged'
    },
    (state) => {
      state.threads.push(base('new-forgery', 'main'))
    },
  ]) {
    const copy = structuredClone(current)
    alter(copy)
    assert.throws(() => mirror(copy, current), /Workspace discussion changed/)
  }
})

test('AC-GT-001 final participation decision is separate from discussion limits, including later lines', () => {
  const names = [neon, opus]
  const invite = '和 Neon、Opus 交流一下'
  const constraints = [
    '先不要改代码。',
    '不要修改文件',
    '别写代码，先给我方案',
    '不要让他们改代码',
    '不需要他们执行操作',
    '不用调用工具',
    '先别执行任何命令',
    '禁止调用任何工具',
    '不要用工具',
    '不要联网',
    '不调用 MCP',
    '不要重复现有方案',
    '不需要展开太多',
    '不要说客套话',
    '不要给我发邮件',
    '先不要提交',
    '请不要执行代码',
    '不要用 Shell 命令',
    '不要运行测试',
    '不需要额外配置',
    '请分别回答',
    '分别问我一个问题',
    '计算了一下时间',
    '别让他们动代码',
    '不要让 Neon 和 Opus 动代码',
    '先不用写文档',
    '不要调用命令行工具',
    '先不要使用任何工具',
    '不用额外运行脚本',
    '请求为什么被取消',
    '帮我分析为何服务突然停止',
    '演示如何撤回',
    '请讨论等待停止',
  ]
  const withdraw = [
    '不要问他们。',
    '先别问',
    '不要问了',
    '别再去问他们了',
    '不用咨询他们',
    '别叫上他们',
    '不用请他们',
    '不要再联系他们',
    '不要再实际邀请',
    '不用叫他们了',
    '取消邀请',
    '撤销本次邀请',
    '取消刚才的讨论',
    '不用他们回答了',
    '不要让其他模型参与',
    '别让他们参与',
    '不要让他们回答',
    '请勿通知他们',
    '不要发给他们',
    '不要开启群聊',
    '先别开群',
    '不要给嘉宾发消息',
    '不要跟他们分享',
    '别邀请 Neon',
    '算了',
    '不用了',
    '只问你',
    '只听主持人',
    '你自己回答就行',
    '不用麻烦他们',
    '先不要',
    '不要调用其他模型',
    '不要在群里讨论',
    '不要请求其他模型',
    '不要分享这段上下文',
    '不要把我的消息发给他们',
    '先不用再问',
    '不用他们来回答',
    '别让 Neon 和 Opus 回答',
    '请取消',
    '别找他们了',
    '先不要再和他们讨论',
    '不要再和 Neon、Opus 讨论了',
    '不需要再请他们参与',
    '别再请他们了',
    '先不用问他们了',
    '不用再打扰了',
    '不用问了',
    '算了吧',
    '停止讨论',
    '停止',
    '现在撤回',
    '请先取消',
  ]
  assert.deepEqual(groupIntent('@Neon 等待停止', all, names, host)?.targets, [neon])
  for (const join of ['。\n', '，', '。', '\n\n', '！ ']) {
    for (const limit of constraints)
      assert.deepEqual(groupIntent(invite + join + limit, all, names, host)?.targets, names, limit)
    for (const veto of withdraw) assert.equal(groupIntent(invite + join + veto, all, names, host), undefined, veto)
  }
  for (const phrase of [
    'Do not change the files.',
    "Don't use tools.",
    'Do not call external tools.',
    'No need to write any code.',
  ])
    assert.deepEqual(groupIntent('Discuss with Neon and Opus. ' + phrase, all, [], host)?.targets, names, phrase)
  for (const phrase of [
    "Don't ask them.",
    'Never mind.',
    'Do not invite them.',
    'Do not consult them.',
    'No need to involve them.',
    "Don't call other models.",
    'Cancel the invitation.',
    'Do not send this to them.',
    'Answer on your own.',
  ])
    assert.equal(groupIntent('Discuss with Neon and Opus.\n' + phrase, all, [], host), undefined, phrase)
})

const note = (role, content, extra) => ({
  type: 'message',
  role,
  content,
  id: randomUUID(),
  status: 'done',
  ...extra,
})
const manualSummary = (summary) => ({
  type: 'context_compaction',
  id: 'handoff-' + randomUUID(),
  status: 'done',
  trigger: 'manual',
  summary,
})

test('AC-GC-001 one shared goal and room for every voice, even in a long mixed transcript', async (t) => {
  const h = setup(t, (r, p) => {
    if (!p.task) return
    const voice = r.pick.anthropicModel
    return { text: 'DISSENT-' + voice + '\n' + '细节🪴'.repeat(5000) + '\nEND-' + voice, tokens: 31 }
  })
  await h.send(h.group([neon, opus], { text: 'ORIGINAL-DEBATE' }))
  await h.idle()
  const initial = JSON.stringify(h.items())
  h.items().push(...Array.from({ length: 36 }, (_, i) => note('user', 'later-' + i + '中'.repeat(2500))))
  h.items().push(note('user', 'LATEST-RULE'), note('assistant', 'OK'))
  const target = [neon, opus, deep]
  const goal = 'ONE-COPY-' + '问'.repeat(5990)
  await h.send(h.group(target, { text: goal }))
  await h.idle()
  const calls = h.calls.slice(-5)
  assert.equal(calls.length, 5)
  assert.ok(h.items().at(-1).group.outcome === 'done')
  assert.deepEqual(calls[1].publicMessages, calls[2].publicMessages)
  assert.deepEqual(calls[1].publicMessages, calls[3].publicMessages)
  for (const c of calls) {
    assert.equal(c.prompt.split('ONE-COPY-').length, 2)
    assert.equal(c.goal, goal)
    assert.ok(c.publicMessages.length + 1 <= 18)
    assert.ok(c.goal.length + c.publicMessages.reduce((n, x) => n + x.text.length, 0) <= 12000)
    for (const needle of ['CLOCK-72', 'LATEST-RULE', 'ORIGINAL-DEBATE', 'Final-clock'])
      assert.ok(c.prompt.includes(needle), needle)
    assert.doesNotMatch(c.prompt, /HIDDEN|native-main|[\uD800-\uDFFF]/u)
  }
  const final = calls.at(-1)
  for (const member of target) {
    const text = final.publicMessages.findLast((m) => m.from.includes(member.anthropicModel)).text
    assert.ok(text.startsWith('DISSENT-' + member.anthropicModel))
    assert.ok(text.endsWith('END-' + member.anthropicModel))
    assert.match(text, /…/)
  }
  assert.equal(JSON.stringify(h.items().slice(0, JSON.parse(initial).length)), initial)
  const share = h.items().at(-1).group.shared
  assert.equal(share.messages, final.publicMessages.length + 1)
  assert.equal(share.characters, goal.length + final.publicMessages.reduce((n, x) => n + x.text.length, 0))
  assert.equal(share.compacted, true)
  h.restart()
  assert.deepEqual(h.items().at(-1).group.shared, share)
  const out = publicGroup({ ...h.items().at(-1).group, shared: { ...share, rawText: 'HIDDEN' } })
  assert.deepEqual(out.shared, share)
  for (const invalid of [
    { messages: 19, characters: 1, compacted: true },
    { messages: 3, characters: 12001, compacted: true },
    { ...share, compacted: 'yes' },
  ])
    assert.equal(publicGroup({ ...out, shared: invalid }).shared, undefined)
})

test('AC-GC-002/3 /compact is private, pending discussion reaches the host once, and old transcripts stay usable', async (t) => {
  const h = setup(t)
  await h.send(h.group([neon, opus]))
  await h.idle()
  const before = h.items().at(-1).group
  h.items().push(note('user', '/compact PRIVATE-FOCUS'), note('assistant', 'PRIVATE-RESPONSE'))
  assert.match(groupDelta(h.items()), /Final-clock/)
  h.items().push(note('user', 'retry'), note('assistant', 'error', { status: 'error' }))
  assert.match(groupDelta(h.items()), /Final-clock/)
  h.items().push(note('user', 'continue'), note('assistant', 'done'))
  assert.equal(groupDelta(h.items()), undefined)
  h.items().push(manualSummary('PRIVATE-DIGEST'))
  h.items().push(note('user', 'New after summary api_key=SECRET8984'))
  const msg = '@Neon ONLY-ONCE'
  await h.send(h.group([neon], { text: msg, members: [neon, opus] }))
  await h.idle()
  const last = h.calls.at(-1)
  assert.ok(last.prompt.includes('Final-clock'))
  assert.equal(last.prompt.split('ONLY-ONCE').length, 2)
  assert.doesNotMatch(last.prompt, /PRIVATE-|SECRET8984|HIDDEN|native-main/)
  const child = await h.send({ kind: 'branch', id: randomUUID(), title: 'Continuity', pick: deep })
  const copied = JSON.stringify(h.items(child.createdThread))
  assert.doesNotMatch(copied, /PRIVATE-|SECRET8984|HIDDEN|native-main/)
  assert.match(copied, /Final-clock/)
  assert.equal(publicGroup({ ...before, shared: undefined }).shared, undefined)
  assert.equal(h.calls.length, 5)
})

test('AC-GC-003 main handoff preserves the private digest and bounded attributed updates, including after retry', async (t) => {
  const h = setup(t, (r, p) =>
    p.task
      ? {
          text:
            'BEGIN-' +
            r.pick.anthropicModel +
            ' \n' +
            '🪴"\n'.repeat(4500) +
            ' LAST-' +
            r.pick.anthropicModel,
          tokens: 19,
        }
      : undefined,
  )
  h.items().push(manualSummary('KEEP-DIGEST ' + '摘'.repeat(5990)))
  await h.send(h.group([neon, opus, deep], { text: 'NEW-DECISION' }))
  await h.idle()
  const handoff = m.exports.buildHandoffContext(h.items())
  assert.ok(handoff.length <= 12000)
  assert.match(handoff, /KEEP-DIGEST/)
  assert.doesNotMatch(handoff, /CLOCK-72|HIDDEN/)
  const delta = groupDelta(h.items())
  assert.ok(delta.length <= 10000)
  for (const context of [handoff, delta]) {
    for (const marker of [
      'NEW-DECISION',
      'Final-clock',
      ...[neon, opus, deep].flatMap((m) => ['BEGIN-' + m.anthropicModel, 'LAST-' + m.anthropicModel]),
    ])
      assert.ok(context.includes(marker), marker)
    assert.doesNotMatch(context, /[\uD800-\uDFFF]/u)
  }
  await h.broker.submitRun({ projectId: 'a', threadId: 'main', text: 'continue', routeGeneration: 1 })
  assert.equal(h.submissions[0].retryHandoffContext, handoff)
  assert.equal(h.submissions[0].discussionDelta, delta)
  assert.equal(h.submissions[0].handoffContext, undefined)
})

test('AC-GC-002 an abandoned round is still readable but not replayed after restart', async (t) => {
  const h = setup(t)
  const raw = { round: randomUUID(), host, members: [neon], through: 1 }
  h.items().push(note('user', 'ORPHAN-PRIVATE', { group: { ...raw, kind: 'request' } }))
  h.items().push(
    note('assistant', 'ORPHAN-REPLY', { group: { ...raw, kind: 'answer', speaker: neon, through: 2 } }),
  )
  h.restart()
  assert.match(JSON.stringify(h.items()), /ORPHAN-REPLY/)
  assert.equal(groupDelta(h.items()), undefined)
  assert.doesNotMatch(m.exports.buildHandoffContext(h.items()), /ORPHAN-/)
  await assert.rejects(h.send(h.group([neon], { text: '/compact SECRET-FOCUS' })))
  assert.equal(h.calls.length, 0)
  await h.send(h.group([neon], { text: 'Fresh question' }))
  await h.idle()
  assert.doesNotMatch(h.calls.at(-1).prompt, /ORPHAN-|SECRET-FOCUS/)
  assert.match(h.calls.at(-1).prompt, /CLOCK-72/)
  assert.equal(h.items().at(-1).group.outcome, 'done')
})

test('AC-GC-001 complete rounds get smaller on follow-up and before native resume', async (t) => {
  const h = setup(t, (r, p) =>
    p.task
      ? { text: 'Open ' + r.pick.anthropicModel + ' ' + '细节'.repeat(4000) + ' End', tokens: 31 }
      : undefined,
  )
  await h.send(h.group([neon, opus, deep]))
  await h.idle()
  const review = h.calls.at(-1)
  assert.ok(review.publicMessages.some((m) => m.text.length > 1700))
  await h.send(h.group([neon], { text: 'Follow up once', members: [neon, opus, deep] }))
  await h.idle()
  const follow = h.calls.at(-1)
  const delta = groupDelta(h.items())
  for (const payload of [follow.prompt, delta]) {
    assert.match(payload, /Final-clock/)
    for (const m of [neon, opus, deep]) assert.ok(payload.includes(m.anthropicModel))
    assert.ok(payload.length < 5000)
  }
  assert.equal(h.items().at(-1).group.shared.compacted, true)
  assert.equal(h.calls.length, 6)
})

test('AC-GC-002/3 ordinary host context survives a model switch without forwarding file metadata to guests', async (t) => {
  const h = setup(t)
  h.items().push(
    note('user', 'Check /Users/local/task.md', {
      attachments: [{ name: 'PRIVATE-PLAN.txt', kind: 'text', text: 'NEVER-IN-PROMPT' }],
    }),
  )
  await h.send(h.group([neon, opus]))
  await h.idle()
  for (const call of h.calls) assert.doesNotMatch(call.prompt, /PRIVATE-PLAN|NEVER-IN-PROMPT|\/Users\/local/)
  const branch = await h.send({ kind: 'branch', title: 'Branch', id: randomUUID(), pick: deep })
  assert.doesNotMatch(
    JSON.stringify(h.items(branch.createdThread)),
    /PRIVATE-PLAN|NEVER-IN-PROMPT|\/Users\/local/,
  )
  assert.ok(
    (await h.broker.setThreadModel({ projectId: 'a', threadId: 'main', modelPick: deep, routeGeneration: 1 }))
      .ok,
  )
  assert.ok(
    (await h.broker.submitRun({ projectId: 'a', threadId: 'main', text: 'continue', routeGeneration: 1 })).ok,
  )
  const payload = h.submissions[0]
  assert.equal(payload.discussionDelta, undefined)
  assert.equal(payload.retryHandoffContext, undefined)
  assert.match(payload.handoffContext, /PRIVATE-PLAN\.txt/)
  assert.match(payload.handoffContext, /\/Users\/local\/task\.md/)
  assert.doesNotMatch(payload.handoffContext, /NEVER-IN-PROMPT|native-main/)
  assert.match(payload.handoffContext, /Final-clock/)
})

test('AC-GC-002 redact complete credential values before taking excerpts or branching', async (t) => {
  const h = setup(t, (_r, p) => {
    if (p.task) return { text: 'safe answer\nCLIENT_SECRET="MEMBER!VALUE"\nstill safe', tokens: 9 }
  })
  const examples = [
    'Authorization: Basic U3ludGhldGljOkhJRERFTg==',
    'password="ab!SYNTH-SUFFIX"',
    'password=VALUE!SYNTH-SECOND',
    'OPENAI_API_KEY=syn!SYNTH-KEY',
    '密码：\'SYNTH 中文 !*\'',
    '{"accessToken":"ONE\\\" and SYNTH-TWO","status":"ok"}',
    'Proxy-Authorization: Bearer SYNTH.SECRET!END',
    'client_secret="long ' + 'x'.repeat(13600) + ' SYNTH-TAIL"',
    'token=`SYNTH hidden text`',
    'token SYNTH_123',
    'Authorization Basic SYNTH-U3ludGhldGlj',
    'See "/Users/local/My Project/SYNTH-PLAN.md" here',
  ]
  const ordinary = 'Keep the token budget and token usage visible. Token 12000.'
  h.items().push(...examples.map((text) => note('user', text)), note('user', ordinary))
  await h.send(h.group([neon, opus], { text: 'Check plan\npassword="SYNTH!Goal"\nRemember both endpoints' }))
  await h.idle()
  assert.equal(h.calls.length, 4)
  const branch = await h.send({ kind: 'branch', id: randomUUID(), pick: deep, title: 'Safe child' })
  const copied = JSON.stringify(h.items(branch.createdThread))
  for (const text of [...h.calls.map((c) => c.prompt), copied, groupDelta(h.items())]) {
    assert.doesNotMatch(text, /U3ludG|SYNTH|MEMBER!|VALUE!|ONE\\\\/)
    assert.match(text, /Remember both endpoints/)
  }
  for (const text of [...h.calls.map((c) => c.prompt), copied]) assert.ok(text.includes(ordinary))
  assert.match(copied, /still safe/)
  for (const text of examples) assert.ok(h.items().some((m) => m.content === text))
})

test('AC-GC-001 keep the original main task as well as constraints before and after the first invitation', async (t) => {
  const h = setup(t)
  const filler = () => Array.from({ length: 22 }, (_, i) => note('assistant', 'background-' + i + 'x'.repeat(2000)))
  h.items().push(...filler(), note('user', 'BEFORE-INVITE'), note('assistant', 'OK'))
  for (let i = 1; i <= 4; i++) {
    if (i > 1) h.items().push(note('user', 'NEW-RULE-' + i), note('assistant', 'ACK'))
    await h.send(h.group([neon, opus, deep], { text: 'ROUND-' + i }))
    await h.idle()
    for (const { prompt } of h.calls.slice(-5)) {
      const markers = ['CLOCK-72', 'BEFORE-INVITE', 'ROUND-1']
      if (i > 1) markers.push('NEW-RULE-' + i)
      for (const marker of markers)
        assert.ok(prompt.includes(marker), marker + ' missing in round ' + i)
    }
  }
  for (const text of [m.exports.buildHandoffContext(h.items()), JSON.stringify(publicContext(h.items()))]) {
    assert.match(text, /CLOCK-72/)
    assert.match(text, /NEW-RULE-4/)
  }
  const child = (await h.send({ kind: 'branch', id: randomUUID(), title: 'Independent follow-up', pick: neon })).createdThread
  h.restart()
  await h.send(h.group([host], { threadId: child, text: 'CHILD-FOLLOWUP' }))
  await h.idle(child)
  assert.match(h.calls.at(-1).prompt, /CHILD-FOLLOWUP/)
  assert.match(h.calls.at(-1).prompt, /CLOCK-72/)
  assert.match(h.calls.at(-1).prompt, /NEW-RULE-4/)
  assert.equal(h.items(child).at(-1).group.usage.calls, 1)

  await h.send({ kind: 'leaveGroup', round: h.items().at(-1).group.round })
  h.items().push(note('user', 'NEXT-ORIGINAL'), ...filler(), note('user', 'NEXT-RULE'))
  await h.send(h.group([neon], { text: 'NEXT-ROUND' }))
  await h.idle()
  const next = h.calls.at(-1).prompt
  assert.match(next, /NEXT-ORIGINAL/)
  assert.match(next, /NEXT-RULE/)
  assert.doesNotMatch(next, /CLOCK-72|BEFORE-INVITE/)
})

test('AC-GC-001/2 direct questions in a child do not evict the parent task at the 18-message boundary', async (t) => {
  const h = setup(t)
  for (let i = 0; i < 26; i++) h.items().push(note('assistant', 'NOTE-' + i))
  h.items().push(note('user', 'PREVIOUS-RULE'))
  await h.send(h.group([neon], { text: 'DIRECT-QUESTION' }))
  await h.idle()
  const child = (await h.send({ kind: 'branch', id: randomUUID(), title: 'Next', pick: neon })).createdThread
  assert.equal(h.items(child).length, 18)
  assert.match(JSON.stringify(h.items(child)), /CLOCK-72/)
  h.restart()
  const inherited = h.items(child).filter((item) => item.group)
  assert.ok(inherited.length > 0)
  assert.ok(inherited.every(({ group }) => group.copied && group.closed && !group.usage && !group.tokens))
  assert.equal(lastGroup(h.items(child)), undefined)
  await h.send(h.group([host], { threadId: child, text: 'RECALL' }))
  await h.idle(child)
  const call = h.calls.at(-1)
  assert.equal(call.goal, 'RECALL')
  for (const marker of ['CLOCK-72', 'PREVIOUS-RULE', 'DIRECT-QUESTION'])
    assert.ok(call.prompt.includes(marker), marker)
  assert.equal(call.publicMessages.length, 17)
  assert.equal(h.calls.length, 2)
})
