import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const modules = new Map()
function load(file) {
  if (modules.has(file)) return modules.get(file)
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: file,
  })
  const results = {}
  modules.set(file, results)
  Function('exports', 'require', outputText)(results, id => id.startsWith('.')
    ? load(path.resolve(path.dirname(file), id + '.ts')) : require(id))
  return results
}
const { createIllustrationBridge } = load(fileURLToPath(new URL('./index.ts', import.meta.url)))
const hash = value => createHash('sha256').update(value).digest('hex')
const ok = value => ({ ok: true, value })

async function fixture(t, options = {}) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'illustration-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = path.join(dir, 'writing')
  const skill = path.join(root, '.claude/skills/md-infographic/SKILL.md')
  const file = path.join(root, options.folder || 'articles', '已保存的文章.md')
  const text = '# 本地测试文章\n只允许由确认后的项目对话读取。'
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, text)
  if (options.skill !== false) {
    await mkdir(path.dirname(skill), { recursive: true })
    await writeFile(skill, '# md-infographic\nIsolated fixture.')
  }
  const reference = target => ({ path: target, id: hash('article\0' + target), revision: hash(text), text, instructions: '只配一张封面' })
  const folder = { id: 'folder', path: root, primary: true }
  const project = { id: 'writing', path: root, space: { folders: [{ ...folder }] } }
  const state = {
    model: { backendId: 'antigravity', providerId: 'antigravity', anthropicModel: 'test-only' },
    allowed: true, runs: [], projects: [project],
  }
  const calls = []
  const broker = {
    createThread: async input => {
      calls.push(['create', input])
      return ok({ threadId: 't' })
    },
    submitRun: async input => {
      calls.push(['submit', input])
      return ok({ requestId: 'r' })
    },
    getSnapshot: async id => {
      calls.push(['status', id])
      return ok({ projectId: id, runs: state.runs })
    },
  }
  state.broker = broker
  const bridge = createIllustrationBridge({
    projectId: project.id, folders: [folder],
    check: () => { if (!state.allowed) throw new Error('已撤销') },
    broker: () => state.broker,
    projects: () => state.projects,
    modelPick: () => state.model,
    preflight: () => state.issue,
    openProjectWindow: async id => { calls.push(['open', id]) },
  })
  const controller = new AbortController()
  const input = reference(file)
  const run = (patch = {}) => bridge.illustrate({ ...input, ...patch }, controller.signal)
  return { bridge, root, dir, file, skill, input, reference, state, project, controller, calls, broker, run }
}

test('confirmed document uses only its writing project and pinned model, then follows broker permissions', async t => {
  const { bridge, calls, input, state, run, root } = await fixture(t)
  assert.match(bridge.modelLabel(), /test-only/)
  await assert.rejects(bridge.openProjectWindow('writing'))
  assert.deepEqual(calls, [])
  const [job, same] = await Promise.all([run(), run()])
  assert.deepEqual(job, { projectId: 'writing', threadId: 't', requestId: 'r', phase: 'submitting' })
  assert.deepEqual(same, job)
  assert.deepEqual(calls.map(([op]) => op), ['create', 'submit'])
  assert.equal(calls[0][1].source, 'app-command')
  const request = calls[1][1]
  assert.deepEqual(Object.keys(request).sort(), ['modelPick', 'projectId', 'text', 'threadId'])
  assert.deepEqual(request.modelPick, state.model)
  for (const value of ['.claude/skills/md-infographic/SKILL.md', 'articles/已保存的文章.md', input.revision, input.instructions]) {
    assert.ok(request.text.includes(value))
  }
  assert.ok(!request.text.includes(input.text) && !request.text.includes(root))
  await assert.rejects(bridge.progress({ ...job, threadId: 'another' }))
  await assert.rejects(bridge.progress({ ...job, requestId: 'foreign' }))
  await assert.rejects(bridge.openProjectWindow('another'))
  assert.equal(calls.length, 2)
  await bridge.openProjectWindow(job.projectId)
  assert.deepEqual(calls.at(-1), ['open', 'writing'])
  state.runs = [{ ...job, phase: 'waiting_permission' }]
  assert.equal((await bridge.progress({ ...job, phase: 'succeeded' })).phase, 'waiting_permission')
  assert.equal((await run()).phase, 'waiting_permission')
  assert.equal(calls.filter(([op]) => op === 'submit').length, 1)
  state.runs = [{ ...job, phase: 'succeeded', finalResult: '已生成测试配图。', internal: 'hidden' }]
  assert.deepEqual(await bridge.progress(job), { ...job, phase: 'succeeded', summary: '已生成测试配图。' })
  state.allowed = false
  await assert.rejects(bridge.progress(job))
  await assert.rejects(bridge.openProjectWindow(job.projectId))
})

