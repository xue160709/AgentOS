// Run via electron scripts/verify-collaboration-window.cjs --group.
// The existing isolated profile and fixtures exercise the production window, preload and broker.
const assert = require('node:assert/strict')
const { join } = require('node:path')
module.exports = async function verifyGroup({
  win,
  nativeTheme,
  js,
  wait,
  click,
  by,
  q,
  snap,
  fill,
  pause,
  read,
  errors,
  write,
  out,
  foreign,
}) {
  const threads = () => js('window.projectChat.getSnapshot("p0").then(s=>s.value.threads)')
  const main = async () => (await threads()).find((t) => t.id === 't0')
  const submit = async (text) => {
    await fill('#chat-input', text)
    await click('#btn-send')
  }
  const enter = async (text) => {
    await fill('#chat-input', text)
    await js(
      'document.getElementById("chat-input").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))',
    )
  }
  const speakers = () => js('document.querySelectorAll(".group-speaker").length')
  const done = async (n) => wait(async () => (await speakers()) === n && !(await read()).group, 'speakers ' + n)
  const open = async (name) => {
    await click('.composer-add')
    await click(by(name))
  }
  await wait(
    '!!' +
      q('#composer-model-trigger') +
      '?.innerText.includes("luna") || !!' +
      q('#composer-model-trigger') +
      '?.innerText.includes("Luna")',
    'bound host',
  )
  const restored = await js('window.desktop.getChatWorkspace()')
  const recovered = restored.threads.filter((t) => ['t1', 't2'].includes(t.id))
  assert.equal(recovered.length, 2)
  assert.ok(recovered.every((t) => !t.creationSource.parentThreadId && t.chatState.items.length === 2))
  assert.equal(
    await js(`(async()=>{
    const s=await window.desktop.getChatWorkspace()
    s.threads.find(t=>t.id==='t0').creationSource={kind:'user',originThreadId:'t1'}
    return window.desktop.saveChatWorkspace(s).then(()=>false,()=>true)
  })()`),
    true,
    'legacy save cannot forge ancestry',
  )
  assert.equal((await main()).link, undefined)
  await fill('#chat-input', '和 Neon、Opus 讨论一下设计，先不要改代码。')
  await wait('!!' + q(by('group-composer')))
  await snap('resolve')
  await wait('!!' + q(by('group-resolve')))
  await fill(by('group-resolve'), 'antigravity:antigravity:claude-opus-5-5-high')
  await wait('!' + q(by('group-resolve')))
  await snap('invite')
  await click('#btn-send')
  await done(4)
  const first = (await main()).chatState.items.filter((i) => i.group)
  const { host, members } = first[0].group
  await foreign([
    {
      kind: 'group',
      host,
      members,
      targets: members,
      id: require('node:crypto').randomUUID(),
      threadId: 't0',
      text: 'never run',
      budget: 50000,
      revisions: 1,
    },
    { kind: 'branch', id: require('node:crypto').randomUUID(), threadId: 't0', title: 'never create', pick: host },
  ])
  assert.equal((await main()).chatState.items.filter((i) => i.group).length, first.length)
  assert.deepEqual(
    first.map((i) => i.group.kind),
    ['request', 'plan', 'answer', 'answer', 'summary'],
  )
  assert.ok(first[0].group.host.backendId === 'codex')
  assert.deepEqual(
    first
      .filter((i) => i.group.kind === 'answer')
      .map((i) => i.group.speaker.anthropicModel)
      .sort(),
    ['claude-opus-5-5-high', 'gemini-4-neon-low'],
  )
  assert.doesNotMatch(JSON.stringify(first), /LOST THE SHARED/)
  assert.equal(first.at(-1).group.outcome, 'done')
  assert.equal((await threads()).length, 1)
  assert.equal((await js('window.desktop.listRecentChats({refresh:true})')).rows.length, 3)
  assert.equal((await js('window.desktop.getTokenOverview("all",true)')).total.total, 160)
  const inspectSharing = async (name, heading) => {
    const last = (await main()).chatState.items.filter((i) => i.group).at(-1).group
    assert.ok(last.shared && last.shared.characters > 0 && last.shared.characters <= 12000)
    await click('.agent-status-trigger')
    await wait('!!' + q(by('agent-status-shared')) + ' && !!' + q('.agent-status-panel__overview'))
    const shown = await js(q(by('agent-status-shared')) + '.innerText')
    assert.ok(shown.includes(last.shared.characters.toLocaleString()), shown)
    const panel = await js(q('#agent-status-panel') + '.innerText')
    assert.ok(panel.includes(heading), panel)
    if (name === 'narrow-shared') {
      assert.equal(last.shared.compacted, true)
      assert.match(panel, /Condensed/)
      assert.ok(await js('!!' + q(by('group-compacted'))))
    }
    await snap(name)
    await click('.agent-status-trigger')
  }
  await snap('discussion')
  await inspectSharing('group-shared', '主会话上下文占用')
  await submit('@Neon 继续')
  await done(5)
  assert.match((await main()).chatState.items.at(-1).content, /增加标记/)
  await submit('只看主持')
  await wait(
    async () => (await main()).chatState.items.at(-1).content?.includes('主持人已接续群聊'),
    'ordinary handoff',
  )
  const checkHostOnly = async (text) => {
    const before = (await main()).chatState.items
    const groups = before.filter((i) => i.group).length
    await submit(text)
    await wait(async () => {
      const items = (await main()).chatState.items
      return (
        items.length >= before.length + 2 &&
        items.at(-1).role === 'assistant' &&
        items.at(-1).status === 'done' &&
        !(await read()).group
      )
    }, 'ordinary host completion')
    const after = (await main()).chatState.items
    assert.equal(after.filter((i) => i.group).length, groups, text)
    assert.equal(after.at(-2).content, text)
    assert.equal(after.at(-1).group, undefined)
  }
  await checkHostOnly('和 Neon、Opus 讨论过的内容，帮我整理一下。')
  await checkHostOnly('和 Neon、Opus 讨论这件事就不用了，你自己回答就行。')
  await checkHostOnly('大家讨论得很充分，接下来只问你一个问题。')
  await checkHostOnly('和 Neon、Opus 交流一下。\n不要问他们。')
  await snap('host-only')
  await submit('你们再聊聊')
  await done(9)
  await submit('@Neon 等待')
  await wait('!!' + q(by('group-stop')))
  await snap('pending')
  await submit('改谈性能')
  await done(13)
  await submit('@Neon 等待')
  await wait('!!' + q(by('group-stop')))
  await checkHostOnly('大家讨论得很充分，接下来只问你一个问题。')
  await submit('@Neon 等待停止')
  await click(by('group-stop'))
  await wait(async () => (await main()).chatState.items.at(-1).group.outcome === 'stopped')
  await click(by('group-manage'))
  await click(by('guest-branch'))
  await fill(by('group-branch-title'), '登录流程复核')
  await snap('branch-create')
  await click(by('group-confirm'))
  await wait('!!' + q(by('group-parent')))
  await wait('!!' + q(by('child-thread')))
  const child = (await threads()).find((t) => t.title === '登录流程复核')
  assert.equal(child.link.parentThreadId, 't0')
  assert.equal(child.chatState.modelPick.anthropicModel, 'gemini-4-neon-low')
  await submit('续聊分支')
  await wait(
    async () =>
      (await threads()).find((t) => t.id === child.id).chatState.items.at(-1).content === '分支已继承公开发言',
    'continue child',
  )
  await snap('child')
  const beforeMail = (await js('window.desktop.getTokenOverview("all",true)')).total.total
  await click(by('group-message-parent'))
  await wait(q(by('target-thread')) + '?.value==="t0"', 'parent prefilled')
  await fill(by('discussion-goal'), '子对话已完成复核，请查收。')
  await snap('parent-mail')
  await click(by('discussion-start'))
  await wait(
    async () => (await read('t0')).discussions[0]?.lines[0]?.text === '子对话已完成复核，请查收。',
    'parent received',
  )
  await click('.discussion-people button', 1)
  await wait('!!' + q(by('mail-reply')))
  await fill(by('mail-reply'), '已收到，保持一次重试。')
  await click('.discussion-card > button')
  await wait(
    async () => (await read(child.id)).discussions[0].lines.at(-1)?.text === '已收到，保持一次重试。',
    'child received',
  )
  assert.equal((await js('window.desktop.getTokenOverview("all",true)')).total.total, beforeMail)
  await click('.app-file-panel-actions button:last-child')
  await js('localStorage.setItem("CodeX-UI-Template-locale-v1","en")')
  win.webContents.reload()
  await wait(() => !win.webContents.isLoading())
  win.setContentSize(900, 750)
  nativeTheme.themeSource = 'dark'
  // 当前打开项是窗口临时状态。刷新后从持久化的侧栏层级再次打开。
  await wait('!!' + q(by('child-thread')))
  await click(by('child-thread'))
  await wait('!!' + q(by('group-parent')))
  assert.equal((await threads()).find((t) => t.id === child.id).link.parentThreadId, 't0')
  assert.ok(await js('document.querySelector(".chat-transcript").innerText.includes("分支已继承公开发言")'))
  await snap('narrow-child')
  await click('.agent-status-trigger')
  await wait('!!' + q('.agent-status-panel__overview'))
  assert.ok(await js('!' + q(by('agent-status-shared'))), 'Copied records are not a live group')
  await click('.agent-status-trigger')
  await click(by('group-parent'))
  await wait('!!' + q(by('group-manage')))
  await wait(q(by('group-manage')) + '.innerText==="Manage discussion"')
  await submit('discuss again')
  await done(17)
  await snap('narrow-group')
  await inspectSharing('narrow-shared','MAIN SESSION CONTEXT')
  assert.ok(
    await js(
      '[...document.querySelectorAll(".group-composer,.group-line,.chat-composer")].every(e=>e.scrollWidth<=e.clientWidth+1)',
    ),
  )
  await click('#composer-model-trigger')
  await fill('.composer-backend select', 'antigravity')
  await wait(
    '[...document.querySelectorAll(".composer-model-option")].some(el=>/opus/i.test(el.innerText))',
    'agy choices',
  )
  await js('[...document.querySelectorAll(".composer-model-option")].find(el=>/opus/i.test(el.innerText)).click()')
  await wait(
    async () => (await main()).chatState.modelPick.anthropicModel === 'claude-opus-5-5-high',
    'host changed',
  )
  await wait('!!' + q('.group-guest', 1) + '?.innerText.includes("Luna")', 'old moderator joined')
  await submit('discuss again')
  await done(21)
  assert.deepEqual(
    (await main()).chatState.items.slice(-5).map((i) => i.group.host.anthropicModel),
    Array(5).fill('claude-opus-5-5-high'),
  )
  assert.ok((await main()).chatState.items.slice(-5).some((i) => i.group.speaker?.backendId === 'codex'))
  await snap('new-moderator')
  await click(by('group-manage'))
  await click(by('group-remove'), 1)
  await wait('document.querySelectorAll(".group-guest").length===1', 'removed one guest')
  await click(by('group-manage'))
  await click(by('group-leave'))
  await click(by('group-leave-cancel'))
  await wait('!!' + q(by('group-manage')), 'cancel keeps the active roster')
  await click(by('group-leave'))
  await click(by('group-leave-confirm'))
  await wait('!' + q(by('group-manage')))
  await wait('!!' + q(by('group-end-note')) + ' && !!' + q(by('group-recipient')), 'end and recipient visible')
  await fill('#chat-input', 'PRIVATE DRAFT')
  await click(by('group-reinvite'))
  await wait('!!' + q(by('group-reinvite-text')), 'review before starting')
  assert.equal(await js(q(by('group-reinvite-text')) + '.value'), '')
  assert.equal(await js('document.querySelectorAll(' + JSON.stringify(by('group-review-member')) + ').length'), 1)
  await click(by('group-reinvite-cancel'))
  assert.equal(await js(q('#chat-input') + '.value'), 'PRIVATE DRAFT')
  await fill('#chat-input', '')
  await open('branch-thread')
  await fill(by('group-branch-title'), 'New task')
  await click(by('group-confirm'))
  await wait('!!' + q(by('group-parent')))
  await click(by('group-detach'))
  await wait('!' + q(by('group-parent')))
  assert.ok(!(await threads()).find((t) => t.title === 'New task').link)
  await open('invite-models')
  await fill(by('side-model'), 'antigravity:antigravity:gemini-4-neon-low')
  await click(by('group-confirm'))
  await submit('One question')
  await wait(
    async () =>
      (await threads()).find((t) => t.title === 'New task').chatState.items.at(-1).group?.outcome === 'done',
    'manual invite completed',
  )
  assert.ok((await threads()).find((t) => t.title === 'New task').chatState.items.at(-1).group.kind === 'answer')
  const solo = (await threads()).find((t) => t.title === 'New task')
  const count = solo.chatState.items.length
  await enter('@Neon')
  await wait(async () => {
    const items = (await threads()).find((t) => t.id === solo.id).chatState.items
    return items.length === count + 2 && items.at(-1).group?.outcome === 'done'
  }, 'exact name enter')
  await enter('/new')
  await wait('!!' + q(by('group-parent')), 'slash child')
  const slash = (await threads()).find((t) => t.link?.parentThreadId === solo.id)
  assert.ok(slash)
  await click(by('group-parent'))
  await wait(q('#chat-input') + '?.value===""', 'no stale command')
  await click('#btn-sidebar-new-thread')
  await wait('!' + q(by('group-parent')) + '&&!' + q(by('group-manage')), 'project home')
  const roots = await threads()
  await click('#composer-model-trigger')
  await fill('.composer-backend select', 'codex')
  await wait(
    '[...document.querySelectorAll(".composer-model-option")].some(el=>/luna/i.test(el.innerText))',
    'home CLI',
  )
  await js('[...document.querySelectorAll(".composer-model-option")].find(el=>/luna/i.test(el.innerText)).click()')
  await wait('!' + q('.composer-model-popover'))
  await submit('Discuss with Neon and Opus. Our first question is about 401.')
  await wait(
    async () =>
      (await threads()).some(
        (t) => !roots.some((r) => r.id === t.id) && t.chatState.items.at(-1)?.group?.outcome === 'done',
      ),
    'root invite',
  )
  const home = (await threads()).find((t) => !roots.some((r) => r.id === t.id))
  assert.equal(home.link, undefined)
  assert.equal(home.chatState.items.length, 5)
  await snap('root-group')
  assert.equal(errors.length, 0)
  const report = {
    fixture: 'Local CLI doubles',
    invite: true,
    shared: true,
    host: true,
    interrupt: true,
    stop: true,
    reload: true,
    child: true,
    parentMail: true,
    reply: true,
    foreignDenied: true,
    mirrorDenied: true,
    cycleRecovered: true,
    negativesStayWithHost: true,
    hostChange: true,
    removeGuest: true,
    exactMention: true,
    slashChild: true,
    homeGroup: true,
    detach: true,
    manualInvite: true,
    errors,
  }
  write(join(out, 'report.json'), report)
  console.log(JSON.stringify(report))
}
