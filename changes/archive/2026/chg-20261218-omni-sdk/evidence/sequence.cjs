/*
 * Independent production sequence for 9019e01bbbfc18b9284b6af7c624cae4fa7da954.
 * Invoke the local Electron from the fixed candidate with this file as entry.
 * Load only the original fixture setup, actual window startup, watchdog and
 * reporter. Supply independent interaction steps in memory. Nothing is written
 * to the candidate, its existing test scripts, or the product bundle.
 */
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { createHash } = require('node:crypto')
const script = path.resolve(process.cwd(), 'scripts/verify-voice-window.cjs')
const source = fs.readFileSync(script, 'utf8')
assert.equal(createHash('sha256').update(source).digest('hex'), '36d9ab29b569b3325b998d246bdfd50db139320c8852635ac2dbeb972c148c08')
assert.equal(path.resolve(process.env.VOICE_TEST_OUTPUT), path.join(__dirname, 'sequence'))
const boundary = source.indexOf('  if (broker) return verifyProjectChat()')
const watchdog = source.indexOf('const watchdog = setTimeout(')
assert.ok(boundary > 0 && watchdog > boundary && source.slice(0, boundary).includes('async function run()'))

async function independentSequence() {
  assert.equal(process.platform, 'darwin')
  const activeTitle = () => js(main, 'document.querySelector(".app-thread-row.is-active .app-thread-title")?.textContent')
  const archivedIds = () => workspace.threads.filter(t => t.archivedAt).map(t => t.id)
  const staleConfirm = id => js(voice, 'window.desktop.respondVoiceCommand(' + JSON.stringify({ id, action: 'confirm' }) + ')')
  assert.equal(await activeTitle(), '日报')
  await js(main, 'Array.from(document.querySelectorAll(".app-thread-select")).find(b => b.innerText.includes("早会")).click()')
  await until(async () => workspace.activeThreadId === 'thread-news' && await activeTitle() === '早会', 'real click on early meeting')
  await capture(main, '01-click-active')
  await click(voice, mic)
  await until(async () => (await body(voice)).includes('正在聆听'), 'synthetic speech started')
  inject({ type: 'final', text: '归档当前对话', generation })
  inject({ type: 'status', status: 'idle', generation })
  await until(async () => await value(voice, input) === '归档当前对话', 'recognition visible')
  await capture(voice, '02-unsubmitted-transcript')
  assert.equal(commands.length, 0)
  assert.equal((await sent('这里有什么？', 'command')).status, 'success')
  assert.deepEqual(commands.map(c => c.utterance), ['这里有什么？'])
  assert.equal(prompts.length, 0)
  assert.equal(await activeTitle(), '早会')
  assert.deepEqual(archivedIds(), [])
  await capture(voice, '03-edited-local')
  pass('AC-OMNI-002 click, final transcript, edit, one local submit, no assistant or archive')

  const phrase = '把之前写报告的那一条收起来'
  resolveFixture = 'unexpected-shaped-answer'
  const bad = await sent(phrase, 'command')
  assert.equal(bad.status, 'unsupported')
  assert.doesNotMatch(bad.message, /unexpected-shaped-answer|fixture-secret/)
  assert.deepEqual(archivedIds(), [])
  await capture(voice, '04-rejected')
  const proposals = context => ({
    action: 'thread.archive', confidence: 0.96, targets: ['早会', '日报'].map(label => token(context, label))
  })
  resolveFixture = proposals
  const before = prompts.length
  const optionsReceipt = await sent(phrase, 'command')
  assert.equal(optionsReceipt.status, 'needs_clarification')
  assert.equal(optionsReceipt.candidates.length, 2)
  const daily = optionsReceipt.candidates.findIndex(row => row.label.includes('日报'))
  assert.ok(daily >= 0)
  assert.equal(prompts.length, before + 1)
  assert.deepEqual(archivedIds(), [])
  await capture(voice, '05-retry-candidates')
  pass('AC-OMNI-008 same request text recovers after invalid provider output without leaking it')
  const pending = await respond(options + ':nth-of-type(' + (daily + 1) + ')')
  assert.equal(pending.status, 'needs_confirmation')
  assert.match(pending.message, /归档.*项目甲.*日报/)
  assert.deepEqual(archivedIds(), [])
  assert.equal(prompts.length, before + 1)
  await capture(voice, '06-separate-confirm')
  assert.equal((await respond(confirm)).status, 'success')
  await until(() => archivedIds().length === 1, 'daily archived')
  assert.deepEqual(archivedIds(), ['thread-a'])
  assert.equal(await activeTitle(), '早会')
  assert.equal(prompts.length, before + 1)
  assert.equal((await staleConfirm(pending.id)).ok, false)
  await capture(main, '07-only-daily-archived')
  pass('AC-OMNI-006/007 trusted confirmation archives only the selected noncurrent assistant candidate once')

  resolveFixture = undefined
  gate.decisionMs = 850
  const previous = await sent('归档当前对话', 'command')
  assert.equal(previous.status, 'needs_confirmation')
  const expired = await receipt(results.length, 'expired confirmation')
  assert.equal(expired.id, previous.id)
  assert.equal(expired.status, 'failed')
  gate.decisionMs = 10000
  const next = await sent('归档当前对话', 'command')
  assert.equal(next.status, 'needs_confirmation')
  assert.notEqual(next.id, previous.id)
  const receiptCount = results.length
  assert.equal((await staleConfirm(previous.id)).ok, false)
  await wait(250)
  assert.equal(results.length, receiptCount)
  assert.ok((await body(voice)).includes(next.message))
  assert.deepEqual(archivedIds(), ['thread-a'])
  await capture(voice, '08-new-request-after-old-replay')
  assert.match((await respond(cancel)).message, /已取消/)
  assert.deepEqual(archivedIds(), ['thread-a'])
  assert.equal(await activeTitle(), '早会')
  assert.deepEqual(failures, [])
  pass('AC-OMNI-009 expired confirmation is rejected while a later decision is active, no write or stale receipt')
}

const program = source.slice(0, boundary) + '\n  return (' + independentSequence.toString() + ')()\n}\n' + source.slice(watchdog)
Function('require', '__dirname', '__filename', program)(createRequire(script), path.dirname(script), script)
