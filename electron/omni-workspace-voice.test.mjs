import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { createInteractionSnapshot } from '@xue160709/omni-ui-core/advanced'
import { importTranspiledTsProject, readJson } from './omni-audit-utils.mjs'

const root = resolve(import.meta.dirname, '..')
const commands = 'src/multimodal/workspace-commands.ts'
const { workspaceCommands, parseWorkspaceCommand } = await importTranspiledTsProject(root, commands)
const { WorkspaceBindings } = await importTranspiledTsProject(root, 'src/multimodal/workspace-bindings.ts', [commands])
const { runProjectHomePlugin } = await importTranspiledTsProject(root, 'electron/home-plugin-runner.ts', ['electron/project-path.ts'])
const cases = readJson(root, 'scripts/omni/workspace/commands.json')
const natural = readJson(root, 'scripts/omni/workspace/natural.json')
const related = readJson(root, 'scripts/omni/workspace/related.json')
const variants = readJson(root, 'scripts/omni/workspace/variants.json')
const { voiceDestination } = await importTranspiledTsProject(root, 'src/voice-actions.ts', [commands, 'src/multimodal/voice-routing.ts'])
const { resolveTaskSteps } = await importTranspiledTsProject(root, 'src/components/chat/task-draft-voice.ts', ['src/multimodal/workspace-voice.ts'])
const t = (key, vars) => vars?.action ?? key

test('每个直达场景命中独立动作并保留确认要求，原导航和搜索另行解析', () => {
  assert.equal(new Set(cases.map(row => row.operation)).size, 128)
  assert.equal(new Set(cases.map(row => row.quote)).size, cases.length)
  for (const { issue, quote, operation, confirm } of cases) {
    assert.equal(parseWorkspaceCommand(quote)?.op, operation, issue)
    assert.equal(workspaceCommands[operation].confirm, confirm, issue)
  }
  assert.equal(natural.length, 28)
  for (const { quote } of natural) assert.equal(parseWorkspaceCommand(quote), undefined, quote)
})

test('156 条原话加上否定或第二个动作都会停止，聊天和字面搜索不执行工作区操作', () => {
  for (const { issue, quote } of cases.concat(natural)) {
    for (const mode of ['auto', 'command']) {
      assert.equal(voiceDestination(mode, '不要' + quote), 'blocked', issue + ' ' + mode + ' negative')
      const combined = quote.replace(/。$/u, '') + '，然后发送给别人。'
      assert.equal(voiceDestination(mode, combined), 'blocked', issue + ' ' + mode + ' compound')
    }
    assert.equal(voiceDestination('chat', quote), 'answer', issue)
    assert.equal(parseWorkspaceCommand('在消息里搜索「' + quote + '」'), undefined, issue)
  }
})

test('指令从原话提取对象，拒绝否定、追问、并行动作和不完整的参数', () => {
  const examples = [
    ['请把输入框里的「MIUI 3.0」替换为「Mi 4.0」！', 'replaceDraft', ['MIUI 3.0', 'Mi 4.0']],
    ['帮我把草稿里那份报价 2.pdf移除。', 'removeAttachment', ['报价 2.pdf']],
    ['打开「项目复核」这个子代理的详情。', 'subagentDetail', ['项目复核']],
    ['把这个对话的思考强度设为低。', 'setEffort', ['低']],
    ['把「例会」里包含延期的那条消息引用过来', 'citeMessage', ['例会', '延期']],
  ]
  for (const [quote, op, args] of examples) assert.deepEqual(parseWorkspaceCommand(quote), { op, args }, quote)
  for (const quote of [
    '把左侧栏调出来', '把左边栏打开', '不要把项目技能放回左边栏', '怎么打开新增项目的窗口？', '输入：打开新增项目的窗口',
    '把草稿里的「」改成「周三」', '把草稿里的「abc」改成「abc', '请打开项目列表然后发送',
    '把这个对话的思考强度调到高，顺便打开高级权限', '打开新增项目的窗口\n并发送给他', '展开' + 'x'.repeat(600) + '项目列表',
  ]) assert.equal(parseWorkspaceCommand(quote), undefined, quote)
})

test('单独采集的口语和无标点转写在两种模式下保留原意，聊天模式不执行', () => {
  assert.equal(variants.length, 32)
  const ops = new Set()
  for (const row of cases.concat(variants, related)) {
    const { issue, quote, operation, confirm } = row
    if (row.base) {
      const base = cases.find(item => item.issue === row.base)
      for (const field of ['id', 'group', 'operation', 'confirm']) assert.equal(row[field], base[field], issue + ' ' + field)
    }
    const expected = parseWorkspaceCommand(quote)
    assert.equal(expected?.op, operation, issue)
    ops.add(operation)
    assert.equal(workspaceCommands[operation].confirm, confirm, issue)
    const spoken = quote.replace(/[「」『』“”，、。！？：]/gu, '')
    for (const text of [quote, spoken, '麻烦帮我' + spoken]) {
      const got = parseWorkspaceCommand(text)
      assert.equal(got?.op, operation, issue + ' ' + text)
      assert.deepEqual(got.args, text === quote ? expected.args : expected.args.map(arg => arg.replace(/、/gu, '')), issue + ' ' + text)
      for (const mode of ['auto', 'command']) assert.equal(voiceDestination(mode, text), 'command', issue + ' ' + text)
      assert.equal(voiceDestination('chat', text), 'answer', issue)
    }
  }
  assert.deepEqual(ops, new Set(Object.keys(workspaceCommands)))
})

