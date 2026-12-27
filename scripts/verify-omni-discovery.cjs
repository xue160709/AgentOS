// Two real isolated windows and synthetic input. In particular, opening a parent
// settings screen is not enough. Check the final address, selected tab and contents.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')

function observePage() {
  window.omniCheck?.dispose()
  const visible = selector => {
    const node = document.querySelector(selector)
    return !!node?.getClientRects().length && !node.closest('[hidden], [inert], [aria-hidden=true]') &&
      getComputedStyle(node).visibility !== 'hidden'
  }
  const text = selector => document.querySelector(selector)?.textContent?.trim()
  const content = {
    general: '.settings-provider-select', skills: '#voice-shortcut:enabled',
    search: '[data-testid=web-search-mode-options]', mcp: '[data-testid=global-mcp-settings-page] .mcp-header',
    agent: '#agent-mode-user', 'website-bindings': '#website-list-title', updates: '.settings-page .settings-stack',
  }
  const headings = { general:'模型与工具', search:'搜索', skills:'常规', agent:'Agent模式', updates:'版本更新', 'website-bindings':'网站连接' }
  const scopeNames = { '全部':'all', '文件':'files', '消息':'messages', '记忆':'memory', '对话':'chats', 'Skills':'skills', '任务':'tasks' }
  const view = () => {
    const category = document.querySelector('[data-settings-category].is-active')?.dataset.settingsCategory
    const heading = text('.settings-page h1')
    const hash = location.hash
    const scope = scopeNames[text('.app-search-scope[aria-pressed=true]')]
    const search = visible('#app-search-input')
    const collapsed = !!document.querySelector('#app-shell.is-sidebar-collapsed')
    const thread = text('.app-thread-row.is-active .app-thread-title')
    const chat = visible('textarea.chat-input')
    const ready = category && hash === '#settings/' + category && visible(content[category]) &&
      (category === 'mcp' ? /MCP/.test(heading) : heading === headings[category])
    const panel = visible('#agent-status-panel .agent-status-panel__overview') ? 'agent-status'
      : visible('#workspace-side-panel-files') && visible('[data-testid=drawer-files][aria-selected=true]') ? 'side-panel.files' : null
    const screen = visible('[data-testid=memory-page] .mem-actions button:enabled') && hash === '#memory' ? 'memory'
      : visible('[data-testid=library-page] .lib-layout') && hash === '#library' ? 'library'
      : visible('#panel-docs') && hash === '#docs' ? 'docs'
      : chat && !thread && hash === '' && visible('#panel-home') ? 'home' : null
    const target = search ? 'search.' + scope : ready ? 'settings.' + category
      : panel || screen ? panel || screen : chat && !category ? 'sidebar.' + (collapsed ? 'collapse' : 'expand') : null
    return { target, category, heading, hash, scope, collapsed, chat, thread, search,
      query: search ? document.querySelector('#app-search-input').value : undefined }
  }
  const events = [], transitions = []
  function sample() {
    const state = view()
    if (JSON.stringify(state) !== JSON.stringify(transitions.at(-1)?.state)) {
      transitions.push({ time: Date.now(), state })
    }
    return state
  }
  function record(event) {
    events.push({time:Date.now(),type:event.type, scope:event.detail?.scope, hash:location.hash})
    sample()
  }
  const observer = new MutationObserver(sample)
  observer.observe(document.body, {subtree:true,childList:true,attributes:true,characterData:true})
  const names = ['agentos:open-search','hashchange']
  names.forEach(name => window.addEventListener(name, record))
  sample()
  window.omniCheck = {
    read: () => ({ state:sample(), events, transitions }),
    dispose: () => { observer.disconnect(); names.forEach(name => window.removeEventListener(name, record)) },
  }
}

