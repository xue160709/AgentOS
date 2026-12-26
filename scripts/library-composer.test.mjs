import { strict as assert } from 'node:assert'
import test from 'node:test'
import { build } from 'esbuild'

const bundle = await build({
  stdin: {
    contents: [
      "export * from './src/components/chat/composer-references'",
      "export * from './src/components/chat/composer-drafts'",
      "export * from './src/components/chat/composer-suggestions'",
      "export * from './src/composer-draft'",
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  platform: 'node', format: 'esm', write: false, bundle: true,
})
const {
  quoteLibrary, draftReference, splitComposerReferences, libraryThreadAllowed, restoreReference, parseDraftRequest,
  getComposerTrigger, mentionQuery, buildComposerSuggestions, ComposerDrafts,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

const group = { kind: 'group', id: 'group-a' }
const doc = { kind: 'document', id: 'doc-b' }
const library = [{ ...group, name: '用户研究', detail: '8 份资料' }, { ...doc, name: '成果 P1.pdf', detail: '用户研究' }]
const suggestions = (query, results) => buildComposerSuggestions({ kind: 'mention', query }, null, [], [], s => s, {}, results)

test('library: @ category is only available in a normal main project, both prefixes accept spaces', () => {
  assert.equal(suggestions('', library).find(item => item.id === 'library')?.insertText, '@library:')
  assert.equal(suggestions('').some(item => item.id === 'library'), false)
  for (const input of ['参考@资料库：成果 P1', 'Please see @library:Research Results']) {
    const trigger = getComposerTrigger(input, input.length, input.length)
    assert.equal(trigger?.kind, 'mention')
    assert.deepEqual(mentionQuery(trigger.query), { filter:'library', term: input.includes('P1') ? '成果 P1' : 'Research Results' })
  }
  assert.deepEqual(suggestions('library:', library).map(row => row.item), library)
  assert.deepEqual(suggestions('研究', library).map(row => row.item), library)
  assert.deepEqual(suggestions('file:研究', library), [])
  assert.deepEqual(suggestions('chat:研究', library), [])
  assert.deepEqual(suggestions('library:'), [])
})

test('library: filter bot, app, website, archive and child conversations out of the main composer', () => {
  const base = { projectId: 'p', creationSource: { kind:'user' } }
  assert.equal(libraryThreadAllowed('p', undefined), true)
  assert.equal(libraryThreadAllowed('bot-home:b', undefined), false)
  assert.equal(libraryThreadAllowed('p', {projectId:'p'}), false)
  assert.equal(libraryThreadAllowed('p', base), true)
  for (const change of [
    { projectId: 'other' }, { bot: { active: { id:'b' } } }, { bot:{participants:[]} }, { archivedAt: 1 }, { purpose:'task-run' },
    { creationSource: { kind:'app-command' } }, { creationSource: { kind:'website' } },
    { creationSource: { kind:'user', parentThreadId:'parent' } }, { creationSource: { kind:'user', originThreadId:'source' } },
  ]) assert.equal(libraryThreadAllowed('p', { ...base, ...change }), false)
})

test('library: a missing reference survives draft edits until the user removes it, and is isolated by thread', async () => {
  const drafts = new ComposerDrafts()
  const draft = { version:'v1', text:'question', references:[{kind:'library',ref:doc}] }
  let visible
  const make = key => ({
    key, display: data => { visible = data }, failed:assert.fail, restore: async()=>undefined,
    port: async request => ({ ok:true, value: request.op==='read' && key==='thread' ? draft : null }),
  })
  await drafts.open(make('thread'))
  assert.equal(drafts.missingLibraryReference(), true)
  drafts.edit('question 2', visible.files)
  assert.equal(drafts.missingLibraryReference(), true)
  await drafts.open(make('other'))
  assert.equal(drafts.missingLibraryReference(), false)
  await drafts.open(make('thread'))
  assert.equal(visible.text, 'question 2')
  assert.equal(drafts.missingLibraryReference(), true)
  drafts.edit('question 2', [...visible.files])
  assert.equal(drafts.missingLibraryReference(), true)
  drafts.discardMissingReferences()
  assert.equal(drafts.missingLibraryReference(), false)
})

test('library: clear + retype, attach, remove and reload keep unresolved IDs until the same reference or explicit discard', async () => {
  const missing = { kind:'library', ref:doc }
  let persisted = { version:'v1', text:'initial', references:[missing] }
  let shown
  const target = {
    key:'thread', threadId:'thread', display: data=>{ shown=data }, failed:assert.fail, restore:async()=>undefined,
    port:async request=>{
      if(request.op==='save') {
        assert.deepEqual(parseDraftRequest(request), request)
        persisted = request.draft
      }
      return {ok:true, value:persisted}
    },
  }
  const drafts = new ComposerDrafts()
  await drafts.open(target)
  drafts.edit('',shown.files)
  assert.deepEqual(persisted.references,[missing])
  const ordinary = {id:'file',kind:'text',name:'manual.txt',text:'contents'}
  drafts.edit('rewritten',[ordinary])
  assert.deepEqual(persisted.references,[missing,{kind:'reselect'}])
  drafts.edit('rewritten',[])
  const anotherKind = quoteLibrary({...library[0],id:doc.id},'zh')
  const anotherId = quoteLibrary({...library[1],id:'doc-c'},'zh')
  drafts.edit('rewritten',[anotherKind,anotherId])
  assert.equal(drafts.missingLibraryReference(),true)
  assert.equal(drafts.reservedLibrarySlots([anotherKind,anotherId]),1)
  assert.equal(drafts.reservedLibrarySlots([quoteLibrary(library[1],'zh')]),0)
  drafts.edit('rewritten',[])
  const restart = new ComposerDrafts()
  await restart.open(target)
  assert.deepEqual(shown.files,[])
  assert.equal(restart.missingLibraryReference(),true)
  restart.edit('rewritten',[quoteLibrary(library[1],'zh')])
  assert.equal(restart.missingLibraryReference(),false)
  assert.deepEqual(persisted.references,[missing])
  await restart.open(target)
  restart.edit('rewritten',[ordinary])
  assert.equal(restart.missingLibraryReference(),true)
  const token = restart.snapshot()
  restart.discardMissingReferences()
  assert.equal(restart.current(token),false)
  assert.equal(restart.missingLibraryReference(),false)
  assert.deepEqual(persisted.references,[{kind:'reselect'}])
  assert.equal(persisted.text,'rewritten')
})

test('library: send only structured IDs for real library chips, never infer authority from a MIME type, ID or pasted prompt', () => {
  const chip = quoteLibrary(library[1], 'zh')
  const fake = { ...chip, text: '@library:成果 P1' }
  assert.equal(chip.text, undefined)
  assert.deepEqual(draftReference(chip), { kind: 'library', ref: doc })
  assert.deepEqual(draftReference(fake), { kind: 'reselect' })
  assert.deepEqual(splitComposerReferences([fake, quoteLibrary(library[0], 'en'), chip]), {
    attachments: [fake], libraryRefs:[group,doc],
  })
  assert.deepEqual(splitComposerReferences([fake]), { attachments:[fake], libraryRefs:[] })
})

test('library: draft contains only kind + ID, and never saves preview text or accepts arbitrary paths', async () => {
  const drafts = new ComposerDrafts()
  const writes = []
  await drafts.open({
    key:'p', threadId:'main-project-thread', display:()=>{}, failed:assert.fail, restore:async()=>undefined,
    port: async request => {
      if (request.op === 'save') writes.push(request)
      return {ok:true, value:null}
    },
  })
  drafts.edit('question', library.map(item => quoteLibrary(item, 'zh')))
  const saved = writes[0]
  assert.deepEqual(saved.draft.references, [{kind:'library',ref:group},{kind:'library',ref:doc}])
  assert.deepEqual(parseDraftRequest(saved), saved)
  assert.doesNotMatch(JSON.stringify(saved), /成果|用户研究|\.pdf/)
  for (const ref of [{ ...doc, name:'title' }, { ...doc, id:'/path' }, { ...doc, id:'' }, { ...doc, kind:'file' }]) {
    assert.equal(parseDraftRequest({ ...saved, draft:{...saved.draft,references:[{kind:'library',ref}]} }), null)
  }
})

test('library: restore re-resolves the exact project and ID, rejects stale replies and scoped windows', async t => {
  const old = globalThis.window
  t.after(() => { globalThis.window = old })
  const calls = []
  let results = library
  globalThis.window = { desktop:{ library:{ mentions: async (...args) => { calls.push(args); return results } } } }
  const source = { project: {id:'p'}, lang:'zh', scoped:false, libraryEnabled:true }
  const ref = {kind:'library', ref:doc}
  assert.equal((await restoreReference(ref, source)).name, library[1].name)
  assert.deepEqual(calls, [['p', '', [doc]]])
  assert.equal(await restoreReference(ref, {...source,scoped:true}), undefined)
  assert.equal(await restoreReference(ref, {...source,libraryEnabled:false}), undefined)
  assert.equal(await restoreReference(ref, {...source,bridge:{kind:'runtime'}}), undefined)
  assert.equal(calls.length, 1)
  results = [library[0]]
  assert.equal(await restoreReference(ref, source), undefined)
})
