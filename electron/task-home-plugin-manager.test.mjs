import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

test('TaskHome depends on a narrow run port rather than a concrete runner', () => {
  const source = readFileSync(resolve('electron/task-home-plugin-manager.ts'), 'utf8')
  assert.match(source, /export type TaskHomeRunPort/)
  assert.match(source, /getRunPort/)
  assert.doesNotMatch(source, /ClaudeAgentRunner/)
})

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'

const compiled = await build({ entryPoints: ['electron/task-home-plugin-manager.ts'], bundle: true, platform: 'node', format: 'esm', write: false })
const { TaskHomePluginManager } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'))

for (const scenario of ['legacy', 'independent', 'shared', 'stop']) {
  test('Skills task session routing: ' + scenario, async (t) => {
    const root = await mkdtemp(resolve(tmpdir(), 'skill-session-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const requests = [], threads = [], cancellations = []
    const port = {
      async ensureThread(thread) { threads.push(thread.threadId) },
      async submit(request) { requests.push(request); return { requestId: 'req-' + requests.length } },
      async cancel(request) { cancellations.push(request) },
    }
    let latest
    const deps = {
      getWorkspace: () => ({ projects: [{ id: 'project', path: root }] }),
      getRunPort: () => port,
      emitTaskEvent(event) { latest = { ...event.runtime } },
    }
    const step = { id: 'one', title: '整理', command: 'outline', path: 'outline/SKILL.md' }
    const saved = await new TaskHomePluginManager(deps).saveTask(root, {
      title: '测试', mode: 'skills', sessionMode: scenario === 'shared' ? 'shared' : 'independent',
      skillSteps: [step, { ...step, id: 'two' }], runCount: 2, schedule: {}, enabled: false,
    })
    assert.equal(saved.ok, true)
    if (scenario === 'legacy') {
      const data = JSON.parse(await readFile(saved.taskPath, 'utf8'))
      delete data.sessionMode
      await writeFile(saved.taskPath, JSON.stringify(data))
    }
    const manager = new TaskHomePluginManager(deps)
    const loaded = await manager.readTask(root, saved.slug)
    assert.equal(loaded.task.sessionMode, scenario === 'shared' ? 'shared' : 'independent')
    const started = await manager.startTask(root, saved.slug)
    assert.equal(started.ok, true)
    async function waitFor(check) {
      for (let i = 0; i < 200 && !check(); i++) await delay(5)
      assert.ok(check(), 'expected task event')
    }
    const count = scenario === 'stop' ? 2 : 4
    for (let n = 1; n <= count; n++) {
      const requestId = 'req-' + n
      await waitFor(() => latest.requestId === requestId)
      assert.equal(requests.length, n)
      const request = requests[n - 1]
      assert.equal(request.threadId, latest.threadId)
      assert.doesNotMatch(request.text, /PREVIOUS_OUTPUT/)
      assert.match(request.text, new RegExp('第 ' + Math.ceil(n / 2) + '/2 次运行，第 ' + ((n - 1) % 2 + 1) + '/2'))
      if (scenario === 'stop' && n === 2) {
        const stale = await manager.stopTask(root, saved.slug, requests[0].threadId)
        assert.equal(stale.stopped, false)
        assert.deepEqual(cancellations, [])
        await manager.stopTask(root, saved.slug)
        assert.deepEqual(cancellations, [{ projectId: 'project', threadId: request.threadId, requestId }])
      } else {
        manager.handleClaudeEvent({ type: 'result', threadId: request.threadId, requestId, result: 'PREVIOUS_OUTPUT' })
      }
    }
    await waitFor(() => latest.status === (scenario === 'stop' ? 'cancelled' : 'done'))
    await delay(15)
    assert.equal(requests.length, count)
    const uniqueThreads = [...new Set(requests.map((item) => item.threadId))]
    assert.equal(uniqueThreads.length, scenario === 'shared' ? 1 : count)
    assert.deepEqual(threads, uniqueThreads)
  })
}

for (const phase of ['submitting', 'publishing']) {
  test('Skills task cancels once when stopped while ' + phase, async (t) => {
    const root = await mkdtemp(resolve(tmpdir(), 'skill-stop-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const entered = Promise.withResolvers()
    const submitted = Promise.withResolvers()
    const finished = Promise.withResolvers()
    const requests = [], cancellations = []
    const port = {
      async ensureThread() {},
      async submit(request) { requests.push(request); entered.resolve(); return submitted.promise },
      async cancel(request) { cancellations.push(request) },
    }
    let stopping
    const manager = new TaskHomePluginManager({
      getWorkspace: () => ({ projects: [{ id: 'project', path: root }] }),
      getRunPort: () => port,
      emitTaskEvent({ runtime, slug }) {
        // Stop synchronously as the request id is published, before submitAndWait resumes.
        if (phase === 'publishing' && runtime.requestId && !stopping) {
          stopping = manager.stopTask(root, slug, runtime.threadId)
        }
        if (runtime.status === 'cancelled' && runtime.detail === '已终止') finished.resolve()
      },
    })
    const saved = await manager.saveTask(root, {
      title: '测试', mode: 'skills', sessionMode: 'independent', runCount: 2, enabled: false, schedule: {},
      skillSteps: [{ id: 'one', title: '整理', command: 'outline', path: 'outline/SKILL.md' }],
    })
    assert.equal(saved.ok, true)
    const starting = manager.startTask(root, saved.slug)
    await entered.promise
    const { threadId } = requests[0]
    if (phase === 'submitting') {
      stopping = manager.stopTask(root, saved.slug, threadId)
      assert.equal((await stopping).stopped, true)
      assert.deepEqual(cancellations, [])
    }
    submitted.resolve({ requestId: 'req-1' })
    await starting
    await finished.promise
    assert.equal((await stopping).stopped, true)
    assert.equal(requests.length, 1)
    assert.deepEqual(cancellations, [{ projectId: 'project', threadId, requestId: 'req-1' }])
  })
}

import fs from 'node:fs/promises'

async function taskCard(root, slug = 'daily') {
  const card = resolve(root, '.agents/home-plugins', slug)
  await fs.mkdir(card, { recursive: true })
  await writeFile(resolve(card, 'manifest.json'), JSON.stringify({ kind: 'task', name: slug }))
  await writeFile(resolve(card, 'task.json'), JSON.stringify({
    title: slug, enabled: true, schedule: { enabled: true, hour: 23, minute: 45, interval: '1d' },
  }))
  await writeFile(resolve(card, 'runtime.json'), JSON.stringify({ status: 'running', requestId: 'old' }))
  await writeFile(resolve(card, 'extractor.js'), 'untouched')
  return card
}

function trackTaskFiles(t) {
  const operations = []
  for (const name of ['readdir', 'readFile', 'writeFile', 'mkdir']) {
    const original = fs[name]
    t.mock.method(fs, name, (target, ...args) => {
      operations.push({ name, target })
      return original(target, ...args)
    })
  }
  return operations
}

function taskBoundaryHarness(t, projects) {
  const events = []
  const runners = []
  const manager = new TaskHomePluginManager({
    getWorkspace: () => ({ projects }),
    getRunPort() { runners.push('requested'); return null },
    emitTaskEvent(event) { events.push(event.projectPath) },
  })
  t.after(() => {
    for (const timer of manager.scheduleTimers.values()) clearTimeout(timer)
  })
  return { manager, events, runners }
}

test('AC-BOT-007/009 task refresh skips private homes, nested projects and same-root aliases before scanning or scheduling', async t => {
  const root = await mkdtemp(resolve(tmpdir(), 'bot-task-refresh-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const home = resolve(root, 'private')
  const nested = resolve(home, 'nested')
  const alias = resolve(root, 'alias')
  const project = resolve(root, 'private-sibling')
  const indirect = resolve(root, 'indirect')
  const card = await taskCard(home)
  await taskCard(nested)
  await taskCard(project)
  await fs.symlink(home, alias, 'dir')
  await fs.mkdir(indirect)
  await fs.symlink(resolve(home, '.agents'), resolve(indirect, '.agents'), 'dir')
  const { manager, events } = taskBoundaryHarness(t, [
    { id: 'ordinary', path: project }, { id: 'alias', path: alias }, { id: 'nested', path: nested },
    { id: 'same-root', path: home }, { id: 'indirect', path: indirect }, { id: 'bot-home:planner', path: home },
  ])
  const operations = trackTaskFiles(t)
  await manager.refreshFromWorkspace()
  await delay(20)
  assert.deepEqual(operations.filter(op => op.name === 'readdir').map(op => op.target), [resolve(project, '.agents/home-plugins')])
  assert.ok(operations.every(op => op.target.startsWith(project + '/')))
  assert.equal(manager.records.size, 1)
  assert.equal(manager.scheduleTimers.size, 1)
  assert.ok(events.length && events.every(path => path === project))
  assert.equal(await readFile(resolve(card, 'extractor.js'), 'utf8'), 'untouched')
  assert.equal(JSON.parse(await readFile(resolve(card, 'runtime.json'), 'utf8')).status, 'running')
})

test('AC-BOT-007 private task calls cannot load, save, run or modify a cached task via an alias or nested path', async t => {
  const root = await mkdtemp(resolve(tmpdir(), 'bot-task-api-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const home = resolve(root, 'private')
  const alias = resolve(root, 'alias')
  const nested = resolve(home, 'nested')
  const ordinary = resolve(root, 'project')
  const card = await taskCard(home)
  await taskCard(nested)
  const shared = await taskCard(ordinary)
  await fs.symlink(home, alias, 'dir')
  await fs.unlink(resolve(shared, 'runtime.json'))
  await fs.symlink(resolve(card, 'runtime.json'), resolve(shared, 'runtime.json'), 'file')
  const projects = [{ id: 'ordinary', path: home }, { id: 'alias', path: alias }, { id: 'nested', path: nested }, { id: 'project', path: ordinary }]
  const { manager, events, runners } = taskBoundaryHarness(t, projects)
  await manager.refreshFromWorkspace({ projects: [projects[0]] })
  assert.equal(manager.scheduleTimers.size, 1)
  await delay(20)
  projects.push({ id: 'bot-home:planner', path: home })
  const operations = trackTaskFiles(t)
  await manager.refreshFromWorkspace({ projects: [projects[0]] })
  assert.equal(manager.scheduleTimers.size, 0)
  assert.equal(manager.records.size, 0)
  events.length = 0
  for (const path of [home, alias, nested, resolve(alias, 'nested'), ordinary, 'bot-home:planner']) {
    for (const result of [
      await manager.readTask(path, 'daily'),
      await manager.saveTask(path, { slug: 'daily', title: 'test', mode: 'agents', skillSteps: [], schedule: {}, enabled: false }),
      await manager.startTask(path, 'daily'),
      await manager.stopTask(path, 'daily'),
    ]) {
      assert.equal(result.ok, false)
      assert.match(result.message, /私聊/)
    }
    await assert.rejects(manager.prepareDeleteTask(path, 'daily'), /私聊/)
  }
  assert.deepEqual(operations, [])
  assert.deepEqual(runners, [])
  assert.deepEqual(events, [])
  assert.equal(manager.scheduleTimers.size, 0)
})

test('AC-BOT-007 refresh retires an active task before late runner events can write into a newly protected directory', async t => {
  const root = await mkdtemp(resolve(tmpdir(), 'bot-task-active-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const projects = [{ id: 'ordinary', path: root }]
  const published = Promise.withResolvers()
  const requests = [], cancellations = []
  const manager = new TaskHomePluginManager({
    getWorkspace: () => ({ projects }),
    getRunPort: () => ({
      async ensureThread() {},
      async submit(request) { requests.push(request); return { requestId: 'active' } },
      async cancel(request) { cancellations.push(request) },
    }),
    emitTaskEvent({ runtime }) { if (runtime.requestId === 'active') published.resolve() },
  })
  const saved = await manager.saveTask(root, {
    slug: 'ordinary', title: 'ordinary', mode: 'agents', runCount: 2, skillSteps: [], enabled: false, schedule: {},
  })
  assert.equal(saved.ok, true)
  assert.equal((await manager.startTask(root, saved.slug)).ok, true)
  await published.promise
  const operations = trackTaskFiles(t)
  projects.push({ id: 'bot-home:planner', path: root })
  await manager.refreshFromWorkspace()
  manager.handleClaudeEvent({ type: 'result', requestId: 'active', result: 'late', threadId: requests[0].threadId })
  await delay(10)
  assert.deepEqual(operations, [])
  assert.equal(manager.activeSessions.size, 0)
  assert.equal(manager.requestToTaskKey.size, 0)
  assert.equal(manager.scheduleTimers.size, 0)
  assert.deepEqual(cancellations, [{ projectId: 'ordinary', threadId: requests[0].threadId, requestId: 'active' }])
  assert.equal(requests.length, 1)
})

test('AC-BOT-007 an older in-flight scan cannot publish or rewrite a card after its directory becomes private', async t => {
  const root = await mkdtemp(resolve(tmpdir(), 'bot-task-refresh-race-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const card = await taskCard(root)
  const projects = [{ id: 'ordinary', path: root }]
  const { manager, events } = taskBoundaryHarness(t, projects)
  const reading = Promise.withResolvers()
  const release = Promise.withResolvers()
  const original = fs.readFile
  t.mock.method(fs, 'readFile', async (target, ...args) => {
    const result = await original(target, ...args)
    if (target === resolve(card, 'manifest.json')) {
      reading.resolve()
      await release.promise
    }
    return result
  })
  const oldRefresh = manager.refreshFromWorkspace()
  await reading.promise
  projects.push({ id: 'bot-home:planner', path: root })
  await manager.refreshFromWorkspace()
  release.resolve()
  await oldRefresh
  assert.equal(await readFile(resolve(card, 'extractor.js'), 'utf8'), 'untouched')
  assert.equal(JSON.parse(await readFile(resolve(card, 'runtime.json'), 'utf8')).status, 'running')
  assert.deepEqual(events, [])
  assert.equal(manager.scheduleTimers.size, 0)
  assert.equal(manager.records.size, 0)
})
