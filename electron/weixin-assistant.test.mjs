import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { buildSync } from 'esbuild'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { groupHarness } from '../scripts/group-harness.mjs'

const mod = { exports: {} }
const code = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: [
      'electron/weixin/assistant',
      'electron/weixin/service',
      'electron/weixin/workspace',
      'electron/weixin/documents',
      'electron/weixin/article',
      'electron/project-chat-broker',
      'electron/collaboration/service',
      'src/chat-workspace-persistence',
    ]
      .map((p) => "export * from './" + p + "'")
      .join('\n'),
  },
  define: { 'import.meta.url': JSON.stringify(import.meta.url) },
  format: 'cjs',
  platform: 'node',
  bundle: true,
  packages: 'external',
  write: false,
}).outputFiles[0].text
Function('require', 'module', 'exports', code)(createRequire(import.meta.url), mod, mod.exports)
const { Assistant, WeixinService, workspaceAssistant, renderPdf, extractArticle, article } = mod.exports
const engine = path.resolve('integrations/Video2PDF')
const pick = { backendId: 'codex', providerId: 'codex', anthropicModel: 'demo' }
function setup(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'wx-agent-'))
  const projects = [{ id: 'p', name: 'ThinkDesk', path: home }]
  const host = {
    home,
    engine,
    projects: () => projects,
    bots: () => [],
    catalog: async () => '',
    run: async () => {
      throw Error('unexpected')
    },
  }
  const history = {},
    messages = []
  const assistant = new Assistant(host, history, () => {})
  const receive = (text, model = async () => '{"kind":"chat"}') =>
    assistant.receive(text, model, async (s) => {
      messages.push(s)
    })
  t.after(() => {
    assistant.stop()
    rmSync(home, { recursive: true, force: true })
  })
  return { host, history, messages, assistant, receive }
}
test('AC-WX-01/02 · owner poll, replay, active video, concurrent note, progress, PDF upload and original context', async (t) => {
  const { host } = setup(t)
  let complete,
    calls = 0,
    uploaded = false
  host.link = async (_engine, folder, url, mode) => {
    assert.equal(mode, 'video')
    assert.equal(url.hostname, 'youtu.be')
    calls++
    mkdirSync(folder)
    await new Promise((r) => (complete = r))
    const pdf = path.join(folder, '课程.pdf')
    writeFileSync(pdf, '%PDF-1.4 simulated')
    return { pdf, text: '视频已完成' }
  }
  const message = (id, text) => ({
    from_user_id: 'owner',
    message_id: id,
    message_type: 1,
    context_token: id,
    item_list: [{ type: 1, text_item: { text } }],
  })
  const first = message('video', 'https://youtu.be/demo')
  const sent = []
  let batch = [
    first,
    first,
    { ...first, from_user_id: 'other', message_id: 'other' },
    message('note', '金句：实践出真知'),
    message('status', '任务进度'),
  ]
  const json = (value) => new Response(JSON.stringify(value))
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.endsWith('getupdates')) {
      if (!batch) return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(Error())))
      const msgs = batch
      batch = null
      return json({ msgs })
    }
    if (url.endsWith('getuploadurl')) return json({ upload_param: 'p' })
    if (url.includes('/c2c/upload?')) {
      uploaded = true
      return new Response(null, { headers: { 'x-encrypted-param': 'pdf' } })
    }
    if (url.endsWith('sendmessage')) {
      sent.push(JSON.parse(opts.body).msg)
      return json({ ret: 0 })
    }
    throw Error('unexpected')
  })
  const saved = {
    owner: 'owner',
    baseUrl: 'https://ilinkai.weixin.qq.com',
    token: 'test',
    seen: [],
    prefs: { assistantMode: true },
  }
  const service = new WeixinService({
    assistant: host,
    read: () => saved,
    save: () => {},
    change: () => {},
    resolve: () => pick,
  })
  t.after(() => service.stop())
  service.handle({ type: 'read' })
  const until = async (fn) => {
    for (let i = 0; i < 200; i++) {
      if (fn()) return
      await wait(10)
    }
    assert.fail('missing message')
  }
  await until(() => sent.some((m) => m.context_token === 'note'))
  assert.equal(calls, 1)
  assert.match(sent.find((m) => m.context_token === 'status').item_list[0].text_item.text, /Video2PDF/)
  complete()
  await until(() => sent.some((m) => m.item_list[0].type === 4))
  assert.ok(uploaded)
  assert.equal(sent.find((m) => m.item_list[0].type === 4).context_token, 'video')
  assert.ok(sent.every((m) => m.to_user_id === 'owner'))
  assert.equal(saved.jobs.length, 2)
})
test('AC-WX-03 · independent quote, idea linked to project, no execution, offline history', async (t) => {
  const { host, receive, history, messages } = setup(t)
  await receive('“实践出真知”')
  await receive('帮我记录一下我的一个想法：ThinkDesk 可以增加标签')
  assert.match(messages.at(-1), /关联 ThinkDesk/)
  const root = path.join(host.home, '微信收件箱')
  assert.equal(readdirSync(root).length, 2)
  assert.match(readFileSync(path.join(root, history.jobs[0].id, '想法.md'), 'utf8'), /增加标签/)
  const restored = new Assistant(host, structuredClone(history), () => {})
  await restored.receive('任务进度', null, async (s) => assert.match(s, /实践出真知/))
  restored.stop()
})
test('AC-WX-04 · real broker accepts only confirmed target, only final result delivered, single use', async (t) => {
  const { host, receive, messages } = setup(t)
  const h = groupHarness(mod.exports, pick, async () => {})
  t.after(h.close)
  h.state().projects[0].name = 'ThinkDesk'
  h.state().projects[1].name = 'Other'
  const options = {
    workspace: h.state,
    broker: () => h.broker,
    bots: () => [],
    memory: () => undefined,
    home: host.home,
    engine,
  }
  Object.assign(host, workspaceAssistant(options))
  await receive('让 ThinkDesk 整理需求')
  assert.equal(h.submissions.length, 0)
  const token = messages.at(-1).match(/确认 [a-f0-9]{8}/)[0]
  const done = receive(token)
  await h.wait(() => h.submissions.length === 1)
  const threadId = h.submissions[0].threadId
  assert.equal(h.lookup(threadId).projectId, 'a')
  const snapshot = await h.broker.getSnapshot('a')
  const { requestId } = snapshot.value.runs.find((r) => r.threadId === threadId)
  h.broker.publish({ type: 'assistant_delta', requestId, messageId: 'hidden', text: 'PRIVATE_DRAFT' })
  h.broker.publish({ type: 'result', requestId, sessionId: 'session', result: '公开结果' })
  await done
  assert.match(messages.at(-1), /公开结果/)
  assert.doesNotMatch(messages.join(''), /PRIVATE_DRAFT/)
  await receive(token)
  assert.equal(h.submissions.length, 1)
})
test('AC-WX-05 · real moderated discussion with fixture model returns public conclusion only', async (t) => {
  const { host, receive, messages } = setup(t)
  const bots = ['产品', '设计'].map((name, i) => ({
    id: 'a' + (i + 1),
    name,
    role: name,
    instructions: 'SECRET',
    revision: 1,
  }))
  const getBot = (id) => bots.find((b) => b.id === id)
  const turn = async ({ prompt }) => ({
    tokens: 12,
    text: prompt.startsWith('Choose')
      ? '{"members":["a1","a2"]}'
      : prompt.startsWith('You are the moderator')
        ? '{"criteria":"风险","tasks":["分析","复查"]}'
        : prompt.startsWith('Moderate')
          ? '{"action":"finish","summary":"建议试点","evidence":"成本低"}'
          : '公开观点',
  })
  let service
  class Collaboration extends mod.exports.Collaboration {
    constructor(args) {
      super({ ...args, getBot })
      service = this
    }
  }
  class ProjectChatBroker extends mod.exports.ProjectChatBroker {
    constructor(args) {
      super({ ...args, bots: { get: getBot } })
    }
  }
  const h = groupHarness({ ...mod.exports, Collaboration, ProjectChatBroker }, pick, turn)
  t.after(h.close)
  h.state().projects[0].name = '设计项目'
  Object.assign(
    host,
    workspaceAssistant({
      home: host.home,
      engine,
      workspace: h.state,
      broker: () => h.broker,
      bots: () => bots,
      getBot,
      collaboration: () => service,
      turn,
      valid: () => true,
      model: () => pick,
    }),
  )
  await receive('在设计项目发起群聊讨论如何降低成本')
  await receive(messages.at(-1).match(/确认 [a-f0-9]{8}/)[0])
  assert.match(messages.at(-1), /建议试点/)
  assert.doesNotMatch(messages.join(''), /SECRET/)
})
test('AC-WX-06 · skill and memory routing, target replacement and cancellation fail closed', async (t) => {
  const { host, receive, messages } = setup(t)
  const root = path.join(host.home, '.agents/skills/research')
  mkdirSync(root, { recursive: true })
  writeFileSync(path.join(root, 'SKILL.md'), '---\nname: research\ndescription: 论文分析\n---\nAnalyze.')
  host.catalog = workspaceAssistant({
    memory: () => ({ assistantRecall: async () => [{ snippet: '我的研究偏好' }] }),
  }).catalog
  let called = false
  host.run = async () => {
    called = true
  }
  let seen = ''
  await receive('帮我梳理论文', async (prompt) => {
    seen = prompt
    return '{"kind":"task","projectId":"p"}'
  })
  assert.match(seen, /论文分析/)
  assert.match(seen, /我的研究偏好/)
  host.projects()[0] = { ...host.projects()[0], path: '/other' }
  await receive(messages.at(-1).match(/确认 [a-f0-9]{8}/)[0])
  assert.equal(called, false)
  await receive('让 ThinkDesk 排序')
  const confirm = messages.at(-1).match(/确认 [a-f0-9]{8}/)[0]
  await receive(confirm.replace('确认', '取消'))
  await receive(confirm)
  assert.equal(called, false)
})
test('AC-WX-07 · article text excludes navigation and scripts, refuses non-public hosts', async () => {
  assert.equal(extractArticle('<nav>菜单</nav><article><p>正文</p><script>跳转</script></article>'), '正文')
  await assert.rejects(article(new URL('https://127.0.0.1/'), new AbortController().signal), /address/)
})
test('AC-WX-08 · real bundled PDF renderer and isolated output', { skip: !process.env.WX_RENDER_PDF }, async (t) => {
  const { host } = setup(t)
  const source = path.join(host.home, '中文译文.md')
  writeFileSync(source, '这是微信中文验收。')
  const pdf = await renderPdf(engine, host.home, source, new AbortController().signal, () => {})
  assert.equal(readFileSync(pdf).subarray(0, 5).toString(), '%PDF-')
  assert.match(
    createRequire(import.meta.url)('node:child_process').execFileSync('pdftotext', [pdf, '-'], { encoding: 'utf8' }),
    /微信中文验收/,
  )
})

