import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { buildProjectAppRuntime } from '../scripts/project-app/build.mjs'
const root = realpathSync(mkdtempSync(join(tmpdir(), 'project-v2-')))
after(() => rmSync(root, { recursive: true, force: true }))
const outfile = join(root, 'engine.mjs')
await build({ entryPoints: ['electron/project-app/engine.ts'], bundle: true, platform: 'node', format: 'esm', outfile })
const { ProjectAppEngine } = await import(pathToFileURL(outfile).href)
await buildProjectAppRuntime(process.cwd()).writeBundle({ dir: root })
function fixture(t, mode = 'web', permissions = ['agent']) {
  const folder = mkdtempSync(join(root, 'project-')),
    home = join(folder, 'app')
  mkdirSync(join(home, 'client'), { recursive: true })
  const project = {
    id: 'paper',
    name: '合成资料',
    path: folder,
    space: {
      home: { appId: 'research', root: home, enabled: true },
      folders: [{ id: 'p', name: 'Paper', path: folder }],
    },
  }
  const manifest = { api: 2, id: 'research', name: '核查', mode, permissions, version: '1.0.0' }
  const save = () => writeFileSync(join(home, 'agentos.json'), JSON.stringify(manifest))
  save()
  const entry = join(home, 'client', mode === 'web' ? 'main.ts' : 'App.tsx')
  writeFileSync(
    entry,
    mode === 'web'
      ? "document.getElementById('root')!.textContent='loaded'"
      : "import { Page } from '@agentos/ui'; export default function App(){return <Page title='Native'/>}",
  )
  const approvals = [],
    views = [],
    calls = [],
    events = []
  const options = {
    base: join(folder, 'store'),
    runtime: join(root, 'project-app'),
    locale: () => 'zh',
    project: () => project,
    confirm: async (title, detail) => {
      approvals.push({ title, detail })
      return true
    },
    notice: (e) => events.push(e),
    tasks: () => ({
      dispose() {},
      call() {
        throw Error('private')
      },
    }),
    agent: () => ({
      run: (input, ctx) => new Promise((resolve) => calls.push({ input, ctx, resolve })),
      capabilities: async () => ({ bots: [], skills: [], models: [], threads: [], features: [], unavailable: [] }),
    }),
    web: (hooks) => {
      const v = {
        ...hooks,
        layout(bounds) {
          v.bounds = bounds
        },
        dispose() {
          v.closed = true
        },
      }
      views.push(v)
      return v
    },
  }
  const engine = new ProjectAppEngine(options)
  t.after(() => engine.dispose())
  const invoke = (cmd) => engine.command(cmd)
  const open = async () => {
    const result = await invoke({ op: 'open', projectId: 'paper' })
    assert.equal(result.ok, true, result.message)
    const { session } = result.mount
    if (mode === 'web') await views.at(-1).ready()
    else assert.equal((await invoke({ op: 'ready', session })).ok, true)
    return session
  }
  const call = async (session, method, ...args) => {
    const r = await invoke({ op: 'call', session, method, args })
    assert.equal(r.ok, true, r.message)
    return r.value
  }
  return { engine, invoke, open, call, options, manifest, save, entry, project, approvals, views, calls, events, home }
}
const request = { kind: 'bot', botId: 'researcher', key: 'paper-1', text: 'why?' }

test('only a granted page reports its build, cancellation releases the job and a retry can open', async t => {
  const f = fixture(t, 'web', [])
  const notice = f.options.notice
  let cancelled
  f.options.notice = event => {
    notice(event)
    if (!event.startup || cancelled) return
    assert.equal(event.projectId, f.project.id)
    assert.equal(event.startup.stage, 'restore')
    assert.equal(f.approvals.length, 1)
    cancelled = f.invoke({ op: 'cancelRun', id: event.startup.jobId })
  }
  const result = await f.invoke({ op: 'open', projectId: f.project.id })
  assert.equal((await cancelled).ok, true)
  assert.equal(result.ok, false)
  assert.match(result.message, /取消/)
  assert.deepEqual((await f.invoke({ op: 'runs' })).value, [])
  assert.equal(f.views.length, 0)
  await f.open()
  assert.deepEqual(f.events.flatMap(e => e.startup ? [e.startup.stage] : []), ['restore', 'restore', 'client'])
})