test('转写省去顿号时按当前技能词表唯一拆分，重名、多种切分、步数不符都不改编排', () => {
  const skills = ['复核', '校样', '复核校', '样', '归档'].map((title, i) => ({ title, command: 's' + i, path: String(i) }))
  const solve = (text, count) => resolveTaskSteps(skills, text, count)?.map(s => s.title)
  assert.deepEqual(solve('复核、校样', 2), ['复核','校样'])
  assert.deepEqual(solve('复核归档', 2), ['复核','归档'])
  assert.deepEqual(solve('复核复核归档', 3), ['复核','复核','归档'])
  assert.deepEqual(solve('S1 归档', 2), ['校样','归档'])
  assert.equal(solve('复核校样', 2), undefined)
  assert.equal(solve('复核、校样', 3), undefined)
  assert.equal(solve('复核、', 2), undefined)
  assert.equal(solve('归档', 0), undefined)
  assert.equal(solve('归档', NaN), undefined)
  skills.push({ title: '复核', command: 's5', path: '5' })
  assert.equal(solve('复核归档', 2), undefined)
  assert.equal(solve('复核、归档', 2), undefined)
})

test('中途改口不能作为新文本写入，完整引号中的文字保留字面意思', () => {
  for (const text of [
    '把草稿里的周三改成周四不对改成周五', '草稿里那个周三改成周四算了', '把草稿里的周三改成周四还是改成周五',
    '不要把你最后那条回复完整复制下来',
  ]) {
    assert.equal(voiceDestination('auto', text), 'blocked')
    assert.equal(voiceDestination('command', text), 'blocked')
  }
  assert.equal(voiceDestination('auto', '把草稿里的「周三」改成「周四还是改成周五」'), 'command')
})

function staged() {
  const store = new WorkspaceBindings()
  const snapshot = createInteractionSnapshot({
    page: { id: 'root', type: 'page', role: 'page', title: '当前对话' },
    visibleObjects: [], stateVersion: 1, actionSpecs: {},
  })
  const request = parseWorkspaceCommand('把草稿里的「私有文字」改成「仅在本地」。')
  const state = { clicks: 0, key: 'draft-1', visible: true, label: '草稿' }
  const owner = { stamp: {}, visible: () => state.visible, handlers: {
    replaceDraft: () => ({ key: state.key, label: state.label, run: () => { state.clicks++; return true } }),
  } }
  const off = store.register(owner)
  const origin = store.capture()
  const resolve = () => store.resolve(request, snapshot, 'test', origin)
  const action = resolve()
  const command = { kind: 'domain', targetId: action.targetId, turnId: action.provenance.turnId, actionId: action.actionId, params: action.params }
  const run = (override = {}, signal) => store.execute('replaceDraft', action.params.token, { command: { ...command, ...override }, signal }, 'zh', t)
  return { store, owner, off, state, origin, action, command, resolve, run }
}

test('语音引用只用一次，动作参数和 SDK 解析结果不携带原始草稿', async () => {
  const { action, command, store, run, state } = staged()
  assert.deepEqual(Object.keys(action.params), ['token'])
  assert.doesNotMatch(JSON.stringify(action), /私有文字|仅在本地|draft-1/)
  assert.equal(store.preview(command, 'zh', t).key, command.params.token)
  for (const params of [{}, { token: 'other' }, { ...command.params, path: 'unrelated' }]) {
    assert.equal((await run({ params })).status, 'rejected')
  }
  for (const field of ['actionId', 'turnId', 'targetId', 'kind']) assert.equal((await run({ [field]: 'other' })).status, 'rejected')
  const clicks = await Promise.all([run(), run()])
  assert.deepEqual(clicks.map(result => result.status), ['changed', 'rejected'])
  assert.equal(state.clicks, 1)
})

test('确认前必须复核界面、同名目标、录音起点和草稿版本', async () => {
  for (const change of [
    ({ state }) => { state.key = 'another version' },
    ({ state }) => { state.label = 'different destination' },
    ({ state }) => { state.visible = false },
    ({ owner }) => { owner.stamp = {} },
    ({ store, owner }) => { store.register({ ...owner, stamp: {} }) },
    ({ store }) => store.end('test'),
    ({ off }) => off(),
    ({ store, owner, off }) => { off(); store.register(owner) },
  ]) {
    const fixture = staged()
    change(fixture)
    assert.ok(fixture.store.preview(fixture.command, 'zh', t).error)
    assert.equal((await fixture.run()).status, 'rejected')
    assert.equal(fixture.state.clicks, 0)
  }
  const f = staged()
  const ctrl = new AbortController()
  ctrl.abort()
  assert.equal((await f.run({}, ctrl.signal)).status, 'rejected')
  f.owner.stamp = {}
  assert.equal(f.resolve(), undefined)
  assert.equal(f.state.clicks, 0)
})

