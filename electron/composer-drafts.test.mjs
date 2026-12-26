import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const bundle = await build({ entryPoints: ['electron/composer-draft-store.ts'], platform:'node', format:'esm', bundle:true, write:false })
const { ComposerDraftStore, parseDraftRequest } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

function fixture(t) {
  const path = mkdtempSync(join(tmpdir(), 'agentos-draft-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return { path, store: new ComposerDraftStore(path) }
}
const home = ['main-window', 'p1']
const runtime = ['runtime-development', 'workspace:w1']
const doc = { kind:'file', folderId: 'folder-1', relativePath: '目录/周末.md' }
const save = (threadId, text, version = 'v1', references = []) =>
  ({ op:'save', threadId, draft: { version, text, references } })
const read = threadId => ({ op:'read', threadId })

test('UX-02/04 immediate quit flushes the last edit, ordered file ids and the new slot in each scope', async t => {
  const { path, store } = fixture(t)
  const editing = []
  for (const owner of [home, ['main-window','p2'], ['project-chat-window','p1'], runtime, ['runtime-development','workspace:w1','app-2']]) {
    for (const threadId of [undefined, 'a', 'b', 'new']) {
      const text = owner.join() + (threadId ?? 'homepage') + '\n 旁聊追加内容 '
      editing.push(store.request(owner, save(threadId, 'older')))
      editing.push(store.request(owner, save(threadId, text, 'v2', [doc, { kind: 'file', relativePath: 'other.md' }])))
    }
  }
  store.flush()
  await Promise.all(editing)
  const restart = new ComposerDraftStore(path)
  for (const owner of [home, ['main-window','p2'], ['project-chat-window','p1'], runtime, ['runtime-development','workspace:w1','app-2']]) {
    for (const threadId of [undefined, 'a', 'b', 'new']) {
      const text = owner.join() + (threadId ?? 'homepage') + '\n 旁聊追加内容 '
      const result = await restart.request(owner, read(threadId))
      assert.deepEqual(result, save(threadId, text, 'v2', [doc, { kind: 'file', relativePath: 'other.md' }]).draft)
    }
  }
  const dir = join(path, 'composer-drafts')
  for (const name of readdirSync(dir)) {
    const file = join(dir, name)
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0)
    assert.doesNotMatch(readFileSync(file, 'utf8'), /base64|preview|fileContents|"older"/)
  }
})

test('UX-02/04 delayed receipt clears only the matching version even after switching or editing back to identical text', async t => {
  const { path, store } = fixture(t)
  const a = store.request(runtime, save('a', 'A'))
  const b = store.request(runtime, save('b', 'B'))
  const newer = store.request(runtime, save('b', 'B', 'v2'))
  const creation = store.request(runtime, save(undefined, 'new'))
  const clear = version => store.request(runtime, { op: 'clear', threadId: 'b', version })
  await clear('v1')
  store.flush()
  await Promise.all([a, b, newer, creation])
  assert.equal((await store.request(runtime, read('b'))).version, 'v2')
  const done = clear('v2')
  const discarded = store.request(runtime, save(undefined, '', 'v2'))
  store.flush()
  await Promise.all([done, discarded])
  const restart = new ComposerDraftStore(path)
  assert.equal((await restart.request(runtime, read('a'))).text, 'A')
  assert.equal(await restart.request(runtime, read('b')), null)
  assert.equal(await restart.request(runtime, read()), null)
})

test('UX-02/04 IPC accepts only local text and scoped reference ids, never file bodies, roots or owner overrides', () => {
  const command = save('a','hi','v1',[doc])
  assert.deepEqual(parseDraftRequest(command), command)
  for (const input of [
    { ...command, runtimeScopeId:'workspace:forged' }, { ...command, projectId:'elsewhere' },
    { ...command, threadId:'' }, { ...command, draft:{ ...command.draft, fileContents: 'private' } },
    ...['../other.md', '/absolute', 'D:\\file.md', 'x/../../secret'].map(relativePath => save('a', 'x', 'v2', [{ ...doc, relativePath }])),
    save('a', 'x', 'v1', [{ ...doc, base64: 'secret' }]), save('a','x','v1', Array(9).fill(doc)),
    { op:'clear', threadId:'a' }, { op:'read', id:'other' }, { op:'read', threadId:null },
  ]) assert.equal(parseDraftRequest(input), null, JSON.stringify(input))
})

const renderer = await build({
  stdin: { contents: [
    "export * from './src/components/chat/composer-drafts'",
    "export * from './src/components/chat/composer-references'",
    "export { threadChatStore } from './src/components/chat/thread-chat-state-store'",
    "export { RuntimeDevelopmentViewStateStore } from './electron/runtime-development-view-state-store'",
    "export { ProjectChatViewStateStore } from './electron/project-chat-view-state-store'",
  ].join('\n'), resolveDir:process.cwd() },
  platform: 'node', format: 'esm', write: false, bundle: true,
})
const { ComposerDrafts, draftKey, quoteFile, quoteChat, restoreReference, draftReference, threadChatStore,
  RuntimeDevelopmentViewStateStore, ProjectChatViewStateStore } =
  await import('data:text/javascript;base64,' + Buffer.from(renderer.outputFiles[0].contents).toString('base64'))

function mockScope() {
  const outputs = [], failures = [], writes = [], persisted = new Map()
  const target = (threadId, patch = {}) => ({
    key: draftKey('project',threadId), threadId,
    port: async request => {
      if (request.op === 'read') return { ok:true, value:persisted.get(request.threadId) ?? null }
      writes.push(request)
      if (request.op === 'clear') {
        if (persisted.get(request.threadId)?.version === request.version) persisted.delete(request.threadId)
      } else persisted.set(request.threadId, request.draft)
      return { ok:true, value:null }
    },
    display: data => outputs.push({ threadId, ...data }),
    failed: error => failures.push(error),
    restore: async () => undefined,
    ...patch,
  })
  return { outputs, failures, writes, persisted, target, view:() => outputs.at(-1) }
}

test('UX-04 late reads, late receipts, rapid A/B/new switches, and clearing only the submitted draft', async () => {
  const { outputs, failures, persisted, target, view } = mockScope()
  const drafts = new ComposerDrafts()
  let finish
  const late = drafts.open(target('a',{ port: () => new Promise(resolve => {finish = resolve}) }))
  assert.equal(drafts.snapshot(), undefined)
  await drafts.open(target('b'))
  assert.equal(view().text, '')
  drafts.edit('B',[])
  const old = drafts.snapshot()
  finish({ok:true, value:save('a','late').draft})
  await late
  assert.equal(outputs.some(row => row.text === 'late'), false)
  await drafts.open(target())
  assert.equal(view().text, '')
  drafts.edit('New',[])
  await drafts.open(target('a'))
  drafts.edit('A',[])
  await drafts.open(target('b'))
  assert.equal(view().text, 'B')
  drafts.edit('B revised', [])
  drafts.accept(old)
  assert.equal(persisted.get('b').text,'B revised')
  const accepted = drafts.snapshot()
  await drafts.open(target())
  drafts.accept(accepted)
  assert.equal(view().text,'New')
  assert.equal(persisted.get('a').text,'A')
  assert.equal(persisted.has('b'),false)
  assert.equal(persisted.get(undefined).text,'New')
  assert.deepEqual(failures,[])
})

test('UX-02 restores ordered refs through the scoped reader, never stale file contents, keeps text on denied and moved files', async () => {
  const { target, persisted, view } = mockScope()
  const book = new ComposerDrafts()
  await book.open(target('t'))
  const original = { id:'a',name:'周末.md',kind:'text',size:17,text:'PRIVATE OLD CONTENT',mimeType:'text/plain' }
  const files = [quoteFile(original,doc),quoteFile(original,{relativePath:'moved.md'}),quoteFile(original,{relativePath:'other.md'}),
    { ...original, path:'/private/content.md', base64:'PRIVATE DATA' }]
  book.edit('原稿\n旁聊追加',files)
  assert.doesNotMatch(JSON.stringify(persisted.get('t')),/PRIVATE|private|preview|base64/)
  const calls = []
  const restore = ref => restoreReference(ref,{
    bridge: { readReferences: async input => {
      calls.push(input)
      const name = input.relativePaths[0]
      if (name === 'moved.md') throw Error('access denied')
      if (name === doc.relativePath) await Promise.resolve()
      return {ok:true,value:{ attachments:[{...original, text:'new ' + name}],skipped:[] }}
    } }, project:{id:'project'},scoped:true,
  })
  const restart = new ComposerDrafts()
  await restart.open(target('t',{restore}))
  assert.deepEqual(calls.map(x=>x.relativePaths[0]),[doc.relativePath,'moved.md','other.md'])
  assert.equal(calls[0].folderId,'folder-1')
  assert.equal(view().text,'原稿\n旁聊追加')
  assert.equal(view().missing,true)
  assert.deepEqual(view().files.map(row=>row.text),['目录/周末.md\n\nnew 目录/周末.md','other.md\n\nnew other.md'])
  restart.edit('Edited',view().files)
  assert.equal(persisted.get('t').references.length,4, 'typing does not silently drop unresolved references')
  restart.edit('Edited',[...view().files])
  assert.equal(persisted.get('t').references.length,2)
})

test('UX-02 restored chat quotes cannot absorb later messages or cross a restricted window', async () => {
  const message = (id,content) => ({ id,type:'message',status:'done',role:'user',content })
  const first = message('m1','initial')
  const source = { key:'app:ref',threadId:'ref', title:'Title',project:'other' }
  const ref = draftReference(quoteChat({source,messages:[first]},'', 'en').attachment)
  assert.deepEqual(ref,{kind:'chat',source:'app:ref',messages:['m1'],single:false})
  threadChatStore.set('ref',{items:[first,message('m2','later content')]})
  const origin = { project:{id:'p'},projects:[{id:'q',name:'other'}],threads:[{id:'ref',projectId:'q',title:'Title'}], lang:'en' }
  const quote = await restoreReference(ref,{ ...origin,scoped:false })
  assert.match(quote.text,/initial/)
  assert.doesNotMatch(quote.text,/later content/)
  assert.equal(await restoreReference(ref,{ ...origin, scoped:true }), undefined)
})

test('UX-04 explicit new-chat selection survives restart, later history selection replaces it in each window', async t => {
  const { path } = fixture(t)
  for (const kind of ['runtime','project']) {
    const make = () => kind === 'runtime' ? new RuntimeDevelopmentViewStateStore({userDataPath:path})
      : new ProjectChatViewStateStore({userDataPath:path})
    const save = (s, patch) => kind === 'runtime' ? s.save('workspace:w1',{patch}) : s.save({projectId:'p1',patch})
    const get = s => s.get(kind === 'runtime' ? 'workspace:w1' : 'p1')
    const first = make()
    await save(first,{selectedThreadId:'a'})
    await save(first,{selectedThreadId:undefined})
    const second = make()
    const blank = await get(second)
    assert.equal(blank.newThreadSelected,true)
    assert.equal(blank.selectedThreadId,undefined)
    await save(second,{selectedThreadId:'b'})
    const b = await get(make())
    assert.equal(b.newThreadSelected,undefined)
    assert.equal(b.selectedThreadId,'b')
  }
})

test('UX-02 a receipt during revalidation cannot resurrect an accepted draft or a stale attachment', async () => {
  const { target, view, persisted } = mockScope()
  const drafts = new ComposerDrafts()
  await drafts.open(target('a'))
  const file = quoteFile({ name:'A.md',size:10,kind:'text',text:'old',mimeType:'text/plain' }, doc)
  drafts.edit('submitted', [file])
  const receipt = drafts.snapshot()
  await drafts.open(target('b'))
  let finish
  const opening = drafts.open(target('a', { restore: () => new Promise(resolve => { finish = resolve }) }))
  drafts.accept(receipt)
  finish(file)
  await opening
  assert.equal(view().text, '')
  assert.equal(view().files.length,0)
  assert.equal(drafts.has(receipt.target.key),false)
  assert.equal(persisted.has('a'),false)
})

test('UX-02 a missing file cannot shift a different attachment into the clipboard slot on a second switch', async () => {
  const { target, view } = mockScope()
  const drafts = new ComposerDrafts()
  await drafts.open(target('a'))
  const file = quoteFile({ name:'A.md',size:10,kind:'text',text:'file',mimeType:'text/plain' }, doc)
  const pasted = {id:'pasted',kind:'image',base64:'private'}
  drafts.edit('kept', [file,pasted])
  for (let i = 0; i < 2; i++) {
    await drafts.open(target('b'))
    await drafts.open(target('a'))
    assert.equal(view().missing,true)
    assert.deepEqual(view().files,[pasted])
  }
})

test('UX-04 migrate the legacy single draft before changing selection, never overwrite a newer draft after an interrupted migration', async t => {
  const { path, store } = fixture(t)
  let clearCount = 0
  const original = { draft:'legacy', selectedThreadId:'a' }
  const migrate = store.migrateLegacy(runtime, original, async () => {
    clearCount++
    assert.equal((await new ComposerDraftStore(path).request(runtime,read('a'))).text,'legacy')
    return { draft:'',selectedThreadId:'a' }
  })
  assert.equal(clearCount,0)
  await Promise.resolve()
  store.flush()
  assert.deepEqual(await migrate,{ draft:'',selectedThreadId:'a' })
  assert.equal(clearCount,1)
  assert.equal(await store.request(runtime,read('b')),null)
  assert.equal(await store.request(runtime,read()),null)
  const write = store.request(runtime,save('a','newer'))
  store.flush()
  await write
  await store.migrateLegacy(runtime, original, async () => ({ draft:'',selectedThreadId:'a' }))
  assert.equal((await store.request(runtime,read('a'))).text,'newer')
})