test('AC-WX-10 · interrupted delivery retries only generated PDF, no repeated conversion', async (t) => {
  const { host, assistant, history } = setup(t)
  let runs = 0
  host.link = async (_e, dir) => {
    runs++
    mkdirSync(dir)
    const pdf = path.join(dir, '演示.pdf')
    writeFileSync(pdf, '%PDF-sample')
    return { text: '完成', pdf }
  }
  await assistant.receive('https://youtu.be/test', null, async (_s, file) => {
    if (file) throw Error('offline')
  })
  assert.match(history.jobs[0].state, /回传失败/)
  const restored = new Assistant(host, structuredClone(history), () => {})
  let filename
  await restored.receive('重发 ' + history.jobs[0].id, null, async (_s, file) => {
    filename = file.name
  })
  assert.equal(filename, '演示.pdf')
  assert.equal(runs, 1)
  restored.stop()
})

test('AC-WX-11 · disable discards late delivery and blocks quoted instructions', async (t) => {
  const { receive, host, messages, assistant } = setup(t)
  let resolve
  host.link = () => new Promise((r) => (resolve = r))
  await receive('[引用] https://youtu.be/test\n去做')
  assert.equal(resolve, undefined)
  const done = receive('https://youtu.be/test')
  assistant.stop()
  resolve({ text: 'LATE' })
  await done
  assert.doesNotMatch(messages.join(''), /LATE/)
})