test('重复挂载同类控件只发布一次动作，遮挡和同名均不越过', () => {
  const f = staged()
  const versions = []
  const unsubscribe = f.store.subscribe(() => versions.push(f.store.snapshot()))
  const remove = f.store.register({ ...f.owner, stamp: {} })
  assert.equal(f.resolve(), undefined)
  assert.deepEqual(versions, [])
  remove()
  assert.ok(f.resolve())
  f.state.visible = false
  assert.equal(f.resolve(), undefined)
  f.off()
  assert.deepEqual(versions, [''])
  unsubscribe()
})

test('只刷新一张卡时不运行其余提取器，也不读内置 TODO 内容，整组刷新仍读全部', async t => {
  const dir = await fs.mkdtemp(resolve(tmpdir(), 'agentos-one-card-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  await fs.writeFile(resolve(dir, 'TODO.md'), '# TODO\n\n- [ ] 等待核对\n')
  for (const slug of ['budget', 'progress']) {
    const path = resolve(dir, '.agents/home-plugins', slug)
    await fs.mkdir(path, { recursive: true })
    await fs.writeFile(resolve(path, 'manifest.json'), JSON.stringify({ name: slug, updatedAt: '2026-01-01' }))
    await fs.writeFile(resolve(path, 'extractor.js'), 'async function run() { return { messages: [{ createSurface: { surfaceId: "card" } }] } }')
  }
  const reads = []
  const read = fs.readFile
  t.mock.method(fs, 'readFile', (path, ...args) => {
    if (String(path).startsWith(dir) && /(?:TODO\.md|extractor\.js)$/.test(path)) reads.push(String(path).slice(dir.length))
    return read(path, ...args)
  })
  const item = await runProjectHomePlugin(dir, { onlySlug: 'progress' })
  assert.equal(item.ok, true)
  assert.deepEqual(item.plugins.map(p => [p.slug, p.status]), [['progress', 'ready']])
  assert.equal(reads.length, 1)
  assert.match(reads[0], /progress[/\\]extractor\.js/)
  reads.length = 0
  const same = await runProjectHomePlugin(dir, { onlySlug: 'progress', knownOutputHashes: { progress: item.plugins[0].outputHash } })
  assert.equal(same.plugins[0].status, 'unchanged')
  assert.equal(reads.length, 1)
  reads.length = 0
  assert.deepEqual((await runProjectHomePlugin(dir, { onlySlug: 'missing' })).plugins, [])
  assert.deepEqual(reads, [])
  const all = await runProjectHomePlugin(dir)
  assert.equal(all.ok, true)
  assert.equal(reads.length, 3)
  assert.ok(reads.some(p => p.endsWith('TODO.md')))
  assert.ok(reads.some(p => /budget[/\\]extractor\.js/.test(p)))
})

test('切换聊天后端和弹窗时，语音 Hook 不能落在分支中或提前返回之后', async () => {
  const { default: ts } = await import('typescript')
  const calls = /\buse(?:WorkspaceVoice|VoiceState|WorkspaceBindings|TaskDraftVoice|ProjectDraftVoice)\s*\(/
  const violations = []
  let checked = 0
  for (const file of await fs.readdir(resolve(root, 'src'), { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue
    const source = await fs.readFile(resolve(root, 'src', file), 'utf8')
    if (!calls.test(source)) continue
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    function walk(node, scope, conditional) {
      // An early return in an event handler does not exit its enclosing component.
      if (ts.isFunctionLike(node)) {
        scope = { returned: false }
        conditional = false
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && calls.test(node.expression.text + '(')) {
        checked++
        if (!scope || conditional || scope.returned) {
          violations.push(file + ':' + (ast.getLineAndCharacterOfPosition(node.getStart()).line + 1))
        }
      }
      const branch = ts.isIfStatement(node) || ts.isConditionalExpression(node) || ts.isSwitchStatement(node)
        || ts.isIterationStatement(node, false) || ts.isTryStatement(node)
      const shortCircuit = ts.isBinaryExpression(node) && ['&&', '||', '??'].includes(node.operatorToken.getText(ast))
      ts.forEachChild(node, child => walk(child, scope, conditional || branch || (shortCircuit && node.right === child)))
      if (ts.isReturnStatement(node) && scope) scope.returned = true
    }
    walk(ast, undefined, false)
  }
  assert.ok(checked > 0)
  assert.deepEqual(violations, [])
})
