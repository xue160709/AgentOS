const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const { join } = require('node:path')
module.exports = async ({ win, nativeTheme, js, wait, click, by, q, snap, fill, projects, out }) => {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end('<title>Page ' + req.url.slice(1) + '</title><input id="field"><a href="/next">Next</a>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const local = 'http://127.0.0.1:' + server.address().port
  const passed = []
  function pass(id) {
    passed.push(id)
    console.log('PASS', id)
    fs.writeFileSync(join(out, 'side.json'), JSON.stringify(passed))
  }
  const create = async (kind) => {
    await click(by('side-add'))
    await click(by('side-new-' + kind))
  }
  const tab = (name) => click(by('drawer-' + name))
  const thread = async (name) => {
    await js(
      '[...document.querySelectorAll(".app-thread-title")].find(e=>e.innerText===' +
        JSON.stringify(name) +
        ').click()',
    )
    await new Promise((r) => setTimeout(r, 350))
  }
  const address = '.app-workspace-side-panel-pane:not([hidden]) .side-browser input'
  const visit = async (url) => {
    await fill(address, url)
    await js(q(address) + '.form.requestSubmit()')
  }
  const guest = (i, code) => js(q('webview', i) + '.executeJavaScript(' + JSON.stringify(code) + ')')
  const input = async (command) => {
    await js(
      'document.querySelector(".app-workspace-side-panel-pane:not([hidden]) .xterm-helper-textarea").focus()',
    )
    await win.webContents.insertText(command)
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
  }
  const rows = '.app-workspace-side-panel-pane:not([hidden]) .xterm-rows'
  const output = (word) => wait(q(rows) + '?.textContent.includes(' + JSON.stringify(word) + ')', word)
  await click('#btn-toggle-file-panel')
  await wait('!!document.querySelector(".app-file-panel-project")')
  await click(by('side-add'))
  nativeTheme.themeSource = 'dark'
  await snap('start')
  await click(by('side-new-files'))
  await wait('document.querySelector(".app-file-tree-pane")?.getBoundingClientRect().width > 0')
  await tab('team')
  await wait('!!document.querySelector(".discussion-panel")')
  await tab('files')
  pass('AC-01')
  await create('browser')
  await visit('file:///tmp/test')
  await wait('!!document.querySelector(".side-browser [role=alert]")')
  await visit(local + '/one')
  await wait(q('.side-tab.browser') + '?.textContent.includes("Page one")')
  assert.equal(
    await guest(0, 'typeof window.desktop + ":" + typeof window.sideTerminal + ":" + typeof require'),
    'undefined:undefined:undefined',
  )
  await guest(0, 'document.querySelector("input").value="saved"')
  await create('browser')
  await visit(local + '/two')
  await wait(q('.side-tab.browser', 1) + '?.textContent.includes("Page two")')
  assert.equal(await guest(1, 'document.querySelector("input").value'), '')
  await click('.side-tab.browser button[role=tab]')
  assert.equal(await guest(0, 'document.querySelector("input").value'), 'saved')
  await snap('browser')
  pass('AC-02')
  await create('terminal')
  await wait('!!document.querySelector(".xterm-rows")')
  await input('export SIDE=first; pwd; echo ready$((20+3))')
  await output('ready23')
  assert.ok((await js(q(rows) + '.textContent')).includes('/Client'))
  await create('terminal')
  await wait('!!' + q(rows))
  await input('echo second${SIDE:-empty}')
  await output('secondempty')
  await click('.side-tab.terminal button[role=tab]')
  await input('sleep 1; echo finish$((11+4))')
  await click(by('side-collapse'))
  await new Promise((r) => setTimeout(r, 1300))
  await click('#btn-toggle-file-panel')
  await click('.side-tab.terminal button[role=tab]')
  await output('finish15')
  await click('.side-tab.terminal .side-remove', 1)
  await output('finish15')
  await snap('terminal')
  pass('AC-03')
  await thread('Check the API')
  await click('#btn-toggle-file-panel')
  assert.equal(await js('document.querySelectorAll(".side-tab.terminal,.side-tab.browser").length'), 0)
  await create('terminal')
  await wait('!!' + q(rows))
  await input('pwd; echo other$((4+3))')
  await output('other7')
  assert.ok((await js(q(rows) + '.textContent')).includes('/API'))
  await thread('Main task')
  await output('finish15')
  await input('echo project$SIDE')
  await output('projectfirst')
  await click('.side-tab.browser button[role=tab]')
  assert.equal(await guest(0, 'document.querySelector("input").value'), 'saved')
  pass('AC-04')
  await js(
    '(()=>{let r=document.createRange();r.selectNodeContents(document.querySelector(".chat-message--assistant .chat-message__bubble"));window.getSelection().removeAllRanges();window.getSelection().addRange(r)})()',
  )
  await click(by('selection-btw'))
  await fill(by('btw-input'), 'draft-A')
  await tab('files')
  await tab('btw')
  assert.equal(await js(q(by('btw-input')) + '.value'), 'draft-A')
  await thread('Check the API')
  await tab('btw')
  assert.equal(await js(q(by('btw-input')) + '.value'), '')
  await thread('Main task')
  await wait(q(by('btw-input')) + '?.value==="draft-A"')
  await snap('btw')
  pass('AC-05')
  server.close()
}