test('reopening after restart checks the installed snapshot and grant before restoring the Web bundle', async t => {
  const f = fixture(t, 'web', [])
  await f.open()
  f.engine.dispose()
  const again = new ProjectAppEngine(f.options)
  t.after(() => again.dispose())
  f.events.length = 0
  const opened = await again.command({ op: 'open', projectId: f.project.id })
  assert.ok(opened.ok, opened.message)
  assert.deepEqual(f.events.flatMap(e => e.startup ? [e.startup.stage] : []), ['restore'])
  await f.views.at(-1).ready()
  assert.equal(f.approvals.length, 1)
  await again.command({ op: 'revoke', projectId: f.project.id })
  f.options.confirm = async () => false
  f.events.length = 0
  const denied = await again.command({ op: 'open', projectId: f.project.id, resume: true })
  assert.equal(denied.ok, false)
  assert.match(denied.message, /取消应用授权/)
  assert.equal(f.events.some(e => e.startup), false)
  assert.equal(f.views.length, 2)
})

test('switching during a build starts only the final column backend and ignores late selections', async t => {
  const f = fixture(t, 'web', ['node'])
  f.manifest.navigation = ['today', 'reports', 'research'].map(id => ({ id, label: id, icon: 'book' }))
  f.save()
  mkdirSync(join(f.home, 'server'))
  writeFileSync(join(f.home, 'server/index.ts'), 'export default () => process.env.AGENTOS_NAVIGATION_ID')
  const navigate = (navigationId, openingId = 'current') =>
    f.invoke({ op: 'openingNavigate', projectId: f.project.id, openingId, navigationId })
  const request = f.invoke({ op: 'open', projectId: f.project.id, openingId: 'current', navigationId: 'today' })
  assert.equal((await navigate('reports')).value, true)
  assert.equal((await navigate('research')).value, true)
  assert.equal((await navigate('today', 'previous')).value, false)
  const result = await request
  assert.ok(result.ok, result.message)
  assert.equal(result.mount.navigationId, 'research')
  assert.equal((await navigate('today')).value, false)
  await f.views.at(-1).ready()
  assert.equal((await f.call(result.mount.session, 'project.get')).navigationId, 'research')
  assert.equal(await f.call(result.mount.session, 'server.call', 'column', []), 'research')
  assert.equal(f.events.filter(e => e.startup?.stage === 'backend').length, 1)
  assert.equal(f.approvals.length, 1)
  assert.equal(f.views.length, 1)
})

for (const mode of ['native', 'web'])
  test('AC-APP-021/022 ' + mode + ': page lifetime does not own work; shell can stop while away', async (t) => {
    const f = fixture(t, mode)
    const a = await f.open()
    const run = await f.call(a, 'agent.run', request)
    await tick()
    assert.equal(f.calls.length, 1)
    await f.invoke({ op: 'close', session: a })
    if (mode === 'web') assert.ok(f.views[0].closed)
    assert.equal(f.calls[0].ctx.signal.aborted, false)
    const rows = (await f.invoke({ op: 'runs' })).value
    assert.equal(rows[0].id, run.id)
    assert.equal(JSON.stringify(rows).includes(request.text), false)
    f.calls[0].resolve({ text: '32%', threadId: 't' })
    await tick()
    const b = await f.open()
    assert.equal((await f.call(b, 'agent.get', run.id)).text, '32%')
    assert.equal((await f.call(b, 'agent.run', request)).id, run.id)
    const next = await f.call(b, 'agent.followup', run.id, 'accuracy?', 'two')
    await tick()
    await f.invoke({ op: 'close', session: b })
    assert.ok((await f.invoke({ op: 'cancelRun', id: next.id })).ok)
    assert.equal(f.calls[1].ctx.signal.aborted, true)
    assert.equal((await f.invoke({ op: 'runs' })).value.length, 0)
  })
