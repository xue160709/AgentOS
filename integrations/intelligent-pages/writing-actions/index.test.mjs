import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './index'; export { createWritingService } from '../writing-service'; export { ActionError } from './config'",
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
})
const { createWritingActions, takePublishingConfig, createWritingService, ActionError } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

const sha = input => createHash('sha256').update(input).digest('hex')
const ref = article => ({ id: sha('article\0' + article.path), revision: sha(article.text) })
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const data = 'data:image/png;base64,' + png
const account = { id: 'demo', name: '示例号', appId: 'wxDemo', appSecret: 'SECRET-DO-NOT-RETURN', thumbMediaId: 'coverID' }
const hosted = { id: 'staging', name: '示例服务', serviceUrl: 'https://draft.example.invalid/reader', token: 'SECRET-SERVICE' }
const website = { repository: 'sample/website', branch: 'preview/pages', token: 'SECRET-GITHUB' }
const raw = { accounts: [account, hosted], website }
const parse = input => takePublishingConfig({ AGENTOS_WRITING_PUBLISHING_JSON: JSON.stringify(input) })
const response = object => new Response(JSON.stringify(object))
const head = 'a'.repeat(40)
const commit = 'b'.repeat(40)
const snapshot = (overrides = {}) => response({ data: { repository: { nameWithOwner: website.repository,
  ref: { target: { oid: head } }, item0: null, item1: null, ...overrides } } })
const receipt = () => response({ data: { createCommitOnBranch: { commit: {
  oid: commit, url: 'https://github.com/' + website.repository + '/commit/' + commit,
} } } })

function fixture(t, overrides = {}) {
  const article = { path: '/fixtures/drafts/文章.md', text: '# 文章\n\n示例正文。', readonly: false, ...overrides.article }
  const doc = ref(article)
  const confirmation = []
  const outgoing = []
  const config = {
    directory: '/fixtures/settings', check() {}, publishing: parse(raw),
    confirm: async (title, detail) => { confirmation.push({ title, detail }); return true },
    resolveArticle: async () => article,
    send: async (url, init) => { outgoing.push([url, init]); throw Error('Unexpected fixture request') },
    ...overrides,
  }
  const action = createWritingActions(config)
  t.after(() => action.dispose())
  const draft = { ...doc, account: account.id, outro: false, title: '文章', html: '<article><p>示例正文。</p></article>' }
  return { action, doc, confirmation, outgoing, article, draft, call: (method, ...args) => action.call(method, args) }
}

test('configuration is opt-in, scrubbed before child startup, and only public labels cross the bridge', async t => {
  const env = { AGENTOS_WRITING_PUBLISHING_JSON: JSON.stringify(raw), OTHER: 'untouched' }
  const publishing = takePublishingConfig(env)
  assert.deepEqual(env, { OTHER: 'untouched' })
  const { call } = fixture(t, { publishing })
  const capabilities = await call('capabilities')
  assert.deepEqual(capabilities.accounts, [{ id: 'demo', name: '示例号' }, { id: 'staging', name: '示例服务' }])
  assert.deepEqual(capabilities.categories, ['AI', 'AI Coding', 'HCI', '反思', '开源'])
  assert.match(capabilities.website, /sample\/website · preview\/pages/)
  assert.equal(capabilities.illustration, false)
  assert.doesNotMatch(JSON.stringify(capabilities), /SECRET|wxDemo|example\.invalid/)
  const blank = fixture(t, { publishing: takePublishingConfig({}) })
  assert.deepEqual((await blank.call('capabilities')).accounts, [])
  await assert.rejects(blank.call('draft', blank.draft), /配置/)
  await assert.rejects(blank.call('publish', blank.doc, 'AI'), /配置/)
  await assert.rejects(blank.call('illustrate', blank.doc, ''), /配图服务/)
  assert.equal(blank.outgoing.length, 0)
  for (const bad of [
    { accounts: [account, account] },
    { accounts: [{ ...hosted, serviceUrl: 'http://insecure.example.invalid' }] },
    { accounts: [{ ...hosted, serviceUrl: 'https://127.0.0.1/draft' }] },
    { accounts: [{ ...hosted, serviceUrl: 'https://newagentos.example.invalid/draft' }] },
    { accounts: [{ ...hosted, serviceUrl: 'https://a:b@secret.example.invalid' }] },
    { website: { ...website, repository: 'sample/newAgentOS' } },
    { website: { ...website, branch: '../main' } },
    { website: { ...website, repository: '/tmp/project' } },
  ]) {
    const result = parse(bad)
    assert.match(result.error, /配置无效/)
    assert.doesNotMatch(JSON.stringify(result), /SECRET|example\.invalid/)
  }
})

