'use strict'

// In-memory fixtures only. No PTY, server, real files, clipboard or remote media.
const starts = []

const { app } = require('electron')
let pageLoads = 0
app.on('session-created', (sess) => {
  if (sess === require('electron').session.defaultSession) return
  sess.protocol.handle('http', (req) => {
    if (new URL(req.url).origin !== 'http://localhost:4173') return new Response('offline', { status: 403 })
    pageLoads++
    const pathname = new URL(req.url).pathname
    const title = pathname === '/' ? '本地首页' : pathname === '/notes' ? '交班备注' : '下一页'
    return new Response(
      '<!doctype html><meta charset=utf-8><title>' + title + '</title><strong>' + title + '</strong><a href="/two">更多</a>',
      { headers: { 'content-type': 'text/html' } },
    )
  })
  sess.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (req, done) =>
    done({ cancel: new URL(req.url).origin !== 'http://localhost:4173' }),
  )
})
function silentInterview() {
  const samples = 8000 * 20
  const b = Buffer.alloc(44 + samples, 128)
  b.write('RIFF')
  b.writeUInt32LE(36 + samples, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(8000, 24)
  b.writeUInt32LE(8000, 28)
  b.writeUInt16LE(1, 32)
  b.writeUInt16LE(8, 34)
  b.write('data', 36)
  b.writeUInt32LE(samples, 40)
  return 'data:audio/wav;base64,' + b.toString('base64')
}

const videoRequests = []
const pending = []
let holdVideo = false
let fileActions = 0
const brokenVideo = 'data:video/webm;base64,AA=='

function samplePdf() {
  const stream = 'BT /F1 18 Tf 54 720 Td (Review draft) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((object, i) => {
    offsets.push(String(pdf.length).padStart(10, '0') + ' 00000 n \n')
    pdf += i + 1 + ' 0 obj\n' + object + '\nendobj\n'
  })
  const start = pdf.length
  pdf +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets.join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF\n'
  return 'data:application/pdf;base64,' + Buffer.from(pdf).toString('base64')
}

exports.fixture = ({ workspace, ipcMain, profile }) => {
  const project = workspace.projects.find((row) => row.id === 'p1')
  project.space = {
    ...project.space,
    folders: [
      { id: 'front', name: '前端', path: project.path },
      { id: 'back', name: '后端', path: profile + '/fixture-back' },
    ],
  }
  const message = workspace.threads.find((row) => row.id === 'thread-a').chatState.items[0]
  message.content =
    '日报材料\n验收稿.pdf · 旧版说明.html · 新版说明.html\n访谈录音.wav · 样片.webm · [评审视频](https://media.example.invalid/review.mp4)'
  ipcMain.handle('side:terminal', (event, request) => {
    if (request.kind !== 'start' || request.project !== project.id) return
    const entry = { id: request.id, folder: request.folder, marker: 'DEMO-' + (starts.length + 1), sender: event.sender }
    starts.push(entry)
    event.sender.send('side:output', { id: entry.id, data: entry.marker + '  [simulated log]  GET /report  200\r\n' })
  })
  ipcMain.handle('side:media-open', (_event, owner, source) => {
    if (owner !== project.id) throw Error('Wrong project')
    if (source === '访谈录音.wav') return silentInterview()
    if (source === '验收稿.pdf') return samplePdf()
    if (source === '旧版说明.html' || source === '新版说明.html') {
      return 'data:text/html;charset=utf-8,' + encodeURIComponent('<meta charset="utf-8"><h2>' + source + '</h2>')
    }
    if (source !== '样片.webm') throw Error('Unexpected media')
    videoRequests.push(source)
    if (holdVideo) return new Promise((resolve) => pending.push(resolve))
    return brokenVideo
  })
  ipcMain.handle('side:file-action', (_, p, target, action) => {
    if (p === 'p1' && target.source === 'https://media.example.invalid/review.mp4' && action === 'copy') fileActions++
    return true
  })
}

