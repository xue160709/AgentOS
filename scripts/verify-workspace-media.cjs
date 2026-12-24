const { join } = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
const { setTimeout: pause } = require('node:timers/promises')

exports.prepare = (home, projects, threads) => {
  projects[0].path = fs.realpathSync(projects[0].path)
  const root = projects[0].path,
    second = join(fs.realpathSync(home), 'Second')
  fs.mkdirSync(second)
  projects[0].space = {
    folders: [
      { id: 'one', name: 'Client', path: root },
      { id: 'two', name: 'Second', path: second },
    ],
  }
  const content = join(root, 'test.txt')
  fs.writeFileSync(content, 'Workspace PDF preview 42')
  fs.writeFileSync(
    join(root, 'example.pdf'),
    execFileSync('/usr/sbin/cupsfilter', ['-m', 'application/pdf', content], {
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  )
  fs.writeFileSync(
    join(second, 'demo.html'),
    '<h1>HTML preview 42</h1><p id="check"></p><script>document.querySelector("#check").textContent="Bridge "+typeof window.desktop</script>',
  )
  fs.writeFileSync(join(home, 'outside.html'), 'NOT FOR DISPLAY')
  fs.symlinkSync(join(home, 'outside.html'), join(root, 'escape.html'))
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=320x180:rate=12',
    '-t',
    '4',
    '-an',
    '-c:v',
    'libvpx',
    '-threads',
    '2',
    join(root, 'clip.webm'),
  ])
  execFileSync('afconvert', [
    '-f',
    'WAVE',
    '-d',
    'LEI16',
    '/System/Library/Sounds/Glass.aiff',
    join(root, 'sound.wav'),
  ])
  const icon = fs.readFileSync(join(__dirname, '../public/tray-icon.png'))
  fs.writeFileSync(join(root, 'local.png'), icon)
  const dataUrl = 'data:image/png;base64,' + icon.toString('base64')
  const [user, answer] = threads[0].chatState.items
  user.attachments = [
    {
      id: 'img',
      name: 'local.png',
      kind: 'image',
      size: icon.length,
      mimeType: 'image/png',
      path: join(root, 'local.png'),
      dataUrl,
    },
  ]
  answer.content =
    '[PDF](example.pdf) · [HTML](demo.html) · `clip.webm` · sound.wav · escape.html\n\n![inline](' +
    dataUrl +
    ') ![local](local.png)'
}
exports.run = async ({ js, wait, click, by, q, snap, fill, win, projects, out }) => {
  const current = '.app-workspace-side-panel-pane:not([hidden]) '
  const main = '.chat-message--assistant .assistant-markdown__html a'
  const selected = async (selector) => wait('!!' + q(current + selector))
  await wait('!!' + q(main, 4))
  await wait('document.querySelector("img[alt=inline]")?.naturalWidth>0')
  const images = await js(
    '[...document.querySelectorAll(".chat-message img")].map(img=>[img.alt,img.className,img.naturalWidth])',
  )
  console.log('Images', images)
  assert.ok(images.some(([_, cls, width]) => cls.includes('attachment-thumb') && width > 0))
  await snap('images')
  const test = async (links, origin) => {
    for (const [i, tag] of ['embed', 'iframe', 'video', 'audio'].entries()) {
      if (origin === 'btw') await click(by('drawer-btw'))
      await click(links, i)
      await selected(tag)
      if (tag === 'video' || tag === 'audio') {
        const element = q(current + tag)
        await wait(element + '?.readyState>=1', tag + ' metadata')
        assert.equal(await js(element + '.paused'), true)
        assert.equal(await js(element + '.autoplay'), false)
        await js(element + '.muted=true;' + element + '.play()')
        await wait(element + '.currentTime>0')
        await js(element + '.pause();' + element + '.currentTime=' + element + '.duration/2')
        assert.ok(await js('Number.isFinite(' + element + '.duration) && ' + element + '.duration>0'))
        await wait('!' + element + '.seeking')
        assert.ok(await js('Math.abs(' + element + '.currentTime-' + element + '.duration/2)<0.2'))
        console.log(origin, tag, 'loaded and seeking', await js(element + '.duration'))
      } else if (tag === 'iframe') {
        await wait(() =>
          win.webContents.mainFrame.frames.some(
            (frame) => frame.url.startsWith('agentos-static://') && frame.url.endsWith('.html'),
          ),
        )
        const frame = win.webContents.mainFrame.frames.find(
          (frame) => frame.url.endsWith('.html') && frame.url.startsWith('agentos-static://'),
        )
        await wait(() =>
          frame.executeJavaScript(
            'document.body?.innerText.includes("HTML preview 42") && document.body.innerText.includes("Bridge undefined")',
          ),
        )
      } else {
        // A mounted PDF embed can still be blank. Check the native viewer's dark
        // toolbar and a white page containing ink, then capture it for review.
        await wait(async () => {
          const bounds = await js('JSON.parse(JSON.stringify(' + q(current + tag) + '.getBoundingClientRect()))')
          const { x, y, width, height } = bounds
          const shot = await win.webContents.capturePage({
            x: Math.ceil(x),
            y: Math.ceil(y),
            width: Math.floor(width),
            height: Math.floor(height),
          })
          const pixels = shot.resize({ width: 500 }).toBitmap()
          const rows = Math.floor(pixels.length / 2000)
          let dark = 0,
            white = 0,
            ink = 0
          for (let row = 0; row < rows; row++) {
            for (let col = 0; col < 500; col++) {
              const at = (row * 500 + col) * 4
              const shade = (pixels[at] + pixels[at + 1] + pixels[at + 2]) / 3
              if (row < 36 && shade < 110) dark++
              if (row > 60 && row < rows / 2 && col > 310 && col < 480 && shade > 245) white++
              if (row > 60 && row < rows / 2 && col > 300 && col < 480 && shade < 195 && shade > 100) ink++
            }
          }
          return dark > 4000 && white > 10000 && ink > 2
        }, origin + ' PDF viewer and page')
        await pause(500)
      }
      await snap(origin + '-' + tag)
    }
  }
  await test(main, 'main')
  await js(q(current + 'audio') + '.currentTime=0;' + q(current + 'audio') + '.play()')
  await click(main, 4)
  assert.ok(await js(q('.side-media audio') + '.paused'))
  await selected('[role=alert]')
  for (const source of ['../outside.html', 'escape.html', '/etc/hosts', 'file:///etc/private.pdf']) {
    assert.equal(
      await js('window.workspaceMedia.open("p0",' + JSON.stringify(source) + ').then(()=>false,()=>true)'),
      true,
    )
  }
  await click(by('drawer-btw'))
  await fill(by('btw-input'), 'MEDIA-CHECK')
  await click(by('btw-send'))
  const links = '[data-testid=btw-answer] a'
  await wait('!!' + q(links, 3))
  await snap('btw-links')
  await test(links, 'btw')
  await click(by('drawer-btw'))
  await wait('!!' + q(links, 3))
  assert.equal(await js('document.querySelectorAll("[data-testid=btw-answer] img").length'), 0)
  await click(by('side-add'))
  await click(by('side-new-terminal'))
  await wait('!!' + q(by('terminal-folder')))
  await snap('choose')
  await fill(by('terminal-folder'), 'two')
  await pause(500)
  await js('document.querySelector(".xterm-helper-textarea").focus()')
  await win.webContents.insertText('pwd; echo result$((3+4))')
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
  await wait(q('.xterm-rows') + '.textContent.includes("result7")')
  assert.ok((await js(q('.xterm-rows') + '.textContent')).includes('/Second'))
  assert.equal(await js('!!' + q(by('terminal-folder'))), false)
  await snap('used')
  await js('[...document.querySelectorAll(".app-thread-title")].find(e=>e.innerText==="Check the API").click()')
  await pause(350)
  await click('#btn-toggle-file-panel')
  await click(by('side-add'))
  await click(by('side-new-terminal'))
  await selected('.xterm')
  assert.equal(await js('!!' + q(current + by('terminal-folder'))), false)
  fs.writeFileSync(
    join(out, 'report.json'),
    JSON.stringify({ images, media: true, folders: true, project: projects[0].name }),
  )
  console.log('PASS media, folders, image checks. Verify PDF screenshot visually.')
}