test('no outgoing calls on refusal, stale revision, protected sources, read-only files, or invalid destination', async t => {
  const denied = fixture(t, { confirm: async () => false })
  await assert.rejects(denied.call('draft', denied.draft), /取消/)
  await assert.rejects(denied.call('publish', denied.doc, 'AI Coding'), /取消/)
  await assert.rejects(denied.call('publish', denied.doc, '../unsafe'), /分类/)
  await assert.rejects(denied.call('publish', { ...denied.doc, revision: sha('stale') }, 'AI'), /版本/)
  await assert.rejects(denied.call('draft', { ...denied.draft, account: '../unsafe' }), /配置/)
  await assert.rejects(denied.call('arbitrary', { script: 'example' }), /不支持/)
  assert.equal(denied.outgoing.length, 0)
  const stale = fixture(t, { confirm: async () => { stale.article.text = '已改变'; return true } })
  await assert.rejects(stale.call('draft', stale.draft), /版本/)
  assert.equal(stale.outgoing.length, 0)
  for (const article of [{ readonly: true }, { path: '/fixtures/NewAgentOS/drafts/example.md' }, { path: '/fixtures/NEWAGE~1/example.md' }]) {
    // Only a string returned by the fixture resolver. No filesystem calls to these paths.
    const item = fixture(t, { article })
    await assert.rejects(item.call('draft', item.draft), /本地稿件/)
    await assert.rejects(item.call('publish', item.doc, 'HCI'), /本地稿件/)
    assert.equal(item.confirmation.length, 0)
    assert.equal(item.outgoing.length, 0)
  }
})

test('direct WeChat draft confirms exact identity, uploads only prepared images, deduplicates and requires receipt', async t => {
  const sent = []
  const replies = [{ access_token: 'private-token' }, { media_id: 'coverID' },
    { url: 'http://mmbiz.qpic.cn/item' }, { media_id: 'draftID' }]
  const { call, draft, confirmation } = fixture(t, {
    send: async (url, init) => { sent.push({ url, init, confirmed: confirmation.length }); return response(replies.shift()) },
  })
  const input = { ...draft, cover: data, html: '<article><p style="color: #000;">示例正文。</p><img src="' + data + '"><img src="' + data + '"></article>' }
  assert.equal(await call('draft', input), 'draftID')
  assert.equal(await call('draft', input), 'draftID')
  assert.equal(confirmation.length, 1)
  assert.match(confirmation[0].detail, /示例号.*api\.weixin\.qq\.com.*wxDemo/)
  assert.match(confirmation[0].detail, /永久素材库/)
  assert.match(confirmation[0].detail, /示例正文。/)
  assert.doesNotMatch(confirmation[0].detail, /SECRET|private-token/)
  assert.ok(sent.every(item => item.confirmed === 1 && item.init.redirect === 'error' && item.url.origin === 'https://api.weixin.qq.com'))
  assert.deepEqual(sent.map(item => item.url.pathname), [
    '/cgi-bin/token', '/cgi-bin/material/add_material', '/cgi-bin/media/uploadimg', '/cgi-bin/draft/add',
  ])
  const payload = JSON.parse(sent.at(-1).init.body).articles[0]
  assert.equal(payload.thumb_media_id, 'coverID')
  assert.equal(payload.content.match(/https:\/\/mmbiz\.qpic\.cn\/item/g).length, 2)
  assert.doesNotMatch(payload.content, /base64/)
})