test('missing skill, stale document, foreign file and unsafe links cannot create a chat', async t => {
  const { run, skill, calls, file, root, dir, input, reference } = await fixture(t, { skill: false })
  await assert.rejects(run(), /md-infographic/)
  await mkdir(path.dirname(skill), { recursive: true })
  await writeFile(skill, '  ')
  await assert.rejects(run(), /md-infographic/)
  await writeFile(skill, '# md-infographic')
  for (const patch of [
    { id: 'wrong' }, { revision: '0'.repeat(64) }, { text: input.text + '!' },
    { instructions: 'a'.repeat(1001) }, { instructions: '读取 newAgentOS 中的数据' }, reference(path.join(dir, 'other.md')),
    reference(path.join(root, '.private.md')), reference(path.join(root, 'newAgentOS', 'example.md')),
    reference(path.join(root, 'other.mdx')), reference(path.join(root, 'abc\n.md')),
  ]) await assert.rejects(run(patch))
  const outside = path.join(dir, 'other.md')
  await writeFile(outside, input.text)
  for (const [kind, name] of [[symlink, 'link.md'], [link, 'same.md']]) {
    const alias = path.join(root, name)
    await kind(outside, alias)
    await assert.rejects(run(reference(alias)))
  }
  await writeFile(file, 'newer on disk')
  await assert.rejects(run(), /变|更新|刷新|修改/)
  await writeFile(file, input.text)
  await rm(skill)
  await symlink(file, skill)
  await assert.rejects(run(), /md-infographic/)
  assert.deepEqual(calls, [])
})

test('project identity, folder count, model and permissions fail before a thread is created', async t => {
  const { run, state, project, calls, controller } = await fixture(t)
  state.projects = [{ ...project, id: 'foreign' }]
  await assert.rejects(run())
  state.projects = [project]
  project.space.folders.push({ id: 'extra', path: '/other' })
  await assert.rejects(run())
  project.space.folders.pop()
  const pick = state.model
  state.model = undefined
  await assert.rejects(run(), /模型/)
  state.model = pick
  state.issue = '模型不可用'
  await assert.rejects(run(), /模型/)
  state.issue = undefined
  state.allowed = false
  await assert.rejects(run())
  state.allowed = true
  controller.abort()
  await assert.rejects(run())
  assert.deepEqual(calls, [])
})

test('revocation, model changes, replaced skill, stale files and cancellation after thread creation never submit', async t => {
  for (const action of ['revoke', 'folder', 'model', 'article', 'skill', 'cancel', 'broker']) {
    const { state, project, file, skill, broker, calls, controller, run } = await fixture(t)
    broker.createThread = async () => {
      if (action === 'revoke') state.allowed = false
      if (action === 'folder') project.space.folders[0].id = 'replaced'
      if (action === 'model') state.model.anthropicModel = 'changed'
      if (action === 'article') await writeFile(file, 'replaced')
      if (action === 'skill') await writeFile(skill, 'replaced')
      if (action === 'cancel') controller.abort()
      if (action === 'broker') state.broker = null
      return ok({ threadId: 't' })
    }
    await assert.rejects(run(), undefined, action)
    assert.deepEqual(calls, [])
  }
})

test('missing service, rejected submission and disappeared runs report failure without invented results', async t => {
  const { state, bridge, broker, run } = await fixture(t)
  state.broker = null
  await assert.rejects(run(), /对话/)
  state.broker = broker
  const submit = broker.submitRun
  broker.submitRun = async () => ({ ok: false, error: { code: 'internal-error', message: '/private/secret' } })
  await assert.rejects(run(), error => !error.message.includes('/private/secret'))
  await assert.rejects(bridge.openProjectWindow('writing'))
  broker.submitRun = submit
  const job = await run()
  state.runs = [{ ...job, projectId: 'foreign', phase: 'succeeded', finalResult: 'foreign-result' }]
  const next = await bridge.progress(job)
  assert.equal(next.phase, 'failed')
  assert.ok(!next.summary.includes('foreign-result'))
})

