// Delay the host's private position write while the user changes days and
// opens a conversation. Never delay reads, release grants or touch the source.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { ipcMain } = require('electron')
const { run } = require('./project-app/window.cjs')

assert.ok(!process.env.PROJECT_APP_REOPEN)
let folder, release, blocked = false, closedEarly = false, pending = true, session, failRead = false
const saved = []
const gate = new Promise(resolve => { release = resolve })
const register = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (name, fn) => {
  if (name !== 'desktop:project-app') return register(name, fn)
  return register(name, async (event, cmd) => {
    if (failRead && cmd.op === 'call' && cmd.method === 'reading.call' && cmd.args?.[0] === 'get' &&
      cmd.args[1][0].endsWith('.last')) {
      failRead = false
      return { ok: false, message: 'temporary read error' }
    }
    if (cmd.op === 'call' && cmd.method === 'reading.call' && cmd.args?.[0] === 'set') {
      const [key, value] = cmd.args[1]
      if (key.endsWith('.last') && value === '/runs?day=2026-12-23' && !blocked) {
        session = cmd.session
        blocked = true
        await gate
      }
      const reply = await fn(event, cmd)
      if (reply.ok) saved.push(value)
      return reply
    }
    if (cmd.op === 'close' && cmd.session === session && pending) closedEarly = true
    return fn(event, cmd)
  })
}

run(async ({ base, profile, write }) => {
  folder = join(fs.realpathSync(base), 'calendar')
  fs.cpSync(join(process.env.PROJECT_APP_FIXTURES, 'calendar'), folder, { recursive: true })
  write(join(profile, 'desktop-preferences.json'), { locale: 'zh' })
}, async ({ allow, create, project, by, click, fill, inPage, js, expectPage, wait, pause, step, dialogs }) => {
  const day = n => '.run-grid button[aria-label^="2026-12-' + n + '"]'
  allow('允许此版本', folder)
  await create('运行日历', [folder], 'import', folder)
  await expectPage('四报交付')
  await click(day(23), inPage)
  await wait(() => blocked, 'intercepted position write')
  await click(day(22), inPage)
  await expectPage('12 月 22 日')
  await fill('select[aria-label="日历指标"]', 'tokens', inPage)
  await click(day(21), inPage)
  await expectPage('日报交付 · 缺报')
  await project('运行日历', by('project-new-chat'))
  await wait(() => js('!!document.querySelector("#chat-input") && !document.querySelector(".project-app-native")'), 'new chat')
  assert.equal(closedEarly, false, 'cannot close while a newer position is queued')
  await project('运行日历')
  await pause(100)
  assert.equal(await js('!!document.querySelector(".project-app-native")'), false, 'reopen waits for pending position')
  pending = false
  release()
  await expectPage('日报交付 · 缺报')
  assert.equal(await inPage('document.querySelector("select[aria-label=日历指标]").value'), 'tokens')
  assert.match(await inPage('document.querySelector(".run-grid button[aria-pressed=true]").ariaLabel'), /^2026-12-21/)
  assert.ok(saved.includes('/runs?day=2026-12-21'))
  assert.ok(!saved.includes('/runs?day=2026-12-22'), 'skip superseded write')
  step('Recovered latest day and metric after delayed write and quick switch')
  await project('运行日历', by('project-new-chat'))
  await wait(() => js('!!document.querySelector("#chat-input")'), 'chat before temporary read failure')
  failRead = true
  await project('运行日历')
  await expectPage('未能读取上次阅读位置')
  await expectPage('12 月 24 日')
  assert.equal(failRead, false)
  await project('运行日历', by('project-new-chat'))
  await wait(() => js('!!document.querySelector("#chat-input")'), 'leaving fallback')
  await project('运行日历')
  await expectPage('日报交付 · 缺报')
  assert.equal(saved.includes('/runs'), false, 'the default page must not overwrite the saved position')
  assert.equal(dialogs.length, 1)
  step('Temporary read error did not overwrite the saved location')
})