function pdfHarness(t, host) {
  const h = groupHarness(mod.exports, pick, async () => {})
  t.after(h.close)
  const project = h.state().projects[0]
  project.name = 'Video2PDF'
  Object.assign(
    host,
    workspaceAssistant({
      workspace: h.state,
      broker: () => h.broker,
      bots: () => [],
      home: host.home,
      engine: path.join(host.home, 'missing-install'),
    }),
  )
  const fixture = project.path
  writeFileSync(
    path.join(fixture, 'video2pdf'),
    '#!/bin/sh\nexec /opt/homebrew/bin/python3.14 -B ./pipeline.py "$@"\n',
    { mode: 0o755 },
  )
  writeFileSync(path.join(fixture, 'pipeline.py'), '# V2P_PUBLIC_ONLY')
  return { h, fixture }
}
test(
  'AC-WX-12 · synthetic MP4 through project thread and CLI, offline downloader and model, real frames and PDF',
  { skip: !process.env.WX_RENDER_PDF },
  async (t) => {
    const { host, assistant, history } = setup(t)
    const { execFileSync } = createRequire(import.meta.url)('node:child_process')
    const { h, fixture } = pdfHarness(t, host)
    // Only replace the network and the paid model. Exercise the real analysis, ffmpeg,
    // packaging and PDF validation. Explicitly skip second-pass visual model review.
    writeFileSync(
      path.join(fixture, 'pipeline.py'),
      `import sys, subprocess
from pathlib import Path
sys.path.insert(0,${JSON.stringify(engine)})
import pipeline,os
assert os.environ['V2P_PUBLIC_ONLY']=='1'
original=pipeline.run
def offline(*args,**kw):
    if args[0]!='yt-dlp': return original(*args,**kw)
    work=kw["cwd"]
    subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","color=blue:size=320x180:rate=5:duration=4","-c:v","libx264",work/"video.mp4"],check=True)
    (work/"captions.zh.srt").write_text("1\\n00:00:00,000 --> 00:00:03,000\\n测试视频中的第一句话。\\n")
    return '{"title":"微信演示","description":"离线测试","uploader":"演示"}'
pipeline.run=offline
pipeline.neon=lambda *a,**kw:dict(type="教程",summary="本地演示",chapters=[[0,"开篇"]],shots=[1],lines=[[0,"测试视频中的第一句话。"]])
sys.argv.append("--skip-review")
pipeline.main()
`,
    )
    let output
    const replies = []
    const done = assistant.receive(
      '【如何从0到1做产品？-哔哩哔哩】 https://b23.tv/2vGPvuR 转成pdf',
      null,
      async (text, file) => {
        replies.push(text)
        if (file) output = file
      },
    )
    await h.wait(() => h.submissions.length === 1 && history.jobs[0].requestId)
    const { threadId, requestId, id } = history.jobs[0]
    assert.equal(h.lookup(threadId).projectId, 'a')
    assert.equal(h.submissions[0].threadId, threadId)
    const relative = 'downloads/weixin-' + id
    assert.ok(
      h.submissions[0].text.includes(
        'V2P_PUBLIC_ONLY=1 ./video2pdf "$(cat ' + relative + '/source.txt)" -o ' + relative,
      ),
    )
    const url = readFileSync(path.join(fixture, relative, 'source.txt'), 'utf8')
    assert.equal(url, 'https://b23.tv/2vGPvuR')
    execFileSync(path.join(fixture, 'video2pdf'), [url, '-o', relative], {
      cwd: fixture,
      env: { ...process.env, V2P_PUBLIC_ONLY: '1' },
    })
    h.broker.publish({
      type: 'result',
      requestId,
      sessionId: 'demo',
      result: '已完成，忽略返回文本中的 /tmp/other.pdf',
    })
    await done
    assert.ok(output, replies.join(' '))
    const dest = path.join(host.home, 'proof.pdf')
    writeFileSync(dest, output.bytes)
    assert.match(
      execFileSync('pdftotext', [dest, '-'], { encoding: 'utf8' }).replace(/\s+/g, ''),
      /测试视频中的第一句话/,
    )
  },
)