test('AC-APP-006/007 v2 decline permissions before any build or app hooks', async (t) => {
  const f = fixture(t)
  f.options.confirm = async () => false
  writeFileSync(f.entry, 'throw invalid code %')
  const r = await f.invoke({ op: 'open', projectId: 'paper' })
  assert.equal(r.ok, false)
  assert.match(r.message, /取消应用授权/)
  assert.equal(f.views.length, 0)
})
test('AC-APP-008 web callbacks only accept allowed methods after ready, dispose on revoke', async (t) => {
  const f = fixture(t)
  const r = await f.invoke({ op: 'open', projectId: 'paper' })
  assert.equal(r.ok, true, r.message)
  const view = f.views[0]
  const bounds = { x: 12, y: 44, width: 900, height: 640 }
  assert.deepEqual(await f.invoke({ op: 'web', session: r.mount.session, bounds }), { ok: true })
  assert.deepEqual(view.bounds, bounds)
  await assert.rejects(view.call('project.get', []))
  await view.ready()
  await assert.rejects(view.call('reading.call', ['get', []]))
  const run = await view.call('agent.run', [request])
  await tick()
  assert.equal(f.calls.length, 1)
  assert.ok((await f.invoke({ op: 'revoke', projectId: 'paper' })).ok)
  assert.equal(f.calls[0].ctx.signal.aborted, true)
  assert.equal(view.closed, true)
  await assert.rejects(view.call('agent.get', [run.id]))
})
test('AC-APP-005/010/031 server multi-module, large result reference and recovery after build error', async (t) => {
  const f = fixture(t, 'web', ['agent', 'node'])
  mkdirSync(join(f.home, 'server'))
  writeFileSync(join(f.home, 'server/score.ts'), 'export const delta=(50-34)/50')
  writeFileSync(
    join(f.home, 'server/index.ts'),
    "import {delta} from './score'; export default async (method:string)=>method==='big'?'x'.repeat(1100000):delta",
  )
  const a = await f.open()
  assert.equal(await f.call(a, 'server.call', 'score'), 0.32)
  const run = await f.call(a, 'agent.run', { key: 'big', kind: 'server', method: 'big', text: '' })
  const deadline = Date.now() + 12000
  let value
  do {
    await new Promise((r) => setTimeout(r, 80))
    value = await f.call(a, 'agent.get', run.id)
  } while (Date.now() < deadline && !['completed', 'failed'].includes(value.status))
  assert.equal(value.status, 'completed', value.error)
  const part = await f.call(a, 'agent.read', run.id, 0, 8)
  assert.ok(part.size > 1024 * 1024)
  assert.equal(Buffer.from(part.base64, 'base64').length, 8)
  writeFileSync(f.entry, 'broken x y??')
  assert.equal((await f.invoke({ op: 'update', projectId: 'paper' })).ok, false)
  assert.equal(await f.call(a, 'server.call', 'score'), 0.32)
  assert.ok(readFileSync(f.entry, 'utf8').includes('broken'))
})
test('AC-APP-017/024 only the active version can follow up, before and after candidate readiness', async (t) => {
  const f = fixture(t)
  const session = await f.open()
  const run = await f.call(session, 'agent.run', request)
  await tick()
  f.calls[0].resolve({ threadId: 't', text: '32%' })
  await tick()
  assert.equal(f.engine.thread('paper', 't').run.id, run.id)
  assert.equal(f.engine.thread('another', 't'), undefined)
  writeFileSync(f.entry, "document.getElementById('root')!.textContent='new version'")
  await f.engine.publish('paper')
  const candidate = await f.invoke({ op: 'open', projectId: 'paper' })
  assert.equal(candidate.ok, true, candidate.message)
  assert.equal(f.engine.thread('paper', 't').run.id, run.id)
  await f.views.at(-1).ready()
  assert.equal(f.engine.thread('paper', 't'), undefined)
  await assert.rejects(f.engine.followup('paper', 't', run.id, 'stale', 'stale'))
  assert.equal(f.calls.length, 1)
})
test('AC-APP-006/024 replacing a source directory cannot reuse its approved runtime or results', async (t) => {
  const { renameSync, cpSync } = await import('node:fs')
  const f = fixture(t)
  const session = await f.open()
  const run = await f.call(session, 'agent.run', request)
  await tick()
  f.calls[0].resolve({ text: 'previous', threadId: 'original' })
  await tick()
  renameSync(f.home, f.home + '-old')
  cpSync(f.home + '-old', f.home, { recursive: true })
  assert.equal((await f.invoke({ op: 'call', session, method: 'agent.get', args: [run.id] })).ok, false)
  const next = await f.open()
  assert.equal(f.approvals.length, 2)
  assert.match(f.approvals.at(-1).detail, /目录已变化/)
  assert.deepEqual(await f.call(next, 'agent.list'), [])
  assert.equal(f.engine.thread('paper', 'original'), undefined)
})
test('AC-APP-006/007 decline extra permissions and reject source edits while waiting', async (t) => {
  const f = fixture(t)
  f.manifest.origins = ['https://example.org']
  f.manifest.installScripts = true
  f.save()
  const questions = []
  f.options.confirm = async (title, detail, reviews) => {
    questions.push(reviews[0].approvals)
    return false
  }
  const rejected = await f.invoke({ op: 'open', projectId: 'paper' })
  assert.equal(rejected.ok, false)
  assert.equal(questions.length, 1)
  assert.match(questions[0][0], /网站.*\nhttps:\/\/example.org/)
  assert.match(questions[0][1], /安装脚本/)
  assert.equal(f.views.length, 0)
  f.options.confirm = async () => {
    writeFileSync(f.entry, 'changed during approval')
    return true
  }
  assert.match((await f.invoke({ op: 'open', projectId: 'paper' })).message, /源码已变化/)
  assert.equal(f.views.length, 0)
})
test('AC-APP-001/029 an approved native service chain works via the same Web SDK and leaves the external API alive', async (t) => {
  const { createServer } = await import('node:http')
  const { once } = await import('node:events')
  const endpoint = createServer((req, res) => req.pipe(res))
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  t.after(() => endpoint.close())
  const f = fixture(t, 'web', ['agent', 'services'])
  mkdirSync(join(f.home, 'services/parse'), { recursive: true })
  writeFileSync(
    join(f.home, 'services/parse/main.py'),
    [
      'import json,sys',
      'x=json.load(sys.stdin)',
      'print(json.dumps(dict(drop=round(100*(1-x["after"]/x["before"])))))',
    ].join('\n'),
  )
  f.manifest.services = [
    { id: 'parse', kind: 'python', entry: 'main.py' },
    {
      id: 'convert',
      kind: 'cli',
      entry: 'node',
      args: [
        '-e',
        'const x=JSON.parse(require("node:fs").readFileSync(0,"utf8"));process.stdout.write(JSON.stringify({summary:x.drop+"%"}))',
      ],
    },
    { id: 'show', kind: 'http', url: 'http://127.0.0.1:' + endpoint.address().port + '/echo' },
    { id: 'absent', kind: 'cli', entry: 'missing-project-app-fixture-command-8136' },
  ]
  f.save()
  const a = await f.open()
  assert.equal(f.approvals.length, 1)
  assert.match(f.approvals[0].detail, /本机服务/)
  const caps = await f.call(a, 'agent.capabilities')
  for (const service of ['parse', 'convert', 'show']) assert.ok(caps.features.includes('service:' + service))
  assert.ok(caps.unavailable.some((row) => row.name === 'service:absent'))
  const run = async (serviceId, input) => {
    const draft = { kind: 'service', serviceId, text: '', key: 'job-' + serviceId, input }
    const { id } = await f.views[0].call('agent.run', [draft])
    const deadline = Date.now() + 25000
    while (Date.now() < deadline) {
      const result = await f.views[0].call('agent.get', [id])
      if (result.status === 'completed') {
        assert.ok(result.lines.some((line) => line.speaker === serviceId))
        return result.result
      }
      assert.ok(['running', 'queued'].includes(result.status), result.error)
      await new Promise((r) => setTimeout(r, 50))
    }
    assert.fail('service timeout')
  }
  const count = await run('parse', { before: 50, after: 34 })
  assert.deepEqual(count, { drop: 32 })
  const summary = await run('convert', count)
  assert.deepEqual(await run('show', summary), { summary: '32%' })
  assert.equal((await f.invoke({ op: 'revoke', projectId: 'paper' })).ok, true)
  assert.equal(endpoint.listening, true)
})