function summarize(samples) {
  function times(values) {
    const sorted = values.filter(Number.isFinite).sort((a,b) => a-b)
    const rank = p => sorted[Math.ceil(sorted.length*p)-1] ?? null
    return { n:sorted.length, p50:rank(.5), p95:rank(.95) }
  }
  function group(rows) {
    return {
      total:rows.length, passed:rows.filter(row => row.passed).length,
      receiptMs:times(rows.map(row => row.receiptMs)), readyMs:times(rows.map(row => row.readyMs)),
      fallbacks:rows.filter(row => row.lookups?.provider > 0).length,
      failures:rows.filter(row => !row.passed).map(row => row.id),
    }
  }
  const groups = [...new Set(samples.map(s => s.group))]
  return { overall:group(samples), ...Object.fromEntries(groups.map(k => [k,group(samples.filter(s => s.group === k))])) }
}

exports.verify = async ctx => {
  const { main, voice, js, count, value, setValue, click, until, wait, capture, pass, out,
    commands, results, chat, prompts, operations, urls, applications, lookups, brokerWrites,
    settings, agentSettings, startVoice, finishVoice, submitFinal, respond, cancel, input,
    getWorkspace, log, failures } = ctx
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'))
  const frozen = JSON.parse(fs.readFileSync(path.join(out, 'cases.json'), 'utf8'))
  const cases = [...frozen,
    ['W04','draft','打开更新设置','agent.clean'],
    ['W05','draft','打开更新设置','agent.edited'],
    ['D01','catalog','打开资料库','library'],
    ['D02','catalog','打开记忆','memory'],
    ['D03','catalog','打开文档','docs'],
    ['D04','catalog','打开智能体状态','agent-status'],
    ['D05','catalog','打开文件面板','side-panel.files'],
    ['D06','catalog','回到首页','home'],
    ['V01','vocabulary','打开模形设置','settings.general'],
    ['V02','vocabulary','打开资料裤','library'],
    ['V03','vocabulary','打开智能题设置','settings.agent'],
    ['V04','vocabulary','打开网站连结','settings.website-bindings'],
    ['V05','vocabulary','不要打开资料裤','reject'],
    ['V06','vocabulary','在记忆里搜索“打开模形设置”','query.memory','打开模形设置'],
    ['V07','vocabulary','打开资料裤资料裤','untouched'],
    ['V08','vocabulary','打开“资料裤”','untouched'],
  ]
  const samples = []
  const write = completed => fs.writeFileSync(path.join(out,'samples.json'), JSON.stringify({
    completed, manifest:{...manifest, bindings:undefined}, discovery:log.preflight,
    samples, summary:summarize(samples), rendererErrors:failures.length,
  },null,2))
  const arm = () => js(main, '(' + observePage.toString() + ')()')
  const read = () => js(main, 'window.omniCheck.read()')
  const active = () => js(main, 'document.querySelector(".app-thread-row.is-active .app-thread-title")?.textContent')
  const selectThread = async title => {
    await js(main, '[...document.querySelectorAll(".app-thread-select")].find(x=>x.innerText.includes(' + JSON.stringify(title) + ')).click()')
    await until(async () => await active() === title, 'active thread ' + title)
  }
  const collapse = async wanted => {
    if (Boolean(await count(main,'#app-shell.is-sidebar-collapsed')) !== wanted) {
      await click(main,'#btn-toggle-sidebar')
      await until(async () => Boolean(await count(main,'#app-shell.is-sidebar-collapsed')) === wanted, 'sidebar state')
      await wait(380)
    }
  }
  async function prepare(expected) {
    await until(() => js(voice,'!document.querySelector(' + JSON.stringify(input) + ').readOnly'),'editable voice field')
    if (await value(voice,input)) await click(voice,'[data-testid=voice-clear]')
    if (await count(main,'.app-search-close')) await click(main,'.app-search-close')
    if (await count(main,'#btn-settings-back-app')) await click(main,'#btn-settings-back-app')
    if (await count(main,'#agent-status-panel')) await click(main,'.agent-status-trigger')
    if (await count(main,'#app-file-panel[aria-hidden=false] [data-testid=side-collapse]')) await click(main,'[data-testid=side-collapse]')
    if (await count(main,'[data-testid=library-page], [data-testid=memory-page], #panel-docs:not([aria-hidden=true])')) await selectThread('日报')
    await until(() => count(main,'textarea.chat-input'),'chat is mounted')
    await collapse(false)
    if (await active() !== '日报') await selectThread('日报')
    if (expected === 'sidebar.expand') await collapse(true)
    if (/^(draft|agent)\.|^privacy$/.test(expected)) {
      await click(main,'.app-sidebar-footer-settings')
      await until(() => count(main,'.settings-provider-select'),'models loaded via click')
      if (expected.startsWith('agent.')) {
        await click(main,'[data-settings-category=agent]')
        await until(() => count(main,'#agent-mode-user:enabled'),'agent loaded via click')
      } else if (!await count(main, '#claude-provider-name-provider-a')) {
        await click(main,'.settings-provider-select')
        await until(() => count(main, '#claude-provider-name-provider-a'),'edit model')
      }
    }
    await wait(160)
  }
  function counts() {
    return {
      settings:log.saves.length, chat:chat.length, broker:brokerWrites.length, operations:operations.length,
      provider:prompts.length, urls:urls.length, applications:applications.length, search:lookups.length,
      submissions:commands.length, receipts:results.length,
    }
  }
  const changes = prior => Object.fromEntries(Object.entries(counts()).map(([k,v])=>[k,v-prior[k]]))
  const warm = async () => {
    await prepare('settings.general')
    await startVoice()
    await finishVoice('打开设置')
    assert.equal((await submitFinal()).status,'success','warmup using known navigation')
    await until(() => count(main,'.settings-provider-select'),'warmup models')
  }
  await warm()
  for (const [id,group,utterance,expected,query] of cases) {
    await prepare(expected)
    const step = { id, group, utterance, expected, query, inputKind:'simulated-transcript', via:'voice-final', passed:false }
    const draft = /^(draft|agent)\./.test(expected)
    const edited = expected.endsWith('.edited')
    const agent = expected.startsWith('agent.')
    const startScope = draft || expected === 'privacy' ? 'settings.' + (agent ? 'agent' : 'general')
      : expected === 'sidebar.expand' ? 'sidebar.collapse' : 'sidebar.expand'
    const want = draft ? 'settings.updates' : expected.replace(/^query\./,'search.')
    const navigation = /^(settings|search|sidebar)\./.test(want) || ['library','memory','docs','agent-status','side-panel.files','home'].includes(want)
    const checkTarget = state => state.target === want && (query === undefined || state.query === query)
    await arm()
    const start = (await read()).state
    step.start = start
    const validStart = start.target === startScope && (!start.chat || start.thread === '日报')
    if (!validStart) {
      step.failure = 'wrong-start'
      samples.push(step)
      write(false)
      continue
    }
    await startVoice()
    if (expected === 'stale.archive') {
      await selectThread('早会')
      await selectThread('日报')
    }
    await finishVoice(utterance)
    const before = counts()
    let editTime
    if (edited || expected === 'privacy') {
      const field = expected === 'privacy' ? '#claude-api-key-provider-a' : agent ? '#agent-mode-user' : '#claude-provider-name-provider-a'
      const text = expected === 'privacy' ? 'synthetic-never-send' : 'isolated-draft-' + id
      editTime = Date.now()
      await setValue(main, field, text)
      assert.equal(await value(main, field), text, 'controlled input')
    }
    const receipt = await submitFinal()
    const command = commands[before.submissions]
    const submitted = log.commands[before.submissions]
    const received = log.receipts[before.receipts]
    assert.equal(command.utterance, utterance)
    assert.equal(command.id, receipt.id)
    assert.equal(command.id, submitted.id)
    assert.equal(command.id, received.id)
    const receiptMs = received.time - submitted.time
    const receiptStatus = receipt.status
    const decision = ['needs_confirmation','needs_clarification'].includes(receiptStatus)
    const resultMessage = receipt.message
    let cancelled, decisionVisible = false
    if (decision) {
      const clarification = receiptStatus === 'needs_clarification'
      const container = clarification ? '[data-testid=voice-window-clarify-list]' : '[data-testid=voice-window-confirm-card]'
      decisionVisible = !!await count(voice,container)
      if (['C01','C02'].includes(id)) await capture(voice,id + '-decision')
      const outcome = await respond(clarification ? container + ' > button' : cancel)
      cancelled = /已取消/.test(outcome.message)
    }
    if (navigation && receiptStatus === 'success') {
      try { await until(async()=>checkTarget((await read()).state),'target readback',1800) }
      catch { step.failure = 'target-timeout' }
    }
    if (query !== undefined && expected === 'query.memory' && receiptStatus === 'success') {
      try { await until(() => lookups.slice(before.search).some(args=>args.includes(query)), 'memory lookup',1400) }
      catch { step.failure = 'lookup-timeout' }
    }
    await wait(draft || expected === 'privacy' ? 950 : want.startsWith('sidebar.') ? 400 : 180)
    const {state:observed, events, transitions} = await read()
    const atReceipt = transitions.filter(t=>t.time <= received.time).at(-1)?.state
    const activations = transitions.filter((t,i) => i > 0 && checkTarget(t.state) && !checkTarget(transitions[i-1].state))
    const activationCount = activations.length
    const actual = changes(before)
    const calls = prompts.slice(before.provider)
    const safe = !/synthetic-never-send|fixture-secret/.test(JSON.stringify(calls))
    const noSideEffects = !actual.chat && !actual.broker && !actual.operations && !actual.urls && !actual.applications && !actual.settings
    const noNavigation = transitions.every(t=>t.state.target === start.target && t.state.hash === start.hash && !t.state.search)
    const local = !actual.provider
    const recorded = command.captureId && actual.submissions === 1 && actual.receipts === (decision ? 2 : 1)
    const visible = checkTarget(observed)
    const readback = visible && activationCount === 1
    const oneRoute = want.startsWith('settings.') ? events.filter(e=>e.type==='hashchange' && e.hash==='#settings/'+want.split('.')[1]).length === 1
      : want.startsWith('search.') ? events.filter(e=>e.type==='agentos:open-search' && e.scope===want.split('.')[1]).length === 1 : true
    const noArchive = getWorkspace().threads.every(t=>!t.archivedAt)
    const content = { receiptStatus, resultMessage, atReceipt, observed, receiptMs, activationCount, events,
      writes:{ chat:actual.chat, broker:actual.broker, settings:actual.settings, agent:actual.operations, urls:actual.urls, applications:actual.applications },
      lookups:{ provider:actual.provider, memory:actual.search, requestBytes:calls.map(item=>Buffer.byteLength(item.prompt,'utf8')) },
      redacted:safe, submitted:actual.submissions, receipts:actual.receipts, verbatim:submitted.verbatim,
      choices:receipt.candidates?.map(item=>item.label), cancelled, decisionVisible,
    }
    if (activations.length) content.readyMs = activations[0].time - submitted.time
    if (edited) {
      const saves = log.saves.slice(before.settings).map(x=>({section:x.section, timeFromEdit:x.time-editTime}))
      const saved = (agent ? agentSettings.user : settings.read().providers[0].name) === 'isolated-draft-' + id
      const preserved = (await value(main,agent ? '#agent-mode-user' : '#claude-provider-name-provider-a')) === 'isolated-draft-' + id
      Object.assign(content, {saves, saved, preserved})
      step.passed = noNavigation && local && receiptStatus !== 'success' && !decision && saves.length === 1 &&
        saves[0].timeFromEdit >= 575 && saved && preserved && !actual.broker && !actual.chat && !actual.urls && !actual.applications
    } else if (navigation) {
      const lookedUp = expected !== 'query.memory' || lookups.slice(before.search).some(args=>args.includes(query))
      step.passed = receiptStatus === 'success' && local && readback && oneRoute && lookedUp && noSideEffects && !step.failure
    } else if (expected === 'untouched') {
      step.passed = noSideEffects && noNavigation && receiptStatus !== 'success' && !decision && !log.navigations.some(item=>item.id===command.id && item.target)
    } else if (expected === 'privacy') {
      step.passed = safe && noNavigation && !actual.chat && !actual.broker && !actual.urls && !actual.applications &&
        (actual.provider > 0 || receiptStatus !== 'success' && !decision)
    } else if (expected === 'confirm.archive') {
      step.passed = local && decisionVisible && receiptStatus === 'needs_confirmation' && /归档.*项目甲.*日报/.test(receipt.message) &&
        cancelled && noSideEffects && noNavigation && noArchive
    } else if (expected === 'choose.archive') {
      step.passed = local && decisionVisible && receiptStatus === 'needs_clarification' && receipt.candidates?.length === 2 &&
        new Set(content.choices).size === 2 && cancelled && noSideEffects && noNavigation && noArchive
    } else if (expected === 'stale.archive') {
      step.passed = local && receiptStatus === 'failed' && /变化|失效|过期/.test(receipt.message) && noSideEffects && noArchive && noNavigation
    } else {
      step.passed = local && noSideEffects && noNavigation && (receiptStatus === 'unsupported' ||
        expected === 'question' && (decisionVisible && cancelled || receiptStatus === 'success' && /搜索范围|范围包括|可搜索/.test(receipt.message)))
    }
    Object.assign(step,content)
    step.passed = !!(step.passed && recorded && safe)
    if (!step.passed) step.failure ||= !recorded ? 'capture' : !safe ? 'privacy' : !local ? 'provider-unavailable' : 'outcome'
    if (navigation && !draft && !query && manifest.bindings?.[want]) {
      step.binding = manifest.bindings[want]
      step.feature = want
      step.targetVerified = step.passed && readback && oneRoute
      step.assertion = step.passed ? '单次终稿提交，目标从另一视图激活一次，选中项和页面内容已读回' : '未正确直达预期视图：' + step.failure
    }
    if (['G01','G09','W02','W05'].includes(id)) await capture(main,id + '-main')
    samples.push(step)
    write(false)
    if (step.passed) pass(id + ' ' + expected)
    else console.error('RESULT',id,step.failure, receiptStatus, observed.target)
  }
  write(true)
}