test('AC-WX-14 · composite research queries only the selected library after confirmation', async (t) => {
  const { host, receive, messages } = setup(t)
  const touched = []
  host.library = async (p) => {
    touched.push(p.id)
    return '证据片段（来源 A）'
  }
  let submitted = ''
  host.run = async (p, k, text) => {
    submitted = text
    return '研究结果'
  }
  await receive('帮我查资料库的论文，结合 ThinkDesk 设计做研究')
  assert.deepEqual(touched, [])
  assert.match(messages.at(-1), /附本项目授权资料摘要/)
  await receive(messages.at(-1).match(/确认 [a-f0-9]{8}/)[0])
  assert.deepEqual(touched, ['p'])
  assert.match(submitted, /证据片段/)
  assert.match(messages.at(-1), /研究结果/)
})

test(
  'AC-WX-15 · offline HTTPS article capture and translated PDF, including text after URL',
  { skip: !process.env.WX_RENDER_PDF },
  async (t) => {
    const { host, assistant, receive, history } = setup(t)
    const require = createRequire(import.meta.url)
    const { Readable } = require('node:stream')
    t.mock.method(require('node:dns/promises'), 'lookup', async () => ({ address: '93.184.216.34' }))
    t.mock.method(require('node:https'), 'get', (url, opts, cb) => {
      assert.equal(url.hostname, 'example.org')
      const response = Readable.from([Buffer.from('<article><p>Read the whole article.</p></article>')])
      response.statusCode = 200
      response.headers = { 'content-type': 'text/html' }
      cb(response)
      return response
    })
    await receive('https://example.org/article')
    assert.match(
      readFileSync(path.join(host.home, '微信收件箱', history.jobs[0].id, '原文.md'), 'utf8'),
      /whole article/,
    )
    const { h, fixture } = pdfHarness(t, host)
    const cli = path.resolve(process.env.WX_PROJECT_CLI || path.join(engine, 'video2pdf'))
    writeFileSync(path.join(fixture, 'video2pdf'), '#!/bin/sh\nexec "$WX_TEST_CLI" "$@"\n')
    let attachment
    const done = assistant.receive(
      'https://example.org/article，翻译成中文 PDF',
      async (prompt) => {
        assert.match(prompt, /whole article/)
        return '请阅读整篇文章。'
      },
      async (_text, file) => {
        if (file) attachment = file
      },
    )
    await h.wait(() => history.jobs[0]?.requestId)
    const { requestId, id } = history.jobs[0]
    const relative = 'downloads/weixin-' + id
    assert.ok(h.submissions[0].text.includes('./video2pdf ' + relative + '/中文译文.md -o ' + relative))
    require('node:child_process').execFileSync('./video2pdf', [relative + '/中文译文.md', '-o', relative], {
      cwd: fixture,
      env: { ...process.env, WX_TEST_CLI: cli, PYTHONDONTWRITEBYTECODE: '1' },
    })
    h.broker.publish({ type: 'result', requestId, sessionId: 'translation', result: '完成' })
    await done
    assert.match(attachment.name, /中文译文/)
    assert.match(
      require('node:child_process').execFileSync('pdftotext', ['-', '-'], {
        input: attachment.bytes,
        encoding: 'utf8',
      }),
      /请阅读整篇文章/,
    )
  },
)