test('hosted service receives the original gzip package and missing or malformed receipts never succeed', async t => {
  const sent = []
  const { call, draft, confirmation } = fixture(t, {
    send: async (url, init) => { sent.push({ url, init }); return response({ mediaId: 'packedID' }) },
  })
  const input = { ...draft, account: hosted.id, cover: data, html: '<article>示例正文。<img src="' + data + '"></article>' }
  assert.equal(await call('draft', input), 'packedID')
  assert.equal(sent[0].url.href, hosted.serviceUrl + '/api/wechat/draft')
  assert.ok(confirmation[0].detail.includes(sent[0].url.href))
  const packed = JSON.parse(gunzipSync(sent[0].init.body))
  assert.equal(packed.wechatAccount, hosted.id)
  assert.equal(packed.bodyImages[0].dataBase64, png)
  assert.equal(packed.coverImage.dataBase64, png)
  assert.match(packed.html, /wechat-pack:\/\/body\/0/)
  for (const send of [
    async () => response({ message: 'SECRET' }),
    async () => response({ ok: false, mediaId: 'fake' }),
    async () => response({ errcode: 1, mediaId: 'fake' }),
    async () => response({ mediaId: hosted.token }),
    async () => new Response('SECRET', { status: 302 }),
    async () => { throw Error('SECRET') },
  ]) {
    const error = fixture(t, { send })
    await assert.rejects(error.call('draft', input), e => !/SECRET/.test(e.message))
  }
})

test('draft refuses active content, external image endpoints, malformed media and controls before asking', async t => {
  const { call, draft, outgoing, confirmation } = fixture(t)
  for (const html of ['<script>bad</script>', '<img src=x onerror=x>', '<img src="file:///bad">', '<img src="https://other.invalid/p">',
    '<img src="data:image/png;base64,YQ==">', '<p style="background:url(https://other.invalid)">a</p>', '<a href="javascript:bad">a</a>']) {
    await assert.rejects(call('draft', { ...draft, html }))
  }
  assert.equal(confirmation.length, 0)
  assert.equal(outgoing.length, 0)
})

test('a synthetic writing-library article and image become one expected-head GitHub change', async t => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'writing-actions-')))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const root = join(temp, 'drafts')
  await mkdir(root)
  const article = { path: join(root, '[202602030405]文章.md'), text: '# 文章\n\n示例正文。\n\n![封面](cover.png)', readonly: false }
  await writeFile(article.path, article.text)
  await writeFile(join(root, 'cover.png'), Buffer.from(png, 'base64'))
  const library = createWritingService({
    folders: [{ id: 'folder', primary: true, path: root, name: '模拟稿件' }],
    directory: join(temp, 'internal'), check() {}, confirm: async () => false,
  })
  t.after(() => library.dispose())
  const sent = []
  const { call, doc, confirmation } = fixture(t, {
    article, resolveArticle: library.resolveArticle, resolveImage: library.resolveImage,
    send: async (url, init) => {
      sent.push({ url, init, confirmed: confirmation.length })
      return sent.length === 1 ? snapshot() : receipt()
    },
  })
  const result = await call('publish', doc, 'AI Coding')
  assert.equal(result.commit, commit)
  assert.equal(result.fileName, '[202602030405]文章.md')
  assert.equal(confirmation.length, 1)
  assert.match(confirmation[0].detail, /github\.com\/sample\/website · preview\/pages/)
  assert.match(confirmation[0].detail, /示例正文。/)
  assert.doesNotMatch(confirmation[0].detail, /SECRET/)
  assert.ok(sent.every(item => item.confirmed && item.url.href === 'https://api.github.com/graphql' && item.init.redirect === 'error'))
  const { input } = JSON.parse(sent[1].init.body).variables
  assert.equal(input.expectedHeadOid, head)
  assert.deepEqual(input.branch, { repositoryNameWithOwner: website.repository, branchName: website.branch })
  const [image, markdown] = input.fileChanges.additions
  assert.equal(image.contents, png)
  assert.match(image.path, /^public\/attachments\/[0-9a-f]+\.png$/)
  assert.equal(markdown.path, 'public/blogs/AI Coding/[202602030405]文章.md')
  const output = Buffer.from(markdown.contents, 'base64').toString()
  assert.match(output, /date: 2026-02-03T04:05:00/)
  assert.ok(output.includes('../../' + image.path.slice('public/'.length)))
})