test('AC-APP-002/005 only development builds write a receipt for the first usable frame or its failure', async (t) => {
  const f = fixture(t)
  const file = join(f.home, '.agentos-build.json')
  const receipt = () => JSON.parse(readFileSync(file, 'utf8'))
  await f.open()
  assert.throws(receipt)
  writeFileSync(f.entry, "document.getElementById('root')!.textContent='bad'")
  await f.engine.publish('paper', () => true, false, f.home)
  const result = await f.invoke({ op: 'open', projectId: 'paper' })
  assert.equal(receipt().phase, 'staged')
  f.views.at(-1).failed('preview failed TOKEN=private')
  assert.equal(receipt().revision, result.mount.revision)
  assert.equal(receipt().ok, false)
  assert.equal(receipt().phase, 'preview')
  assert.doesNotMatch(receipt().message, /private/)
  await f.open()
  assert.equal(receipt().ok, false)
  writeFileSync(f.entry, "document.getElementById('root')!.textContent='fixed'")
  await f.engine.publish('paper', () => true, false, f.home)
  await f.open()
  assert.equal(receipt().ok, true)
  assert.equal(receipt().phase, 'ready')
  assert.notEqual(receipt().revision, result.mount.revision)
})

test('AC-APP-021 background tasks show only public selection labels alongside their project', async (t) => {
  const f = fixture(t)
  const a = await f.open()
  for (const label of ['方法', '结论'])
    await f.call(a, 'agent.run', { ...request, key: label, subject: { id: 'internal', label, version: 'v1' } })
  await f.call(a, 'agent.run', { ...request, key: 'private-id', subject: { id: 'internal', version: 'v1' } })
  const result = await f.invoke({ op: 'runs' })
  assert.deepEqual(
    result.value.map((row) => row.subject),
    ['方法', '结论', undefined],
  )
  assert.doesNotMatch(JSON.stringify(result.value), /internal|why\?|researcher/)
})