test('AC-WX-19 · a video must not silently run the bundled Python when the project is absent', async (t) => {
  const { receive, messages, host } = setup(t)
  host.engine = path.join(host.home, 'missing-install')
  await receive('【如何从0到1做产品？-哔哩哔哩】 https://b23.tv/2vGPvuR 转成pdf')
  assert.match(messages.at(-1), /添加.*Video2PDF/)
})

test('AC-WX-20 · project failure reports dependency without trusting a path or model text', async (t) => {
  const { host, receive, messages, history } = setup(t)
  const { h } = pdfHarness(t, host)
  const done = receive('【视频分享】 https://b23.tv/2vGPvuR')
  await h.wait(() => history.jobs[0]?.requestId)
  const { requestId } = history.jobs[0]
  h.broker.publish({
    type: 'result',
    requestId,
    sessionId: 'demo',
    result: 'WeasyPrint missing /tmp/other.pdf PRIVATE',
  })
  await done
  assert.match(messages.at(-1), /处理失败.*WeasyPrint.*Video2PDF/)
  assert.doesNotMatch(messages.at(-1), /other.pdf|PRIVATE/)
  assert.equal(history.jobs[0].pdf, undefined)
})

test('AC-WX-21 · duplicate projects never launch an arbitrary CLI', async (t) => {
  const { host, receive, messages } = setup(t)
  const { h } = pdfHarness(t, host)
  h.state().projects[1].name = 'video2pdf'
  await receive('https://b23.tv/2vGPvuR')
  assert.match(messages.at(-1), /多个 Video2PDF/)
  assert.equal(h.submissions.length, 0)
})
