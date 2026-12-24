// node_modules/.bin/electron scripts/verify-project-app-chat.cjs
// Use the production Electron window, project importer, chat broker and ACP adapter.
// The model endpoint is a single-use local JSON-RPC fixture in a fresh temporary profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')

assert.ok(!process.env.PROJECT_APP_REOPEN, 'An existing profile is never allowed')
assert.ok(!process.argv.includes('--neon'), 'Mock CLI only')
const { run } = require('./project-app/window.cjs')

const name = '聚餐账本'
const marker = '周五晚餐共花费 240 元'
const model = 'agentos-local-ui-fixture'
const prompt = '晚餐共花了 240 元。做一个可调人数的人均费用计算器，并标出大家围坐的圆桌示意图。'
const fence = String.fromCharCode(96).repeat(3)
const picture = '<svg viewBox="0 0 420 124" width="420" height="124" xmlns="http://www.w3.org/2000/svg">' +
  '<circle cx="210" cy="62" r="43" fill="#e3f1ed" stroke="#327a68" stroke-width="2"/>' +
  '<g fill="#327a68">' + [[210, 7], [265, 62], [210, 117], [155, 62]]
    .map(([x,y]) => '<circle cx="' + x + '" cy="' + y + '" r="6"/>').join('') + '</g>' +
  '<text x="210" y="67" text-anchor="middle" fill="#234f44">圆桌</text></svg>'
// These inert resource-bearing elements must disappear before the frame is mounted.
const illustration = { missing: 'geometry', title: '四人围坐示意图', height: 156,
  html: picture + '<img src="asset.invalid"><a href="link.invalid"></a>' }
const answer = [
  fence + 'agent-ui',
  ...[
    { type: 'title', text: '晚餐分摊' },
    { type: 'slider', id: 'people', label: '用餐人数', min: 1, max: 12, step: 1, value: 4 },
    { type: 'metric', label: '人均费用', value: ['/', 240, 'people'], unit: ' 元', digits: 2 },
    { type: 'bars', label: '费用对比', labels: ['合计', '人均'], values: [240, ['/', 240, 'people']] },
  ].map(row => JSON.stringify(row)),
  fence, '', '内置图表无法画出圆桌与座位的位置，下面以四人为例。', '',
  fence + 'chat-html', JSON.stringify(illustration), fence,
].join('\n')

// This function is written to disk as a standalone, offline CLI. It never reads real settings.
function mockAgy() {
  const assert = require('node:assert/strict')
  const fs = require('node:fs')
  const { join } = require('node:path')
  const { randomUUID } = require('node:crypto')
  const fixture = JSON.parse(fs.readFileSync(join(__dirname, 'reply.json'), 'utf8'))
  const sessionId = randomUUID()
  const send = data => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
  if (process.argv.includes('--version')) { console.log('1.0.0-local-fixture'); return }
  assert.equal(process.argv[2], 'acp')
  let session
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line)
    const respond = result => send({ id, result })
    if (method === 'initialize') return respond({ protocolVersion: 1 })
    if (method === 'session/new') { session = params; return respond({ sessionId }) }
    if (method === 'session/prompt') {
      const text = params.prompt[0].text
      const proof = {
        model: session.model === fixture.model,
        projectDirectory: session.cwd === fixture.folder && process.cwd() === fixture.folder,
        userPrompt: text.includes(fixture.prompt),
        componentsFirst: text.includes('<generative_ui_capability>') && text.includes('agent-ui') &&
          text.indexOf('agent-ui') < text.indexOf('Only in ordinary chat'),
        chatOnly: text.includes('Only in ordinary chat') && text.includes('chat-html') && !text.includes('<runtime_workspace_fence>'),
      }
      fs.writeFileSync(join(__dirname, 'request.json'), JSON.stringify(proof), { flag: 'wx' })
      assert.equal(params.sessionId, sessionId)
      assert.ok(Object.values(proof).every(Boolean))
      const chunk = text => send({ method: 'session/update', params: {
        sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
      } })
      const split = fixture.answer.indexOf('{"type":"metric"')
      chunk(fixture.answer.slice(0, split))
      setTimeout(() => {
        chunk(fixture.answer.slice(split))
        respond({ stopReason: 'end_turn', usage: { totalTokens: 40, inputTokens: 31, outputTokens: 9 } })
      }, 100)
    } else if (id != null) respond({})
  })
}