test('website refuses unapproved replacements, renamed repositories and stale content before mutation', async t => {
  for (const variant of ['refused', 'moved', 'stale', 'same']) {
    const sent = []
    const auth = []
    const item = fixture(t, {
      confirm: async (title, detail) => { auth.push({ title, detail }); return auth.length === 1 },
      send: async (url, init) => {
        sent.push({ url, init })
        if (variant === 'moved') return snapshot({ nameWithOwner: 'example/renamed' })
        if (variant === 'stale') { item.article.text = 'modified'; return snapshot() }
        if (variant === 'same') {
          const bytes = Buffer.from(auth[0].detail.split('\n\n---\n').pop())
          const payload = Buffer.concat([Buffer.from('---\n'), bytes])
          const oid = createHash('sha1').update('blob ' + payload.length + '\0').update(payload).digest('hex')
          return snapshot({ item0: { __typename: 'Blob', oid } })
        }
        return snapshot({ item0: { __typename: 'Blob', oid: head } })
      },
    })
    await assert.rejects(item.call('publish', item.doc, 'AI'), ({message}) =>
      ({ refused: /取消/, moved: /迁移/, stale: /变化/, same: /没有变化/ })[variant].test(message))
    assert.equal(sent.length, 1)
    assert.equal(auth.length, variant === 'refused' ? 2 : 1)
  }
  for (const value of [
    { errors: [{ message: 'SECRET-GITHUB' }] },
    { data: { createCommitOnBranch: { commit: null } } },
    { data: { createCommitOnBranch: { commit: { oid: commit, url: 'https://other.invalid' } } } },
  ]) {
    let count = 0
    const item = fixture(t, { send: async () => ++count === 1 ? snapshot() : response(value) })
    await assert.rejects(item.call('publish', item.doc, 'AI'), e => !e.message.includes('SECRET'))
    assert.equal(count, 2)
  }
})

test('website refuses untrusted paths and executable markup without touching other folders or network', async t => {
  let loads = 0
  for (const text of ['![image](../outside.png)', '![image](%2fprivate/test.png)', '![image](file:///example)',
    '![image](../newagentos/file.png)', '<script>example()</script>']) {
    const item = fixture(t, { article: { text }, resolveImage: async () => { loads++; throw Error('unexpected image request') } })
    await assert.rejects(item.call('publish', item.doc, 'AI'))
    assert.equal(item.outgoing.length, 0)
    assert.equal(item.confirmation.length, 0)
  }
  assert.equal(loads, 0)
})

const job = { projectId: 'example', threadId: 'synthetic', requestId: 'job', phase: 'submitting' }

test('illustration shows target and content, authorizes once, and only polls a job it started', async t => {
  const calls = []
  const item = fixture(t, {
    modelLabel: () => 'Example tool · fixture-model',
    illustrate: async (input, signal) => { calls.push({ input, signal }); return job },
    progress: async previous => ({ ...previous, phase: calls.length === 1 ? 'running' : 'succeeded' }),
  })
  assert.equal(await item.call('progress', item.doc.id), null)
  assert.equal(await item.call('illustrate', item.doc, '生成一张图').then(x => x.phase), 'submitting')
  assert.equal(item.confirmation.length, 1)
  assert.match(item.confirmation[0].detail, /fixture-model/)
  assert.match(item.confirmation[0].detail, /生成一张图/)
  assert.match(item.confirmation[0].detail, /示例正文。/)
  assert.equal(calls[0].input.path, item.article.path)
  assert.equal(calls[0].input.revision, item.doc.revision)
  const running = await item.call('illustrate', item.doc, 'do not submit twice')
  assert.equal(running.phase, 'running')
  assert.equal(calls.length, 1)
  assert.equal(await item.call('progress', sha('unrelated')), null)
  calls.push('phase-advance')
  assert.equal((await item.call('progress', item.doc.id)).phase, 'succeeded')
  item.action.dispose()
  assert.equal(calls[0].signal.aborted, true)
  await assert.rejects(item.call('progress', item.doc.id), /关闭/)
})