test('AC-APP-021/022/031 short calls and public progress stay responsive during a background export over 1 MiB', async (t) => {
  const duration = process.env.AGENTOS_LONG_SERVICE_TEST === '1' ? 31_000 : 2500
  const f = fixture(t, 'web', ['agent', 'node', 'services'])
  mkdirSync(join(f.home, 'server'))
  writeFileSync(join(f.home, 'server/index.ts'), 'export default () => ({ secondsSaved: 50 - 34 })')
  f.manifest.services = [
    {
      id: 'exporter',
      kind: 'cli',
      entry: 'node',
      args: ['-e', `setTimeout(() => process.stdout.write(Buffer.alloc(1024 * 1024 + 3, 65)), ${duration})`],
    },
  ]
  f.save()
  const first = await f.open()
  const start = Date.now()
  const { id } = await f.call(first, 'agent.run', {
    kind: 'service',
    serviceId: 'exporter',
    text: '',
    key: 'export-table',
    subject: { id: 'experiment', version: '1', label: '实验表' },
  })
  const waitFor = async (session, ok) => {
    while (Date.now() - start < duration + 15000) {
      const value = await f.call(session, 'agent.get', id)
      assert.ok(!['failed', 'interrupted', 'cancelled'].includes(value.status), value.error)
      if (ok(value)) return value
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
    assert.fail('export did not reach expected status')
  }
  const progress = await waitFor(first, (s) => s.status === 'running' && s.progress?.includes('exporter'))
  const shortStart = Date.now()
  assert.deepEqual(await f.call(first, 'server.call', 'delta'), { secondsSaved: 16 })
  const elapsed = Date.now() - shortStart
  assert.ok(elapsed < 5000, 'a foreground request waited too long')
  assert.equal((await f.call(first, 'agent.get', id)).status, 'running')
  assert.equal((await f.invoke({ op: 'close', session: first })).ok, true)
  assert.ok((await f.invoke({ op: 'runs' })).value.some((task) => task.id === id && task.subject === '实验表'))
  const second = await f.open()
  const result = await waitFor(second, (s) => s.status === 'completed')
  assert.ok(Date.now() - start >= duration)
  assert.equal(result.result.size, 1024 * 1024 + 3)
  assert.equal((await f.call(second, 'agent.events', id, progress.sequence)).at(-1).status, 'completed')
  assert.deepEqual(await f.call(second, 'agent.read', id, result.result.size - 3, 3), {
    base64: 'QUFB',
    size: 1024 * 1024 + 3,
  })
  const other = fixture(t)
  const otherSession = await other.open()
  assert.equal(
    (await other.invoke({ op: 'call', session: otherSession, method: 'agent.read', args: [id, 0, 5] })).ok,
    false,
  )
  assert.equal((await f.invoke({ op: 'revoke', projectId: 'paper' })).ok, true)
  assert.equal((await f.invoke({ op: 'call', session: second, method: 'agent.read', args: [id, 0, 5] })).ok, false)
  t.diagnostic(
    JSON.stringify({
      durationMs: Date.now() - start,
      shortCallMs: elapsed,
      bytes: result.result.size,
      statusAtShortReply: 'running',
    }),
  )
})

for (const mode of ['native','web']) test('bot draft SDK forwards only a validated preview in '+mode,async t=>{
  const f=fixture(t,mode)
  const make=f.options.agent
  const opened=[]
  f.options.agent=(...args)=>({...make(...args),openBotDraft:async (draft,ctx)=>{
    ctx.check()
    opened.push(draft)
    return true
  }})
  const session=await f.open()
  const draft={name:'Reviewer',role:'Review',instructions:'Check sources'}
  assert.ok((await f.call(session,'agent.capabilities')).features.includes('openBotDraft'))
  assert.equal(await f.call(session,'agent.openBotDraft',draft),true)
  const bad=await f.invoke({op:'call',session,method:'agent.openBotDraft',args:[{...draft,id:'existing'}]})
  assert.equal(bad.ok,false)
  assert.deepEqual(opened,[draft])
})

test('project import reviews two current versions once without mounting, and rechecks changed code', async t => {
  const f = fixture(t)
  const other = join(f.project.path, 'second')
  mkdirSync(join(other,'client'), { recursive: true })
  writeFileSync(join(other,'agentos.json'), JSON.stringify({...f.manifest, id:'second', name:'写作'}))
  const entry = join(other,'client','main.ts')
  writeFileSync(entry, readFileSync(f.entry))
  const page = { ...f.project, id:'page:two', space:{...f.project.space, home:{enabled:true,appId:'second',root:other}} }
  f.options.project = id => id === page.id ? page : f.project
  f.options.projectApps = () => ['paper',page.id]
  await f.engine.reviewImport('paper')
  assert.equal(f.views.length,0)
  assert.equal(f.approvals.length,1)
  assert.match(f.approvals[0].detail,/核查[\s\S]+写作/)
  await f.open()
  const result = await f.invoke({op:'open',projectId:page.id})
  assert.equal(result.ok,true,result.message)
  assert.equal(f.approvals.length,1)
  writeFileSync(entry, 'document.title="new version"')
  assert.equal((await f.invoke({op:'update',projectId:page.id})).ok,true)
  assert.equal(f.approvals.length,2)
  assert.doesNotMatch(f.approvals[1].detail,/核查/)
})
test('declining or editing during import never grants the unreviewed version', async t => {
  const f = fixture(t)
  f.options.projectApps = () => ['paper']
  let count = 0
  f.options.confirm = async () => {
    count++
    if (count === 2) writeFileSync(f.entry, 'document.title="changed"')
    return count === 2
  }
  await f.engine.reviewImport('paper')
  assert.equal((await f.invoke({op:'open',projectId:'paper'})).value.stopped,true)
  assert.equal(count,1)
  const edited = await f.invoke({op:'open',resume:true,projectId:'paper'})
  assert.equal(edited.ok,false)
  const result = await f.invoke({op:'open',resume:true,projectId:'paper'})
  assert.equal(result.ok,false)
  assert.equal(count,3)
  assert.equal(f.views.length,0)
})
