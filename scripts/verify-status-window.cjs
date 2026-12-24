// Run the production main/renderer/preload via verify-collaboration-window.cjs --status.
// A programmatic .click() works through an opaque chat layer. Always test the rendered hit target first.
const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

exports.seed = ({ threads, backends, temp, profile, projects }) => {
  const [ordinary, guest, skill] = threads
  const task = structuredClone(ordinary)
  task.title = '执行测试'
  task.purpose = 'task-run'
  // Older task histories have no explicit pick. They still use the Claude Code runtime.
  task.chatState = { model: 'Claude Agent', items: task.chatState.items }
  // A changed project default must not make this historical task appear to use Codex.
  writeFileSync(
    join(profile, 'agent-mode-settings.json'),
    JSON.stringify({
      projects: { [projects[0].path]: { enabled: false, projectModelPick: ordinary.chatState.modelPick } },
    }),
  )
  ordinary.id = 'codex-chat'
  const source = join(projects[0].path, 'brief.html')
  ordinary.chatState.items[0].content = '请核对 [文件](brief.html) 和 /tmp/local-only/brief.html'
  ordinary.chatState.items[0].attachments = [
    { id: 'brief', name: 'brief.html', path: source, kind: 'text', size: 24, mimeType: 'text/html' },
  ]
  skill.purpose = 'skill-run'
  skill.chatState.model = 'deepseek-flash'
  skill.chatState.modelPick = {
    backendId: 'deepseek-harness',
    providerId: 'deepseek-harness',
    anthropicModel: 'deepseek-flash',
  }
  skill.chatState.sessionBackendId = 'deepseek-harness'
  for (const thread of [guest, skill]) thread.projectId = ordinary.projectId
  threads.unshift(task)
  for (const [id, name, model] of [
    ['claude-code', 'claude', 'sonnet'],
    ['deepseek-harness', 'dsh', skill.chatState.model],
  ]) {
    const executablePath = join(temp, name)
    writeFileSync(executablePath, '#!/bin/sh\necho 2.1.314\n', { mode: 0o700 })
    backends[id] = { enabled: true, models: [model], defaultModel: model, executablePath }
  }
}

