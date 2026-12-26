import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { buildSync } = require('esbuild')
const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL('../src/components/bots/editor.ts', import.meta.url))],
  bundle: true, platform: 'node', format: 'cjs', write: false,
})
const loaded = { exports: {} }
Function('exports', 'module', 'require', outputFiles[0].text)(loaded.exports, loaded, require)
const { draftOf, nameError, modelOptions, memoryProjects, memoryCommand } = loaded.exports

const profile = {
  id: 'bot-a', name: 'North', role: 'Editor', instructions: 'Verify source links.',
  revision: 8, archived: true, modelPick: { backendId: 'codex', providerId: 'codex', anthropicModel: 'x' },
  unrelated: 'private',
}

test('copy carries only editable fields, requires a distinct name and leaves the original untouched', () => {
  const copy = draftOf(profile, true)
  assert.deepEqual(copy, { name: '', role: profile.role, instructions: profile.instructions, modelPick: profile.modelPick })
  assert.equal(profile.name, 'North')
  assert.equal(nameError(' north ', [profile]), 'duplicate')
  assert.equal(nameError('Ｎｏｒｔｈ', [profile]), 'duplicate')
  assert.equal(nameError('North', [profile], profile.id), undefined)
  for (const name of ['  ', 'north@home', 'a\nb', 'a\x7fb', 'a'.repeat(41)]) assert.equal(nameError(name, []), 'invalid')
})

test('CLI list narrows available models without substituting another account for a stale binding', () => {
  const rows = [
    { backendId: 'codex', providerId: 'codex', anthropicModelId: 'x', pickKey: 'cx' },
    { backendId: 'codex', providerId: 'custom', anthropicModelId: 'x', pickKey: 'custom' },
    { providerId: 'claude-native', anthropicModelId: 'y', pickKey: 'cy' },
  ]
  const result = modelOptions(rows, profile.modelPick)
  assert.deepEqual(result.tools, ['codex', 'claude-code'])
  assert.deepEqual(result.choices.map(row => row.pickKey), ['cx', 'custom'])
  assert.equal(result.selected.pickKey, 'cx')
  const stale = modelOptions(rows, { ...profile.modelPick, providerId: 'removed' })
  assert.equal(stale.selected, undefined)
  assert.equal(modelOptions(rows, { providerId: 'claude-native', anthropicModel: 'y' }).choices.length, 1)
})

test('memory scope excludes private working folders, never defaults a lost project to global', () => {
  const list = [{ id: 'project-a' }, { id: 'project-b' }, { id: 'bot-home:abc' }]
  assert.deepEqual(memoryProjects(list).map(p => p.id), ['project-a','project-b'])
  assert.deepEqual(memoryProjects(list, 'project-b'), [list[1]])
  assert.deepEqual(memoryProjects(list, 'missing'), [])
  assert.equal(memoryCommand(profile, { text: 'remember', projectId: 'missing' }, list), undefined)
  assert.equal(memoryCommand(profile, { text: ' '.repeat(1) }, list), undefined)
  assert.equal(memoryCommand(profile, { text: 'x'.repeat(2001) }, list), undefined)
  assert.deepEqual(memoryCommand(profile, { text: '  stable  ', sourceThreadId:'t', projectId: 'project-a' }, list),
    { kind: 'remember', id: 'bot-a', revision: 8, text: 'stable', sourceThreadId:'t', projectId:'project-a' })
  assert.deepEqual(memoryCommand(profile, { text:'new value', id:'note-1' }, list),
    { kind:'remember', id:'bot-a', revision:8, text:'new value', memoryId:'note-1' })
})

test('chat suggestions default to their project and never offer another project for a private source', () => {
  const projects = [{ id: 'a' }, { id: 'b' }, { id:'bot-home:a' }, { id:'missing', pathMissing:true }]
  const threads = [{ id: 't1', projectId: 'a' }, { id:'chat-bot', projectId:'bot-home:a' }]
  const suggestion = { sourceThreadId: 't1', text:'  Needs review  ' }
  const first = loaded.exports.reviewDraft(suggestion, threads)
  assert.deepEqual(first, { ...suggestion, projectId:'a' })
  assert.deepEqual(memoryProjects(projects, 'bot-home:a'), [])
  assert.deepEqual(memoryProjects(projects, 'missing'), [])
  assert.equal(loaded.exports.reviewDraft({ ...suggestion, sourceThreadId:'chat-bot' }, threads).projectId, undefined)
  assert.equal(loaded.exports.reviewDraft({ ...suggestion, projectId:'gone' }, []).projectId, 'gone')
  assert.equal(loaded.exports.reviewDraft(undefined, threads), undefined)
})

test('a relocated project cannot recover a paused note without approval for the current directory', () => {
  const projects = [{ id:'a', path:'/moved-a' }, { id:'b', path:'/project-b' }]
  const note = {
    id:'m1', text:'old instructions', projectId:'a', sourceThreadId:'t1', updatedAt:8,
    scopeUnavailable:true, allowScopeChange:true, approvedPath:'/moved-a',
  }
  const draft = loaded.exports.editMemory(note)
  assert.equal(memoryCommand(profile, draft, projects), undefined)
  assert.equal(memoryCommand(profile, { ...draft, text:'edited' }, projects), undefined)
  const approved = { ...draft, approvedPath:'/moved-a' }
  assert.deepEqual(memoryCommand(profile, approved, projects), {
    kind:'remember', id:'bot-a', revision:8, memoryId:'m1', projectId:'a', sourceThreadId:'t1',
    text:'old instructions', allowScopeChange:true,
  })
  // Replacing the directory again invalidates a prior click while the editor remains open.
  assert.equal(memoryCommand(profile, approved, [{ id:'a', path:'/another-root' }]), undefined)
  assert.equal(memoryCommand(profile, approved, []), undefined)
  assert.equal(memoryCommand(profile, { ...approved, projectId:undefined }, projects).allowScopeChange, undefined)
  assert.equal(memoryCommand(profile, { ...approved, projectId:'b', sourceThreadId:undefined }, projects).allowScopeChange, undefined)
  assert.equal(memoryCommand(profile, loaded.exports.editMemory({ ...note, scopeUnavailable:false }), projects).allowScopeChange, undefined)
})

test('bundled draft skill matches standalone instructions and accepts only valid suggestions',async()=>{
  const {readFileSync}=await import('node:fs')
  function loadDraft(file) {
    const {outputFiles}=buildSync({entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false})
    const mod={exports:{}}
    Function('module',outputFiles[0].text)(mod)
    return mod.exports
  }
  const {draftSkill}=loadDraft('electron/bot-draft-skill.ts')
  const {parseDraft}=loadDraft('src/bot-draft.ts')
  assert.equal(draftSkill.body,readFileSync('proposal/bot-creation/bot-draft/SKILL.md','utf8').split('---')[2].trim())
  const sample=draftSkill.body.split('\n').at(-1)
  assert.deepEqual(parseDraft('```bot-draft\n'+sample+'\n```'),JSON.parse(sample))
  assert.deepEqual(parseDraft('{"question":"用途？"}'),{question:'用途？'})
  for(const text of [sample.slice(0,-1),'{"question":"a","id":"x"}','{"name":"a"}','null','[1]'])assert.equal(parseDraft(text),undefined)
})