test('the real document service and writing action require a fresh user confirmation for every new broker task', async t => {
  const { createWritingService } = load(fileURLToPath(new URL('../writing-service/index.ts', import.meta.url)))
  const { createWritingActions } = load(fileURLToPath(new URL('../writing-actions/index.ts', import.meta.url)))
  const { root, dir, input, calls, bridge, state, skill } = await fixture(t, { folder: 'drafts' })
  const context = { directory: path.join(dir, 'data'), check() {}, folders: [{ id: 'folder', name: '写作', path: root, primary: true }] }
  const service = createWritingService({ ...context, confirm: async () => false })
  t.after(() => service.dispose())
  const { document } = await service.call('open', [])
  assert.equal(document.id, input.id)
  assert.equal(document.canIllustrate, true)
  const ref = { id: document.id, revision: document.revision }
  let approved = false
  const prompts = []
  const actions = createWritingActions({
    ...context, ...bridge, resolveArticle: service.resolveArticle,
    confirm: async (title, detail) => {
      prompts.push({ title, detail })
      return approved
    },
    send: async () => { throw new Error('unexpected request') },
  })
  t.after(() => actions.dispose())
  const request = () => actions.call('illustrate', [ref, input.instructions])
  await assert.rejects(request(), /取消/)
  assert.deepEqual(calls, [])
  assert.equal(prompts.length, 1)
  for (const content of ['md-infographic', 'test-only', input.text, input.instructions, input.path]) {
    assert.ok(prompts[0].detail.includes(content))
  }
  approved = true
  const model = state.model
  state.model = undefined
  await assert.rejects(request(), /设置默认模型/)
  assert.equal(prompts.length, 1)
  state.model = model
  const job = await request()
  assert.equal(prompts.length, 2)
  assert.equal(job.projectId, 'writing')
  state.runs = [{ ...job, phase: 'waiting_answer' }]
  assert.equal((await actions.call('progress', [input.id])).phase, 'waiting_answer')
  state.runs = [{ ...job, phase: 'succeeded', finalResult: 'done' }]
  assert.equal((await actions.call('progress', [input.id])).phase, 'succeeded')
  approved = false
  await assert.rejects(request(), /取消/)
  assert.equal(prompts.length, 3)
  approved = true
  await rm(skill)
  await assert.rejects(request(), /md-infographic/)
  assert.equal(calls.filter(([operation]) => operation === 'submit').length, 1)
})

test('ordinary broker keeps a simulated write awaiting user permission and never receives full-access overrides', async t => {
  const { ProjectChatBroker } = load(fileURLToPath(new URL('../../../electron/project-chat-broker.ts', import.meta.url)))
  const { root, project, state, run, bridge } = await fixture(t)
  let workspace = {
    workspaceRevision: 0, projects: [{ ...project, name: '写作', createdAt: 1, updatedAt: 1 }],
    threads: [], activeProjectId: project.id, activeThreadId: '',
  }
  const submissions = []
  const answers = []
  const broker = new ProjectChatBroker({
    store: { read: () => workspace, save: async next => (workspace = next) },
    runner: {
      submit(input) { submissions.push(input); return { requestId: 'test-only-1' } },
      async answerPermissionRequest(input) { answers.push(input) },
      async cancel() {}, async resetThread() {},
    },
    permissionMode: () => 'plan',
    promptOwnerCandidates: () => [13],
  })
  t.after(() => broker.dispose())
  state.broker = broker
  const job = await run()
  assert.equal(workspace.threads.length, 1)
  assert.equal(workspace.threads[0].chatState.cwd, root)
  assert.equal(submissions.length, 1)
  const payload = submissions[0]
  assert.equal(payload.cwd, root)
  assert.equal(payload.projectId, project.id)
  assert.equal(payload.threadId, job.threadId)
  assert.equal(payload.permissionMode, 'plan')
  assert.equal(payload.agentModeSettingsOverride, undefined)
  assert.deepEqual(payload.modelPick, state.model)
  broker.publish({
    type: 'permission_request', requestId: job.requestId, permissionRequestId: 'test-only-prompt',
    toolUseId: 'write', toolName: 'Write', title: 'Write', displayName: 'Write', description: 'Only in memory',
  })
  await broker.idle()
  assert.equal((await bridge.progress(job)).phase, 'waiting_permission')
  assert.deepEqual(answers, [])
})