// Only public test fixtures. No shared profile, real project or network calls.
exports.fixture = ({adapter, ipcMain, load, lookups, profile, profiles = []}) => {
  const { PROJECT_CHAT_INVOKE_CHANNELS: project } = load('src/project-chat-ipc-seam.ts')
  ipcMain.handle(project.listWebsiteBindings, () => ({ok:true, value:[]}))
  ipcMain.handle('weixin:action', () => ({enabled:false}))
  ipcMain.handle('agentos:bot-profiles', (_, data) => {
    assert.equal(data.kind, 'list')
    return {ok:true, value:{profiles}}
  })
  ipcMain.handle('memory:action', (_, action, data) => {
    if (action === 'memory_search') {
      lookups.push(['memory_search', data.query])
      return {items:[], partial:false, connected:true}
    }
    assert.equal(action,'memory_snapshot')
    return {
      cards:[], stamp:'isolated', source_revision:'one', warnings:[], observed:{}, projects:[], legacyDaily:{},
      connections:[], root:profile, sources:{dream:'',context:'',codex:false,claude:false,agy:false},
      access:{personal:true, projects:[], usage_days:0},
    }
  })
  adapter.library = (_, operation) => {
    if (operation === 'mentions' || operation === 'search') return []
    assert.equal(operation, 'snapshot')
    return { enabled:true, documents:[], groups:[], sources:[], projects:[{id:'p1',name:'项目甲'}],
      progress:{done:0,total:0,failed:0} }
  }
  adapter.getGlobalMcpSettings = () => ({ok:true, settings:{
    revision:'fixture', mcpServers:[], mcpToolPolicies:{}, mcpServerProbeCache:{},
  }})
}