test('approval can be cancelled, cannot outlive the page, and model or job identity changes fail closed', async t => {
  let runs = 0
  const options = {
    modelLabel: () => 'fixture',
    illustrate: async () => { runs++; return job },
    progress: async previous => ({ ...previous, requestId: 'wrong' }),
  }
  const denied = fixture(t, { ...options, confirm: async () => false })
  await assert.rejects(denied.call('illustrate', denied.doc, ''), /取消/)
  const closed = fixture(t, { ...options, confirm: async () => { closed.action.dispose(); return true } })
  await assert.rejects(closed.call('illustrate', closed.doc, ''), /关闭/)
  let model = 'first'
  const changed = fixture(t, { ...options, modelLabel: () => model, confirm: async () => { model = 'second'; return true } })
  await assert.rejects(changed.call('illustrate', changed.doc, ''), /模型已变化/)
  const unavailable = fixture(t, { ...options, modelLabel: () => { throw new ActionError('需要设置模型。') } })
  assert.equal((await unavailable.call('capabilities')).illustration, false)
  await assert.rejects(unavailable.call('illustrate', unavailable.doc, ''), /需要设置模型/)
  assert.equal(runs, 0)
  const other = fixture(t, options)
  await other.call('illustrate', other.doc, '')
  await assert.rejects(other.call('progress', other.doc.id), /任务状态/)
  assert.equal(runs, 1)
})

test('closing the page aborts pending transfers, blocks follow-up uploads, and stale confirmations cannot send', async t => {
  let signal
  let count = 0
  let resolveToken
  const pending = new Promise(resolve => { resolveToken = resolve })
  let notify
  const sent = new Promise(resolve => { notify = resolve })
  const item = fixture(t, { send: async (_, init) => {
    count++
    signal = init.signal
    notify()
    return pending
  } })
  const result = item.call('draft', item.draft)
  await sent
  await assert.rejects(item.call('publish', item.doc, 'AI'), /等待/)
  item.action.dispose()
  assert.equal(signal.aborted, true)
  resolveToken(response({ access_token: 'discard' }))
  await assert.rejects(result, /关闭|不可用/)
  assert.equal(count, 1)
  const late = fixture(t, { confirm: async () => { late.action.dispose(); return true } })
  await assert.rejects(late.call('publish', late.doc, '反思'), /关闭/)
  assert.equal(late.outgoing.length, 0)
})

test('website remaps only genuine image destinations and preserves code examples, titles and references', async t => {
  const block = ['~~~markdown', '![图](cover.png "题注")', '~~~'].join('\n')
  const inline = '![图](cover.png "题注")'
  const text = ['# 文章', block, inline, '![引用][figure]', '[figure]: cover.png "引用题注"', '![外链](https://cdn.example.invalid/p.png)'].join('\n\n')
  let count = 0
  let images = 0
  let output = ''
  const item = fixture(t, {
    article: { text },
    resolveImage: async (_, source) => {
      images++
      return { file: '/fixtures/drafts/' + source, bytes: Buffer.from(png, 'base64') }
    },
    send: async (_, init) => {
      if (++count === 1) return snapshot()
      const { additions } = JSON.parse(init.body).variables.input.fileChanges
      output = Buffer.from(additions.at(-1).contents, 'base64').toString()
      return receipt()
    },
  })
  await item.call('publish', item.doc, 'HCI')
  assert.equal(count, 2)
  assert.equal(images, 1)
  assert.ok(output.includes(block))
  assert.match(output, /!\[图\]\(\.\.\/\.\.\/attachments\/\w+\.png "题注"\)/)
  assert.match(output, /\[figure\]: \.\.\/\.\.\/attachments\/\w+\.png "引用题注"/)
  assert.ok(output.includes('![外链](https://cdn.example.invalid/p.png)'))
})

test('direct API errors and untrusted upload URLs never trigger final draft submission or expose secrets', async t => {
  for (const fake of [
    { errcode: 40013, errmsg: 'SECRET-TOKEN', access_token: 'bad' },
    { url: 'https://not-wechat.invalid/photo' },
    { media_id: 'SECRET', redirect: 'not allowed' },
  ]) {
    let count = 0
    const item = fixture(t, { send: async () => response(++count === 1 ? { access_token: 'SECRET-TOKEN' } : fake) })
    await assert.rejects(item.call('draft', { ...item.draft, html: '<p>内容</p><img src="' + data + '">' }),
      error => !error.message.includes('SECRET'))
    assert.equal(count, 2)
  }
})
