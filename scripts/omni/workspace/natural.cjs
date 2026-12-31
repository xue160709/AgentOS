// Isolated protocol observer. Only select which cases are run by the existing test harness.
// No production renderer, registration, resolver or IPC command code is patched.
const path = require('node:path'),
  fs = require('node:fs'),
  assert = require('node:assert/strict')
const cases = require('./natural.json')
exports.fixture = ({ ipcMain, load }) => {
  const { PROJECT_CHAT_INVOKE_CHANNELS: channel } = load('src/project-chat-ipc-seam.ts')
  ipcMain.handle(channel.searchProjectFiles, () => ({ ok: true, value: [] }))
}
const input = '[data-testid=voice-window-final-input]'
function getPage() {
  const q = (s) => document.querySelector(s)
  const shown = (s) => {
    const n = q(s)
    return (
      !!n &&
      !n.closest('[hidden],[inert],[aria-hidden=true]') &&
      n.checkVisibility({ checkVisibilityCSS: true }) &&
      n.getClientRects().length > 0
    )
  }
  const visibleText = (s) => (shown(s) ? q(s).innerText.trim().slice(0, 80) : null)
  const category = q('[data-settings-category].is-active')?.dataset.settingsCategory
  const thread = visibleText('.app-thread-row.is-active .app-thread-title')
  const project = q('.app-project-row .app-project-select[aria-current=true]')?.closest('[data-project-id]')?.dataset
    .projectId
  const panel =
    shown('#workspace-side-panel-files') &&
    shown('[data-testid=drawer-files][aria-selected=true]') &&
    q('#app-file-panel')?.getAttribute('aria-hidden') === 'false'
  const search = shown('#app-search-input')
  const title = visibleText('.settings-page h1')
  const task = shown('.project-home-modal--task')
  const home = shown('#panel-home')
  const view = category
    ? 'settings.' + category
    : shown('[data-testid=library-page] .lib-layout')
      ? 'library'
      : shown('[data-testid=memory-page] .mem-actions > button:enabled')
        ? 'memory'
        : shown('#panel-docs')
          ? 'docs'
          : home
            ? thread
              ? 'chat'
              : 'home'
            : 'other'
  const state = {
    view,
    hash: location.hash,
    project,
    thread,
    title,
    home,
    card: visibleText('[data-home-card-slug=weekly]'),
    panel,
    task,
    search,
    collapsed: !!q('#app-shell.is-sidebar-collapsed'),
    composer: shown('textarea.chat-input'),
    focusCard: document.activeElement?.getAttribute('data-home-card-slug'),
    dialog: visibleText('dialog[open], [role="dialog"][aria-modal="true"]'),
    status: shown('#agent-status-panel'),
    statusError: !![...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '重试保存'),
    items: [...document.querySelectorAll('[data-transcript-item-id]')]
      .filter((n) => n.getClientRects().length)
      .map((n) => n.innerText.trim().slice(0, 48))
      .slice(-4),
  }
  if (search)
    Object.assign(state, { scope: visibleText('.app-search-scope[aria-pressed=true]'), query: q('#app-search-input').value })
  return state
}
exports.verify = async (ctx, mode, group) => {
  const selected = group === 'labels' ? cases.filter((row) => row.labelPhrase) : cases
  const {
    main,
    voice,
    js,
    click,
    body,
    count,
    value,
    until,
    wait,
    capture,
    pass,
    out,
    commands,
    results,
    chat,
    prompts,
    operations,
    urls,
    applications,
    startVoice,
    finishVoice,
    submitFinal,
    respond,
    cancel,
    log,
    getRefreshCount,
    getWorkspace,
  } = ctx
  const resultsPath = path.join(out, 'receipts.jsonl')
  if (fs.existsSync(resultsPath)) throw new Error('Please choose a new run directory')
  const state = () => js(main, '(' + getPage.toString() + ')()')
  const p1 = '.app-project-row[data-project-id=p1] .app-project-select'
  const threadA = '.app-thread-row[data-mm-group-id="agentos.thread.thread-a"] .app-thread-select'
  const signals = [
    'project-home:voice-card',
    'agentos:open-side-panel',
    'agentos:open-search',
    'agentos:open-agent-status',
    'hashchange',
  ]
  await js(
    main,
    '(()=>{window.__study=[];for (const ev of ' +
      JSON.stringify(signals) +
      ')window.addEventListener(ev,e=>window.__study.push({type:e.type,action:e.detail?.action,scope:e.detail?.scope,slug:e.detail?.slug,hash:location.hash}))})()',
  )
  const frame = async () => ({
    commands: commands.length,
    receipts: results.length,
    prompts: prompts.length,
    chat: chat.length,
    saves: operations.length,
    urls: urls.length,
    apps: applications.length,
    refreshes: getRefreshCount(),
  })
  const cleanVoice = async () => {
    await until(
      () => js(voice, '!document.querySelector("[data-testid=voice-window-final-input]").readOnly'),
      'unlocked voice field',
    )
    if (await value(voice, input)) {
      await click(voice, '[data-testid=voice-clear]')
      await until(async () => (await value(voice, input)) === '', 'clear previous speech')
    }
  }
  const ready = (st, start) =>
    st.view === (start === 'files' ? 'chat' : start) &&
    !st.collapsed &&
    !st.task &&
    !st.search &&
    !st.status &&
    (start === 'files' ? st.panel : !st.panel) &&
    (start !== 'home' || (st.project === 'p1' && !!st.card && st.composer)) &&
    (!['chat', 'files'].includes(start) || (st.thread === '日报' && st.composer))
  async function prepare(start) {
    await cleanVoice()
    let st = await state()
    if (ready(st, start)) return st
    if (st.search) await click(main, '.app-search-close')
    if (st.task) {
      await js(
        main,
        '(()=>{const b=[...document.querySelectorAll(".project-home-modal--task button")].find(b=>b.textContent.trim()==="取消"||b.getAttribute("aria-label")==="关闭");if(b)b.click()})()',
      )
      await until(async () => !(await state()).task, 'close task form')
    }
    if (st.status) await click(main, '.agent-status-trigger')
    if (st.collapsed) {
      await click(main, '#btn-toggle-sidebar')
      await wait(340)
    }
    if (st.view.startsWith('settings.') && !start.startsWith('settings.')) await click(main, '#btn-settings-back-app')
    st = await state()
    if (st.panel && start !== 'files') await click(main, '[data-testid=side-collapse]')
    if (start === 'home') {
      st = await state()
      if (st.view !== 'home' || st.project !== 'p1') await click(main, p1)
    } else if (start === 'chat' || start === 'files') {
      st = await state()
      if (st.view !== 'chat' || st.thread !== '日报') await click(main, threadA)
      if (start === 'files' && !(await state()).panel) await click(main, '#btn-toggle-file-panel')
    } else if (['memory', 'library'].includes(start)) {
      await click(main, '[data-testid=' + start + '-nav]')
    } else if (start.startsWith('settings.')) {
      if (!(await count(main, '#btn-settings-back-app'))) await click(main, '#btn-footer-settings')
      await click(main, '[data-settings-category="' + start.slice(9) + '"]')
    } else throw new Error('Unexpected start ' + start)
    await until(async () => ready(await state(), start), 'correct initial screen: ' + start, 7000)
    await wait(500)
    return state()
  }
  let n = 0
  for (const scenario of selected) {
    const row = {
      ...scenario,
      id: scenario.issue,
      mode,
      quote: group === 'labels' ? scenario.labelPhrase : group === 'short' ? scenario.short : scenario.quote,
    }
    console.log('START', row.id, row.start, row.mode, row.quote)
    try {
      const before = await prepare(row.start)
      assert(ready(before, row.start), 'start: ' + JSON.stringify(before))
      const counts = await frame()
      await js(main, 'window.__study.length=0')
      const clock = Date.now()
      await startVoice(row.mode)
      await finishVoice(row.quote)
      const destination = await js(voice, 'document.querySelector("[data-testid=voice-destination]")?.innerText||""')
      const receipt = await submitFinal()
      const request = commands[counts.commands]
      assert(request.captureId && request.utterance === row.quote && request.mode === row.mode && request.id === receipt.id)
      assert.equal(log.commands.find((c) => c.id === request.id)?.verbatim, true)
      assert.equal(commands.length, counts.commands + 1)
      assert.equal(results.length, counts.receipts + 1)
      assert.equal(receipt.status, row.confirm ? 'needs_confirmation' : 'success', JSON.stringify(receipt))
      await until(
        async () => {
          const now = await state()
          return Object.entries(row.expected).every(([key, expected]) => now[key] === expected)
        },
        'destination ' + row.id,
        5000,
      )
      await wait(320)
      const after = await state()
      if (row.labelPhrase) assert.ok(receipt.message.includes(after.title), 'Settings receipt must name the visible page')
      const delta = Object.fromEntries(Object.entries(await frame()).map(([k, v]) => [k, v - counts[k]]))
      const events = await js(main, 'window.__study.slice()')
      const outcome = {
        id: row.id,
        quote: request.utterance,
        mode: request.mode,
        origin: row.start,
        verbatim: true,
        receipt: { status: receipt.status, message: receipt.message, candidates: receipt.candidates?.map((x) => x.label) },
        destination,
        delta,
        events,
        before,
        after,
        offeredActions: prompts.slice(counts.prompts).map((p) => JSON.parse(p.prompt).context.actions.map((a) => a.id)),
        elapsedMs: Date.now() - clock,
        appRequests: applications.slice(counts.apps),
        navigations: log.navigations.filter((x) => x.id === request.id).map((x) => x.target),
      }
      for (const [key, expected] of Object.entries(row.expected)) assert.equal(after[key], expected, row.id + ' ' + key)
      assert.equal(after.statusError, false)
      assert.equal(delta.prompts + delta.chat + delta.urls + delta.apps + delta.saves, 0)
      if (row.id === 'P23' || row.id === 'P24') {
        const refresh = events.filter((e) => e.type === 'project-home:voice-card' && e.action === 'refresh')
        assert.equal(refresh.length, 1)
        assert.equal(refresh[0].slug, row.id === 'P23' ? 'weekly' : undefined)
        assert.equal(delta.refreshes, 1)
        assert.notEqual(after.card, before.card)
      }
      await capture(voice, row.id + '-voice')
      await capture(main, row.id + '-main')
      if (receipt.status === 'needs_confirmation' || receipt.status === 'needs_clarification') {
        const res = await respond(
          receipt.status === 'needs_confirmation'
            ? cancel
            : '[data-testid=voice-window-clarify-list] [data-mm-label="取消选择"]',
        )
        outcome.cancel = res.message
        assert.match(receipt.message, /日报/)
        assert.equal(operations.length, counts.saves)
        assert.equal((await state()).thread, before.thread)
      }
      fs.appendFileSync(resultsPath, JSON.stringify({ ...outcome, ok: true, issue: row.id }) + '\n')
      n++
    } catch (e) {
      console.log('CASE_ERROR', row.id, JSON.stringify(await state()))
      throw e
    }
  }
  assert.equal(n, selected.length)
  pass(n + ' verbatim simulated voice sessions with matched receipts and initial page checks')
}
