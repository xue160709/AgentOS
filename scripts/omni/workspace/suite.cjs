'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { plan } = require('./plan.cjs')
const dictation = process.env.AGENTOS_VOICE_DICTATION === '1'
const variants = process.env.AGENTOS_VOICE_VARIANTS === '1'

// The public test runner creates one isolated Electron application per scenario.
// Never allow the process environment to supply a module path or an executable.
exports.scenario = (name, mode) => {
  assert.ok(['auto', 'command'].includes(mode))
  const { group, script, direct, expected } = plan(name, variants, dictation)
  const natural = ['natural', 'short', 'labels'].includes(name)
  const guard = name === 'guard'
  if (!natural && !guard && !expected.length) throw new Error('Unknown workspace scenario')
  const scenario = natural
    ? require('./natural.cjs')
    : guard
      ? require('./guards.cjs')
      : require('./scenarios/' + script + '.cjs')
  return {
    webview: group === 'tools',
    fixture(ctx) {
      scenario.fixture?.({ ...ctx, variants })
    },
    afterFixture: scenario.afterFixture,
    verify: (_, ctx) =>
      natural || guard ? scenario.verify(ctx, mode, name) : verify(ctx, scenario, name, group, mode, expected, direct),
  }
}

async function verify(ctx, scenario, name, group, mode, expected, direct) {
  const {
    main,
    voice,
    js,
    click,
    body,
    count,
    value,
    setValue,
    until,
    wait,
    capture,
    pass,
    out,
    commands,
    results,
    chat,
    prompts,
    urls,
    applications,
    startVoice,
    finishVoice,
    submitFinal,
    respond,
    log,
  } = ctx
  const input = '[data-testid=voice-window-final-input]'
  const file = path.join(out, 'receipts.jsonl')
  assert.ok(!fs.existsSync(file), 'Every run needs an empty output directory.')
  const dom = (fn, ...args) => js(main, '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  const see = (selector) =>
    dom(
      (s) =>
        [...document.querySelectorAll(s)].some(
          (node) =>
            node.checkVisibility({ checkVisibilityCSS: true }) &&
            !node.closest('[hidden],[inert],[aria-hidden=true]') &&
            node.getClientRects().length > 0 &&
            !node.disabled,
        ),
      selector,
    )
  const go = async (selector) => {
    await until(() => see(selector), 'visible ' + selector, 5000)
    await dom(
      (s) =>
        [...document.querySelectorAll(s)]
          .find(
            (node) =>
              node.checkVisibility({ checkVisibilityCSS: true }) &&
              !node.closest('[hidden],[inert],[aria-hidden=true]') &&
              node.getClientRects().length > 0 &&
              !node.disabled,
          )
          .click(),
      selector,
    )
    await wait(200)
  }
  const home = async () => {
    await go('.app-project-row[data-project-id=p1] .app-project-select')
    await wait(650)
  }
  const seen = new Set()
  const visited = []
  const state = () =>
    dom(() => ({
      hash: location.hash,
      thread: document.querySelector('.app-thread-row.is-active .app-thread-title')?.textContent?.trim(),
      dialog: document.querySelector('dialog[open] h2, [role=dialog] h2')?.innerText?.trim(),
      focus: document.activeElement?.getAttribute('data-testid'),
      heading: document.querySelector('h1')?.innerText?.trim(),
      task: !!document.querySelector('.project-home-modal--task'),
      search: !!document.querySelector('#app-search-input'),
    }))
  const initial = async (id, criterion) => {
    assert.ok(!seen.has(id), 'Duplicate: ' + id)
    seen.add(id)
    const check = typeof criterion === 'string' ? () => see(criterion) : criterion
    await until(() => js(voice, '!document.querySelector("[data-testid=voice-window-final-input]").readOnly'), 'unlock')
    if (await value(voice, input)) {
      await click(voice, '[data-testid=voice-clear]')
      await until(async () => !(await value(voice, input)), 'clean')
    }
    assert.equal(!!(await check()), false, id + ' must not already be satisfied')
    await wait(180)
    return check
  }

  // Only initial conditions may use manual controls. A tested instruction has
  // no click callback and cannot continue without a corresponding transcript.
  const setup = async (id, criterion, manual) => {
    assert.ok(!expected.some((item) => item.id === id), 'Cannot set up a tested action: ' + id)
    const check = await initial(id, criterion)
    if (typeof manual === 'string') await go(manual)
    else await manual()
    await until(check, 'initial condition ' + id, 5000)
    await wait(220)
  }
  const test = async (id, criterion, describe) => {
    const row = expected.find((item) => item.id === id)
    assert.ok(row, 'Missing voice scenario: ' + id)
    assert.ok(typeof describe === 'string' && describe.length > 0)
    const check = await initial(id, criterion)
    assert.equal(row.group, group)
    console.log(row.issue, row.quote)
    const before = await state()
    const n = prompts.length,
      c = commands.length,
      r = results.length
    await scenario.prepare?.(id, ctx)
    await startVoice(mode)
    // Exercise both places where a previous "added to draft" notice fades.
    // Keep the same recording active across the notification timeout.
    if ((id === 'team17' && mode === 'command') || (id === 'team18' && mode === 'auto')) {
      const hasNotice = () => dom(() => !!document.querySelector('.discussion-hint'))
      const visibleAtStart = await hasNotice()
      await until(async () => !(await hasNotice()), 'draft notification faded', 5800)
      await wait(150)
      console.log('Recording crossed previous draft notification:', visibleAtStart)
    }
    await finishVoice(row.quote)
    const receipt = await submitFinal()
    const req = commands[c]
    assert.ok(req.captureId && req.utterance === row.quote && req.mode === mode && req.id === receipt.id)
    assert.equal(log.commands.find((x) => x.id === req.id)?.verbatim, true)
    assert.equal(commands.length, c + 1)
    assert.equal(results.length, r + 1)
    let final = receipt
    await wait(220)
    assert.equal(receipt.status, row.confirm ? 'needs_confirmation' : 'success', id + ' ' + JSON.stringify(receipt))
    if (row.confirm) {
      assert.equal(!!(await check()), false, 'Executed before confirmation ' + id)
      await capture(voice, id + '-preview')
      // Cross the SDK's 15s recent-target expiry. Covered card history must
      // neither invalidate the visible dialog nor authorize a different target.
      if (name === 'tasks' && id === 'tasks16') await wait(15_600)
      if (name === 'layout' && id === 'tasks13') {
        // A previous save may still be announcing success. Exercise the fade
        // while a different edit is pending, without refreshing its capture.
        await until(
          () => dom(() => !!document.querySelector('[data-testid=project-card-order-save-status][data-status=idle]')),
          'previous card save settled',
          5000,
        )
      }
      if (id === 'chat19') {
        // The previous SQL copy resets its icon and label after 1.8s. It
        // cannot invalidate a pending export of an unchanged diagram.
        await until(
          () => dom(() => document.querySelector('button[aria-label="复制 SQL 代码"]')?.textContent?.trim() === '复制代码'),
          'previous code copy returned to idle',
          4500,
        )
        await wait(160)
      }
      final = await respond('[data-testid="voice-window-confirm-card"] button:first-of-type')
    }
    assert.equal(final.status, 'success', id + ' ' + JSON.stringify(final))
    await until(check, 'postcondition ' + id, 5000)
    await wait(220)
    assert.ok(await check(), 'unstable postcondition ' + id)
    assert.equal(prompts.length, n)
    assert.equal(chat.length, 0)
    assert.equal(urls.length, 0)
    assert.equal(applications.length, 0)
    await capture(main, id + '-main')
    await capture(voice, id + '-voice')
    const proof = {
      ...row,
      name,
      mode,
      before,
      after: await state(),
      verbatim: true,
      byVoice: true,
      receipt: { status: receipt.status, message: receipt.message },
      final: { status: final.status, message: final.message },
      chat: chat.length,
      prompts: prompts.length - n,
      premature: false,
      describe,
      ok: true,
    }
    fs.appendFileSync(file, JSON.stringify(proof) + '\n')
    visited.push(id)
  }
  try {
    main.setContentSize(1450, 905)
    await wait(420)
    await scenario.run({
      setup,
      test,
      go,
      see,
      home,
      dom,
      wait,
      until,
      main,
      js,
      body,
      count,
      setValue,
      value,
      click,
      assert,
      ctx,
      variants,
      log: console.log,
      direct,
    })
    assert.deepEqual(visited.sort(), expected.map((row) => row.id).sort())
    assert.equal(chat.length + prompts.length + urls.length + applications.length, 0)
    pass(visited.length + ' verified workspace actions (' + name + ' / ' + mode + ')')
  } catch (error) {
    console.log('FAILED', error.message, (await body(main)).slice(0, 1000))
    await capture(main, 'failed')
    await capture(voice, 'failed-voice')
    throw error
  }
}