exports.run = async ({ variants, test, go, see, dom, main, value, setValue, until, assert }) => {
  const pane = '.app-workspace-side-panel-pane:not([hidden]) '
  const address = pane + '.side-browser input'
  const folder = pane + '[data-testid=terminal-folder]'
  const retry = pane + '.side-media-state[role=alert] button'
  const restart = pane + '.side-terminal [role=status] button'
  const tab = (name) => '.side-tab [role=tab][title="' + name + '"]'
  const selected = (name) => see(tab(name) + '[aria-selected=true]')
  const link = (file) => '.chat-message__bubble a[data-media="' + file + '"]'
  const create = async (kind) => {
    await go('[data-testid=side-add]')
    await go('[data-testid=side-new-' + kind + ']')
  }
  const logVisible = (entry) =>
    !!entry &&
    dom(
      (selector, marker) => !!document.querySelector(selector)?.textContent.includes(marker),
      pane + '.xterm-rows',
      entry.marker,
    )

  await until(() => see(link('验收稿.pdf')), '日报材料链接')
  await test(
    'tools11',
    async () => (await selected('验收稿.pdf')) && (await see(pane + '.side-media.pdf:has(embed[title="验收稿.pdf"])')),
    '右侧选中该标签并挂载合成 PDF 的预览控件，未判读页面内容。',
  )

  // Establish an existing page first. A blank initial tab alone would not
  // demonstrate that the previous page and its history survive the addition.
  const here = 'http://localhost:4173/'
  await create('browser')
  await until(() => selected('浏览器 1'), '首个浏览器')
  await setValue(main, address, here + 'notes')
  await dom((s) => document.querySelector(s).form.requestSubmit(), address)
  await until(() => selected('交班备注'), '交班备注页已加载')
  await test(
    'tools01',
    async () =>
      (await see(tab('验收稿.pdf'))) &&
      (await see(tab('交班备注'))) &&
      (await selected('浏览器 2')) &&
      (await see(pane + '.side-browser-empty')) &&
      (await value(main, address)) === '',
    '已有的交班备注网页与文档都保留，右侧新增并选中第二个空白浏览器标签。',
  )
  if (variants)
    await dom(() => {
      globalThis.browserCopies = []
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text) => {
            globalThis.browserCopies.push(text)
          },
        },
      })
    })
  const oldLoads = pageLoads
  const loaded = async () => (await selected('本地首页')) && (await value(main, address)) === here && pageLoads > oldLoads
  await test('tools02', loaded, '右侧地址栏确实进入本地测试首页，WebView 通过离线协议返回合成页面，没有接触真实服务器。')
  await setValue(main, address, here + 'two')
  await dom((s) => document.querySelector(s).form.requestSubmit(), address)
  await until(() => selected('下一页'), '第二页')
  await test('tools03', loaded, '同一内嵌浏览器从下一页退回本地首页。')
  const old = pageLoads
  await test('tools04', async () => (await loaded()) && pageLoads > old, '当前网页重新收到一次合成内容请求。')
  if (variants) {
    await test(
      'browserAddress',
      () => dom((url) => globalThis.browserCopies.length === 1 && globalThis.browserCopies[0] === url, here),
      '确认后模拟剪贴板只收到一次当前网页的完整地址。',
    )
  }
  await go(link('旧版说明.html'))
  await go(link('新版说明.html'))
  await until(() => selected('新版说明.html'), '新说明已选中')
  await test(
    'tools09',
    async () =>
      (await selected('新版说明.html')) &&
      (await see(tab('本地首页'))) &&
      (await dom((selector) => !document.querySelector(selector), tab('旧版说明.html'))),
    '单独关闭旧版说明，保留选中的新版和浏览器。使用两份合成本地 HTML 预览，未加载在线网页。',
  )

  // Everything under side:terminal is a synthetic IPC exchange. The renderer
  // still uses the real tab, directory chooser, exit message and xterm display.
  await create('terminal')
  await until(() => logVisible(starts.at(-1)), '首个模拟终端日志')
  const first = starts.at(-1)
  assert.equal(first.folder, 'front')
  await test(
    'tools05',
    async () =>
      (await selected('终端 2')) &&
      (await see(tab('终端 1'))) &&
      starts.at(-1)?.id !== first.id &&
      (await logVisible(starts.at(-1))),
    '保留终端 1，新增并选中终端 2，显示独立的模拟日志。没有启动系统终端。',
  )
  assert.equal(await value(main, folder), 'front')
  await test(
    'tools06',
    async () =>
      (await selected('终端 2')) &&
      (await value(main, folder)) === 'back' &&
      starts.at(-1)?.folder === 'back' &&
      (await logVisible(starts.at(-1))),
    '终端 2 的启动目录选中后端，模拟接口收到对应目录标识并返回日志，未执行命令。',
  )
  const exited = starts.at(-1)
  exited.sender.send('side:output', { id: exited.id, data: '1', exited: true })
  await until(() => see(restart), '合成退出事件显示重启按钮')
  await test(
    'tools07',
    async () =>
      (await selected('终端 2')) &&
      !(await see(restart)) &&
      starts.at(-1)?.id !== exited.id &&
      starts.at(-1)?.folder === exited.folder &&
      (await logVisible(starts.at(-1))),
    '模拟退出后在原标签重新启动，退出提示消失，同一目录显示新的模拟日志。',
  )
  await go(tab('本地首页'))
  const previousCount = starts.length
  await test(
    'tools08',
    async () => (await selected('终端 1')) && (await logVisible(first)) && starts.length === previousCount,
    '从浏览器切回终端 1，首条模拟日志仍可见，未新增终端启动请求。',
  )

  await go(link('样片.webm'))
  await until(() => see(retry), '损坏的合成视频出现重试按钮')
  const before = videoRequests.length
  holdVideo = true
  try {
    await test(
      'tools13',
      async () =>
        videoRequests.length > before &&
        (await selected('样片.webm')) &&
        (await see(pane + '.side-media-state[role=status]')),
      '在原视频标签重试，模拟接口再次收到同一文件请求，界面显示正在打开。未验证视频恢复播放。',
    )
  } finally {
    holdVideo = false
    pending.splice(0).forEach((resolve) => resolve(brokenVideo))
  }

  await go(link('访谈录音.wav'))
  const audio = pane + 'audio'
  await until(() => dom((s) => document.querySelector(s)?.readyState > 0, audio), '合成的静音录音已就绪')
  await dom((s) => {
    const a = document.querySelector(s)
    a.pause()
    a.currentTime = 1
  }, audio)
  await test(
    'tools12',
    () =>
      dom((s) => {
        const a = document.querySelector(s)
        return !!a && !a.paused && a.currentTime > 1
      }, audio),
    '合成静音音频进度从一秒继续前进，不调整系统音量。',
  )
  await go(link('https://media.example.invalid/review.mp4'))
  await until(() => see('.app-file-panel-actions [data-file-action=copy]'), '合成媒体地址可以复制')
  await test(
    'tools14',
    () => fileActions === 1,
    '当前视频原网址通过文件操作接口提交一次复制请求，模拟接口核对完整网址，未写入系统剪贴板。',
  )
}