exports.run = async ({ win, nativeTheme, js, wait, snap, pause, errors, write, out, fill }) => {
  const trigger = '.agent-status-trigger'
  const panel = '#agent-status-panel'
  const refresh = panel + ' .btn-toolbar'
  const settings = '[data-testid="agent-status-open-mcp-settings"]'
  const element = (selector) => 'document.querySelector(' + JSON.stringify(selector) + ')'
  const results = []
  const mouse = async (selector, title) => {
    const target = title
      ? `Array.from(document.querySelectorAll('.app-thread-select')).find(b=>b.querySelector('.app-thread-title')?.textContent===${JSON.stringify(title)})`
      : element(selector)
    await wait('!!(' + target + ') && !(' + target + ').disabled', title || selector)
    await js('(' + target + ').scrollIntoView({block:"nearest",inline:"nearest"})')
    await pause(90)
    const pos = await js(`(()=>{
      const e=${target}, b=e.getBoundingClientRect()
      const x=Math.round(b.left+b.width/2), y=Math.round(b.top+b.height/2)
      const hit=document.elementFromPoint(x,y)
      return {x,y,reachable:e.contains(hit),top:hit?.classList?.[0]??hit?.tagName}
    })()`)
    assert.ok(pos.reachable, (title || selector) + ' is covered by ' + pos.top)
    const { x, y } = pos
    win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
    for (const type of ['mouseDown', 'mouseUp'])
      win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
    await pause(125)
  }
  const inspect = async (name, backend) => {
    await wait('!!' + element(panel + ' .agent-status-panel__overview'))
    await wait('!' + element(refresh) + '.disabled')
    const snapshot = await js(`(()=>{
      const p=document.querySelector('#agent-status-panel'), rect=p.getBoundingClientRect()
      const area=p.closest('.app-workspace').getBoundingClientRect()
      const button=p.querySelector('button'), target=button.getBoundingClientRect()
      const hit=document.elementFromPoint(target.left+target.width/2,target.top+target.height/2)
      return {open:document.querySelector('.agent-status-trigger').getAttribute('aria-expanded'),
        inBounds:rect.left>=area.left && rect.right<=area.right && rect.top>=area.top && rect.bottom<=area.bottom,
        width:rect.width,reachable:button.contains(hit),top:hit?.classList?.[0],
        backend:p.querySelector('.agent-status-panel__details:last-of-type .agent-status-panel__row span:last-child')?.textContent}
    })()`)
    results.push({ name, ...snapshot })
    console.log(name, JSON.stringify(snapshot))
    await snap(name)
    assert.equal(snapshot.open, 'true')
    assert.ok(snapshot.reachable, 'Agent status refresh is covered by ' + snapshot.top)
    assert.ok(snapshot.inBounds, 'Status panel clipped by workspace')
    assert.equal(snapshot.backend, backend)
  }
  const closed = () =>
    wait('!' + element(panel) + ' && ' + element(trigger) + '.getAttribute("aria-expanded")==="false"')
  const escape = async () => {
    for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' })
    await closed()
  }
  const switchTo = async (title) => {
    await mouse(null, title)
    await wait(
      'document.querySelector("#workspace-title")?.textContent.includes(' + JSON.stringify(title) + ')',
      title,
    )
  }
  nativeTheme.themeSource = 'dark'
  await wait('document.querySelector("#workspace-title")?.textContent.includes("执行测试")')
  await mouse(trigger)
  await inspect('task', 'Claude Code')
  await mouse(refresh)
  await mouse(panel + ' details:last-of-type summary')
  await wait('!!document.querySelector("#agent-status-panel details:last-of-type[open]")')
  await escape()
  await js('window.dispatchEvent(new CustomEvent("agentos:open-agent-status",{detail:{refresh:true}}))')
  await inspect('shortcut', 'Claude Code')
  await escape()
  await switchTo('Check the API')
  await mouse(trigger)
  await inspect('antigravity', 'Antigravity')
  await mouse(trigger)
  await closed()
  await switchTo('Review')
  await mouse(trigger)
  await inspect('skill', 'DeepSeek Harness')
  await mouse('#btn-toggle-file-panel')
  await closed()
  await switchTo('Main task')
  const links = 'Array.from(document.querySelectorAll(".chat-message--user a[data-media]"))'
  await wait('document.body.innerText.includes("brief.html")', 'attachment label')
  // Only explicit text references are actionable. The broker does not forward attachment paths.
  await wait(links + '.length === 2', 'inline preview links')
  const labels = await js(links + '.map(a => [a.dataset.mmLabel, a.dataset.mmSensitive])')
  assert.deepEqual(labels[0], ['文件', 'true'])
  assert.equal(labels[1][1], 'true')
  assert.ok(labels[1][0] && !/brief|local-only/.test(labels[1][0]))
  assert.equal(await js('document.querySelector(".chat-message-attachment a[data-media]")'), null)
  assert.equal(await js('document.querySelector(".chat-message-attachment").hasAttribute("data-workspace-path")'), false)
  await fill('#chat-input', '保留这份草稿')
  nativeTheme.themeSource = 'light'
  await mouse(trigger)
  await inspect('ordinary', 'Codex')
  win.setContentSize(640, 480)
  await pause(250)
  await inspect('narrow', 'Codex')
  await mouse(panel + ' details:first-of-type summary')
  await mouse(settings)
  await wait('!!document.querySelector("[data-testid=agent-settings-mcp-panel]")')
  await wait('!document.querySelector("#agent-status-panel")')
  await snap('mcp-settings')
  await mouse('.project-home-modal--agent-settings .project-home-modal__header button')
  await wait('!document.querySelector(".project-home-modal--agent-settings")')
  await wait('document.querySelector("#workspace-title")?.textContent.includes("Main task")')
  assert.equal(await js('document.querySelector("#chat-input").value'), '保留这份草稿')
  assert.equal(await js('document.querySelector("[data-testid=agent-status-shared]")'), null)
  assert.deepEqual(errors, [])
  write(join(out, 'report.json'), { results, settings: true, privateMediaLabels: true, errors })
}
