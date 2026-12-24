const { join } = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const calls = []
exports.prepare = (home, projects, threads) => {
  const { clipboard, shell } = require('electron')
  clipboard.writeText = (p) => calls.push(['copy', p])
  shell.showItemInFolder = (p) => calls.push(['show', p])
  shell.openPath = async (p) => {
    calls.push(['open', p])
    return ''
  }
  const root = (projects[0].path = fs.realpathSync(projects[0].path))
  const second = join(fs.realpathSync(home), 'Second')
  fs.mkdirSync(second)
  projects[0].space = {
    folders: [
      { id: 'one', name: 'Client', path: root },
      { id: 'two', name: 'Second', path: second },
    ],
  }
  fs.mkdirSync(join(root, 'Sub'))
  fs.writeFileSync(join(second, 'report name.txt'), 'second')
  fs.writeFileSync(join(root, 'report name.txt'), 'test')
  fs.writeFileSync(join(second, 'demo.html'), '<h1>Example</h1>')
  fs.writeFileSync(join(home, 'outside.html'), 'outside')
  fs.symlinkSync(join(home, 'outside.html'), join(root, 'escape.html'))
  threads[0].chatState.items[1].content = '[演示](demo.html) · [在线](https://example.com/movie.mp4)'
}
exports.run = async ({ js, wait, click, by, q, snap, fill, projects, out }) => {
  const root = projects[0].path,
    demo = join(projects[0].space.folders[1].path, 'demo.html')
  const file = join(root, 'report name.txt')
  const menu = '.workspace-file-menu'
  const context = async (selector, n = 0) => {
    await wait('!!' + q(selector, n))
    await js(
      q(selector, n) +
        '.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:405,clientY:310}))',
    )
    await wait('!!' + q(menu))
  }
  const act = async (sel, action, expected, path) => {
    const before = calls.length
    await click(sel + ' [data-file-action=' + action + ']')
    await wait(() => calls.length > before, sel + ' ' + action)
    assert.deepEqual(calls.slice(before), [[expected, path]])
  }
  const main = '.chat-message--assistant .assistant-markdown__html a'
  await context(main)
  await snap('menu')
  await act(menu, 'copy', 'copy', demo)
  await context(main)
  await act(menu, 'reveal', 'show', demo)
  assert.equal(await js('!!' + q('.side-tab.media')), false)
  await context(main, 1)
  assert.equal(await js('!!' + q(menu + ' [data-file-action=reveal]')), false)
  await act(menu, 'copy', 'copy', 'https://example.com/movie.mp4')
  await click(main)
  await act('.app-file-panel-actions', 'copy', 'copy', demo)
  await context('.side-tab.media')
  await act(menu, 'reveal', 'show', demo)
  await click(by('drawer-btw'))
  await fill(by('btw-input'), 'MEDIA-CHECK')
  await click(by('btw-send'))
  const btw = '[data-testid=btw-answer] a'
  await context(btw, 1)
  await act(menu, 'copy', 'copy', demo)
  await context(btw, 1)
  await act(menu, 'reveal', 'show', demo)
  await click(by('drawer-files'))
  const folder = '.workspace-tree-line[data-workspace-path$="/Sub"]'
  const row = '.workspace-tree-line[data-workspace-path$="/report name.txt"]'
  await act(folder, 'copy', 'copy', join(root, 'Sub'))
  await act(folder, 'reveal', 'open', join(root, 'Sub'))
  await act(row, 'copy', 'copy', file)
  await context(row)
  await act(menu, 'reveal', 'show', file)
  await click(row + ' .app-file-tree-row')
  await act('.project-file-preview-actions', 'copy', 'copy', file)
  await act('.project-file-preview-actions', 'reveal', 'show', file)
  await snap('preview')
  await click('.project-file-preview-close')
  await click('#btn-sidebar-search')
  await fill('#app-search-input', 'report')
  const result = '.app-search-result[data-workspace-folder="two"][data-workspace-path$="report name.txt"]'
  const second = projects[0].space.folders[1].path
  await context(result)
  await act(menu, 'copy', 'copy', join(second, 'report name.txt'))
  await context(result)
  await act(menu, 'reveal', 'show', join(second, 'report name.txt'))
  await click('.app-search-close')
  await click(by('side-add'))
  await click(by('side-new-terminal'))
  await fill(by('terminal-folder'), 'two')
  await snap('terminal')
  assert.ok(await js(q('.terminal-directory') + '.offsetHeight < 68'))
  await act('.terminal-directory', 'copy', 'copy', second)
  await act('.terminal-directory', 'reveal', 'open', second)
  fs.unlinkSync(file)
  const count = calls.length
  for (const source of [file, '../outside.html', 'escape.html', demo + 'missing']) {
    for (const action of ['copy', 'reveal'])
      assert.equal(
        await js('window.workspaceMedia.act("p0",' + JSON.stringify({ source }) + ',"' + action + '")'),
        false,
      )
  }
  assert.equal(calls.length, count)
  fs.writeFileSync(join(out, 'actions.json'), JSON.stringify(calls, null, 2))
  console.log('PASS AC-01..04', calls.length, 'intercepted system calls')
}