let folder, executablePath, receipt
run(async ({ base, home, profile, write, step }) => {
  // The shell already points Electron userData, sessionData and HOME at an isolated directory.
  const temp = fs.realpathSync(base)
  const bin = join(temp, 'mock-bin')
  folder = join(temp, 'dinner')
  fs.mkdirSync(bin)
  fs.mkdirSync(join(folder, '.agentos', 'client'), { recursive: true })
  for (const key of Object.keys(process.env)) {
    if (/^(?:ANTHROPIC|OPENAI|GEMINI|GOOGLE|CODEX|CLAUDE|AGY|ANTIGRAVITY|DSH|DEEPSEEK|XDG|NVM|BUN|VOLTA|PNPM|NPM_CONFIG)_|(?:TOKEN|API_KEY|CREDENTIALS)$/i.test(key)) delete process.env[key]
  }
  process.env.PATH = bin + ':/usr/bin:/bin'
  write(join(profile, 'desktop-preferences.json'), { locale: 'zh' })
  write(join(folder, '.agentos', 'agentos.json'), { id: 'test.dinner', api: 1, name, version: '1.0.0', permissions: [] })
  fs.writeFileSync(join(folder, '.agentos', 'client', 'App.tsx'), [
    "import { Page, Section, Text } from '@agentos/ui'",
    'export default function App() {',
    '  return <Page title="' + name + '"><Section title="本周记录"><Text>' + marker + '</Text></Section></Page>',
    '}',
  ].join('\n'))
  executablePath = join(bin, 'agy')
  receipt = join(bin, 'request.json')
  const mock = join(bin, 'fixture.cjs')
  const quote = text => "'" + text.replaceAll("'", "'\\''") + "'"
  write(join(bin, 'reply.json'), { folder, model, prompt, answer })
  fs.writeFileSync(mock, '(' + mockAgy.toString() + ')()\n')
  fs.writeFileSync(executablePath, '#!/bin/sh\nexec /usr/bin/env -i ELECTRON_RUN_AS_NODE=1 HOME=' +
    quote(home) + ' ' + quote(process.execPath) + ' ' + quote(mock) + ' "$@"\n', { mode: 0o700 })
  const off = { enabled: false, executablePath: join(bin, 'not-installed'), models: [], defaultModel: '' }
  write(join(profile, 'agent-backend-settings.json'), { version: 1, backends: {
    'claude-code': off, codex: off, 'deepseek-harness': off,
    antigravity: { enabled: true, executablePath, models: [model], defaultModel: model, extraArgs: [] },
  } })
  step('Mock ACP endpoint', executablePath)
}, async ({ js, workspace, main, allow, create, project, by, click, fill, wait, expectPage,
  snap, step, output, write, dialogs, frames, pause }) => {
  const settings = await js('window.claudeChat.getBackendSettings()')
  const enabled = Object.entries(settings.backends).filter(([, config]) => config.enabled)
  assert.deepEqual(enabled.map(([id]) => id), ['antigravity'])
  assert.equal(enabled[0][1].executablePath, executablePath)
  assert.deepEqual(enabled[0][1].models, [model])
  assert.equal(enabled[0][1].installed, true)
  assert.equal(fs.realpathSync(executablePath), executablePath)
  assert.equal((await workspace())?.projects.length ?? 0, 0)
  // capturePage omits the macOS vibrancy backing. Give transparent sidebar pixels a neutral base.
  if (process.platform === 'darwin') main.setVibrancy(null)
  main.setBackgroundColor('#f4f4f4')
  main.setContentSize(1320, 960)
  allow('允许此版本', folder)
  await create(name, [folder], 'import', folder)
  await expectPage(marker, 30000)
  assert.equal(await js('!!document.querySelector("#chat-input")'), false)
  assert.equal((await workspace()).threads.length, 0)
  await project(name, by('project-new-chat'))
  await wait(() => js('document.activeElement?.id==="chat-input" && !document.querySelector(".project-app-home")'), 'focused empty chat')
  const before = await workspace()
  assert.equal(before.threads.length, 1)
  assert.equal(before.threads[0].chatState.items.length, 0)
  assert.equal(before.threads[0].chatState.cwd, folder)
  // Use the model picker's broker command without opening the account-discovery menu.
  // A fresh user thread has no stored model, even with a single installed CLI.
  const { projectId, id: threadId } = before.threads[0]
  const snapshot = await js('window.projectChat.getSnapshot(' + JSON.stringify(projectId) + ')')
  assert.equal(snapshot.ok, true)
  const picked = await js('window.projectChat.setThreadModel(' + JSON.stringify({
    projectId, threadId, routeGeneration: snapshot.value.routeGeneration,
    modelPick: { backendId: 'antigravity', providerId: 'antigravity', anthropicModel: model },
  }) + ')')
  assert.equal(picked.ok, true, picked.error?.message)
  await wait(() => js('document.querySelector("#composer-model-trigger")?.dataset.backend==="antigravity"'), 'mock backend selected')
  step('Selected fixture through the broker', model)
  await fill('#chat-input', prompt)
  await click('#btn-send')
  await wait(() => fs.existsSync(receipt), 'local ACP request')
  const proof = JSON.parse(fs.readFileSync(receipt, 'utf8'))
  step('Mock request checks', proof)
  assert.ok(Object.values(proof).every(Boolean))
  const slider = '.aui input[type=range][aria-label="用餐人数"]'
  const read = () => js('({ people: document.querySelector(".aui input")?.value, cost: document.querySelector(".aui output")?.textContent, bars: [...document.querySelectorAll(".aui-bars b")].map(x=>x.textContent) })')
  await wait(() => js('!!document.querySelector(".aui output") && !!document.querySelector("iframe.aui-illustration")'), 'agent-ui and chat-html')
  const initial = await read()
  assert.deepEqual(initial, { people: '4', cost: '60 元', bars: ['240', '60'] })
  await fill(slider, '8')
  const adjusted = await read()
  assert.deepEqual(adjusted, { people: '8', cost: '30 元', bars: ['240', '30'] })
  step('Shared cost', initial, adjusted)
  const isolated = await js("(()=>{const f=document.querySelector('iframe.aui-illustration');return f.title==='四人围坐示意图'&&f.getAttribute('sandbox')===''&&f.referrerPolicy==='no-referrer'&&f.srcdoc.includes(\"default-src 'none'\")&&!/<script|<img|href=|asset\\.invalid|link\\.invalid|onerror=/i.test(f.srcdoc)})()")
  assert.ok(isolated, 'HTML isolation / sanitization')
  assert.equal(frames().length, 1)
  // The sandbox grants no script or same-origin privileges. Inspect the sanitized
  // markup from the parent, then verify the actual painted pixels without injecting code.
  const svg = await js(`(() => {
    const f = document.querySelector('iframe.aui-illustration')
    f.scrollIntoView({ block: 'center', behavior: 'instant' })
    const markup = new DOMParser().parseFromString(f.srcdoc, 'text/html')
    return { circles: markup.querySelectorAll('svg circle').length, label: markup.querySelector('svg text')?.textContent,
      sandboxGrants: [...f.sandbox] }
  })()`)
  assert.deepEqual(svg, { circles: 5, label: '圆桌', sandboxGrants: [] })
  await pause(240)
  const bounds = await js(`(() => {
    const {x, y, width, height} = document.querySelector('iframe.aui-illustration').getBoundingClientRect()
    return {x: Math.round(x), y: Math.round(y), width: Math.floor(width), height: Math.floor(height)}
  })()`)
  const capture = await main.webContents.capturePage(bounds)
  const pixels = capture.toBitmap()
  let seats = 0, tabletop = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const blue = pixels[i], green = pixels[i + 1], red = pixels[i + 2]
    if (Math.abs(red - 50) < 12 && Math.abs(green - 122) < 12 && Math.abs(blue - 104) < 12) seats++
    if (Math.abs(red - 227) < 7 && Math.abs(green - 241) < 7 && Math.abs(blue - 237) < 7) tabletop++
  }
  fs.writeFileSync(join(output, 'illustration.png'), capture.toPNG())
  const origin = await js(`(() => {
    try { return document.querySelector('iframe.aui-illustration').contentWindow.origin }
    catch (error) { return error.name }
  })()`)
  step('Painted SVG', { seats, tabletop, origin })
  assert.ok(seats > 100 && tabletop > 1200, 'SVG must paint both its seating markers and its tabletop')
  assert.ok(['null', 'SecurityError'].includes(origin), 'The SVG must have an opaque or inaccessible origin')
  await snap('01-chat-calculator')
  await click('.aui button')
  assert.deepEqual(await read(), initial)
  await project(name)
  await expectPage(marker)
  assert.equal(await js('!!document.querySelector("#chat-input,.aui,iframe.aui-illustration")'), false)
  const after = await workspace()
  assert.equal(after.threads.length, 1)
  assert.equal(after.threads[0].id, before.threads[0].id)
  assert.equal(after.threads[0].chatState.modelPick?.backendId, 'antigravity')
  assert.equal(after.threads[0].chatState.modelPick?.anthropicModel, model)
  const messages = after.threads[0].chatState.items.filter(item => item.type === 'message')
  assert.equal(messages.filter(item => item.role === 'user' && item.content === prompt).length, 1)
  assert.ok(messages.some(item => item.role === 'assistant' && item.status === 'done' && item.content.includes('agent-ui') && item.content.includes('chat-html')))
  assert.deepEqual(dialogs.map(dialog => dialog.allow), [true])
  await snap('02-home-restored')
  write(join(output, 'chat.json'), { proof, initial, adjusted, reset: true, isolated, svg, seats, tabletop, origin, restoredHome: true, threadCount: 1 })
  step('HTML isolated, SVG visible, slider reset, original project home restored')
})
