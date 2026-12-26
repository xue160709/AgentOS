// Exercise the production dialog in isolation. Only the native directory picker and IPC are fakes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const dir = await mkdtemp(join(tmpdir(), 'agentos-project-settings-'))
const chrome = process.env.CHROME_BIN || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome')
const contents = `
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { I18nProvider, LOCALE_STORAGE_KEY } from './src/i18n/i18n'
import './src/theme/tokens.css'
import './src/styles/base.css'
import './src/styles/buttons.css'
import { ProjectSettingsDialog } from './src/components/ProjectSettingsDialog'
import { COLLECTION_ITEMS, collectionLibraries } from './src/project-app/collection'
import { parseWorkspaceCommand, applyWorkspaceCommand } from './src/workspace-commands'
import { useThreadDirectoryMissing } from './src/components/chat/thread-directory'
import { threadChatStore } from './src/components/chat/thread-chat-state-store'

const root = createRoot(document.querySelector('#app'))
const narrow = location.hash === '#narrow'
localStorage.setItem(LOCALE_STORAGE_KEY, narrow ? 'en' : 'zh')
for (const sheet of document.styleSheets) for (const rule of sheet.cssRules) {
  if (rule instanceof CSSMediaRule && rule.conditionText.includes('prefers-color-scheme: dark'))
    rule.media.mediaText = narrow ? 'all' : 'not all'
}
const saved = [], calls = []
let closed = false
const primary = '/Users/example/Projects/课程制作'
const secondary = '/Volumes/Media/素材库'
const source = '/Users/example/Projects/项目应用'
const picks = [undefined, primary, primary, secondary, source]
let secondaryOnline = true
window.desktop = {
  pickProjectDirectory: async () => picks.shift(),
  validateProjectPaths: async ([path]) => ({ [path]: path === secondary && secondaryOnline }),
  projectApp: async command => { calls.push(command); return {ok: true} },
}
const expect = (value, message) => { if (!value) throw Error(message) }
const get = name => document.querySelector('[data-testid="project-' + name + '"]')
const getCollection = name => document.querySelector('[data-testid="collection-' + name + '"]')
const tick = () => new Promise(resolve => setTimeout(resolve, 20))
const click = async name => { get(name).click(); await tick() }
const clickCollection = async name => { getCollection(name).click(); await tick() }
const choose = async value => {
  get('home').value = value
  get('home').dispatchEvent(new Event('change', { bubbles: true }))
  await tick()
}
let key = 0
const render = (props, strict = false) => {
  const tree = <I18nProvider>
    <ProjectSettingsDialog key={++key} canDevelop={true} onClose={() => closed=true}
      onSave={async (command, develop) => saved.push({command, develop})} {...props} />
  </I18nProvider>
  flushSync(() => root.render(strict ? <StrictMode>{tree}</StrictMode> : tree))
}
function ThreadInput({ id, linked }) {
  const project = { path: primary, pathMissing: true, space: {
    folders: linked ? [{ path: primary }, { path: secondary }] : [{ path: primary }],
  }}
  return <button disabled={useThreadDirectoryMissing(project, id)}>Send</button>
}
async function checkChatDirectory() {
  const select = async (id, linked = true) => {
    flushSync(() => root.render(<ThreadInput id={id} linked={linked} />))
    await tick()
  }
  const disabled = () => document.querySelector('#app button').disabled
  threadChatStore.set('old', { cwd: secondary, model: '', items: [] })
  await select('old')
  expect(!disabled(), 'online old chat blocked by missing primary')
  await select('new')
  expect(disabled(), 'new chat bypassed missing primary')
  await select(undefined)
  expect(disabled(), 'project home bypassed missing primary')
  await select('old', false)
  expect(disabled(), 'unlinked folder allowed')
  secondaryOnline = false
  await select('old')
  expect(disabled(), 'offline chat allowed')
  secondaryOnline = true
  window.dispatchEvent(new Event('focus'))
  await tick()
  expect(!disabled(), 'reconnected chat still blocked')
}
async function check() {
  await checkChatDirectory()
  render({})
  expect(get('settings').open && get('save').disabled, 'initial dialog')
  await click('folder-add')
  expect(!get('folder') && get('save').disabled, 'cancel must not apply a folder')
  await click('folder-add')
  expect(get('name').value === '课程制作' && !get('save').disabled, 'name defaults to primary')
  await click('folder-add')
  expect(document.querySelector('[role="alert"]') && document.querySelectorAll('li').length === 1, 'duplicate folder')
  await click('folder-add')
  await click('primary')
  const [nav, chat] = get('settings').querySelectorAll('.project-navigation-options input')
  expect(!nav.checked && chat.checked, 'regular defaults')
  nav.click()
  await tick()
  chat.click()
  await tick()
  await choose('create')
  expect(get('settings').textContent.includes('.agentos-home') &&
    get('settings').textContent.includes(narrow ? 'reused' : '复用'), 'source fallback missing')
  await click('save')
  expect(saved.length === 1 && saved[0].develop && saved[0].command.paths[0] === secondary, 'new project command')
  expect(saved[0].command.showInNavigation === true && saved[0].command.allowNewChat === false, 'navigation flags')
  await choose('import')
  expect(get('save').disabled, 'source is mandatory')
  await click('source')
  await click('save')
  expect(saved[1].command.source === source && !saved[1].develop, 'import command')
  await click('unlink')
  await choose('default')
  await click('save')
  expect(saved[2].command.paths.length === 1 && !('source' in saved[2].command), 'stale import field')
  get('settings').dispatchEvent(new Event('cancel', {cancelable: true}))
  expect(closed && saved.length === 3, 'cancel submitted the form')
  const paths = narrow ? ['/Users/example/Notes', '/Volumes/External/ReportArchive/December'] : [primary, secondary]
  const editing = {project: {id:'p', name:narrow ? 'Writing desk' : '课程制作', path:paths[0], space: {
    folders: paths.map((path, index) => ({ path, id:String(index), name:path.split('/').pop() })),
    home: { enabled:true, root:paths[0]+'/.agentos', appId:'sample' },
  }}}
  render(editing)
  get('actions').open = true
  for (const op of ['update','rollback','stop','revoke']) {
    await click(op)
    if (op === 'update' || op === 'rollback') {
      const status = get('settings').querySelector('[role="status"]').textContent
      expect(status.includes(narrow ? 'once project home opens successfully' : '项目首页打开成功后'), op + ' activation timing')
      expect(status.includes(op === 'update' ? narrow ? 'Build ready' : '已构建' : narrow ? 'previous version' : '上一版'), op + ' readiness')
    }
  }
  expect(calls.length === 4 && calls.every(c => c.projectId === 'p') && saved.length === 3, 'lifecycle handling')
  await choose('detach')
  await click('save')
  expect(saved[3].command.home === 'detach' && saved[3].command.projectId === 'p', 'detach wrong project')
  await choose('use')
  const relocated = '/Volumes/Remounted/Documents'
  picks.push('/Volumes/Remounted/First', relocated, '/Users/example/Unrelated')
  await click('relocate')
  await click('relocate')
  await click('primary')
  await click('save')
  expect(saved[4].command.paths[1] === relocated &&
    JSON.stringify(saved[4].command.folderIds) === JSON.stringify([null,'0']), 'relocation lost identity after reorder')
  await click('unlink')
  await click('folder-add')
  await click('save')
  expect(saved[5].command.paths[1] === '/Users/example/Unrelated' &&
    !('folderIds' in saved[5].command), 'new folder inherited removed identity')

  // Collection batch import checks
  const collectionRoot = '/Users/example/Collection'
  const libraryRoots = {
    agent: '/Users/example/newAgentOS',
    knowledge: '/Users/example/HCI知识库',
    hci: '/Users/example/new-hci',
  }
  const offline = new Set()
  window.desktop.validateProjectPaths = async paths => Object.fromEntries(paths.map(path => [path, !offline.has(path)]))
  const existingProjects = [
    { id: 'ex-name', name: '今天', path: '/Users/example/OtherToday' },
    {
      id: 'ex-path',
      name: 'ExistingWorld',
      path: collectionRoot + '/worldstate',
      space: { folders: [{ id: 'f0', path: collectionRoot + '/worldstate', name: 'worldstate' }] },
    },
    {
      id: 'ex-app',
      name: 'ExistingHci',
      path: '/Users/example/OtherHci',
      space: {
        folders: [{ id: 'f1', path: '/Users/example/OtherHci', name: 'OtherHci' }],
        home: { enabled: true, root: '/Users/example/OtherHci/.agentos', appId: 'intelligent.hci' },
      },
    },
  ]
  const skippedSlugs = new Set(['today', 'worldstate', 'hci'])
  const importedCalls = []
  const failedOnce = new Set(['reports', 'writing'])
  let inFlight = 0
  let maxInFlight = 0
  let cancelBlockedWhileBusy = false
  let checkedBusyLock = false
  const onImportItem = async (command, options) => {
    inFlight += 1
    if (inFlight > maxInFlight) maxInFlight = inFlight
    await new Promise(resolve => setTimeout(resolve, 5))
    if (!checkedBusyLock) {
      checkedBusyLock = true
      closed = false
      get('settings').dispatchEvent(new Event('cancel', { cancelable: true }))
      cancelBlockedWhileBusy = !closed && getCollection('submit').disabled
    }
    importedCalls.push({ command, preserveSelection: options.preserveSelection })
    const slug = command.source.split('/').pop()
    inFlight -= 1
    if (failedOnce.has(slug)) {
      failedOnce.delete(slug)
      throw new Error('simulated failure for ' + slug)
    }
  }
  const savedBeforeCollection = saved.length
  render({ initialPath: primary, projects: existingProjects, onImportItem }, true)
  expect(!get('collection-open'), 'collection entry must be hidden for initialPath')
  render({ ...editing, projects: existingProjects, onImportItem }, true)
  expect(!get('collection-open'), 'collection entry must be hidden when editing existing project')
  render({ projects: existingProjects }, true)
  expect(!get('collection-open'), 'collection entry must be hidden without onImportItem')
  render({ projects: existingProjects, onImportItem }, true)
  expect(Boolean(get('collection-open')), 'collection entry missing in new project dialog')
  await click('collection-open')
  const noticeText = getCollection('permissions-notice').textContent
  expect(noticeText.includes('reading') && noticeText.includes('writing') &&
    noticeText.includes(narrow ? 'never grants permissions silently' : '不会静默授权'), 'permission notice incomplete')
  const scopeOf = key => getCollection('pick-' + key).closest('li').querySelector('.project-collection-scope').textContent
  expect(scopeOf('agent').includes('本体') && scopeOf('agent').includes('18'), 'agent scope must include 本体 (18 projects)')
  expect(scopeOf('knowledge').includes('本体') && scopeOf('knowledge').includes('世界状态') && scopeOf('knowledge').includes('2'),
    'knowledge scope must include 世界状态 and 本体 (2 projects)')
  expect(!scopeOf('hci').includes('本体') && scopeOf('hci').includes('1'), 'hci scope must not include 本体')
  expect(getCollection('item-ontology').textContent.includes('HCI知识库 + newAgentOS'),
    'ontology item must display dual library labels in order')
  expect(getCollection('submit').disabled, 'no collection root selected')
  picks.push(collectionRoot, libraryRoots.agent, libraryRoots.knowledge, libraryRoots.hci)
  await clickCollection('pick-root')
  expect(getCollection('submit').disabled, 'no source folders selected')
  await clickCollection('pick-agent')
  expect(!getCollection('submit').disabled && getCollection('item-ontology').dataset.status === 'missing',
    'agent-only projects must be available without the knowledge folder')
  await clickCollection('pick-knowledge')
  expect(!getCollection('submit').disabled && getCollection('item-hci').dataset.status === 'skipped',
    'missing new-hci must not obscure the existing HCI project')
  await clickCollection('pick-hci')
  expect(!getCollection('submit').disabled, 'submit should enable after all 4 folders are picked')
  for (const slug of skippedSlugs) {
    expect(getCollection('item-' + slug).dataset.status === 'skipped', 'expected existing project to be skipped: ' + slug)
  }
  closed = false
  await clickCollection('submit')
  const waitDone = async () => {
    for (let i = 0; i < 200; i += 1) {
      if (!document.querySelector('[aria-busy="true"]')) break
      await tick()
    }
  }
  await waitDone()
  expect(maxInFlight === 1, 'collection submit must be strictly serial')
  expect(cancelBlockedWhileBusy, 'dialog must lock cancel and submit while importing')
  expect(!closed && saved.length === savedBeforeCollection, 'collection import must not call onSave or auto-close')
  expect(importedCalls.length === COLLECTION_ITEMS.length - skippedSlugs.size, 'wrong first-pass import count')
  expect(importedCalls[0].command.source.endsWith('/reports') && importedCalls[0].preserveSelection === false,
    'first attempted item must request preserveSelection:false')
  expect(importedCalls[1].command.source.endsWith('/quote') && importedCalls[1].preserveSelection === false,
    'first successful item after an earlier failure must still request preserveSelection:false')
  expect(importedCalls.slice(2).every(call => call.preserveSelection === true),
    'all items after first success must request preserveSelection:true')
  for (const { command } of importedCalls) {
    const slug = command.source.split('/').pop()
    const item = COLLECTION_ITEMS.find(entry => entry.slug === slug)
    expect(Boolean(item) && !skippedSlugs.has(slug), 'submitted unexpected or skipped slug: ' + slug)
    expect(command.type === 'project.configure' && command.home === 'import' && !command.projectId, 'invalid command shape')
    expect(command.name === item.name, 'command name must be Chinese item name')
    expect(command.collectionRoot === collectionRoot, 'missing collectionRoot')
    const expectedLibraries = slug === 'ontology' ? ['knowledge', 'agent'] : [item.library]
    expect(JSON.stringify(collectionLibraries(item)) === JSON.stringify(expectedLibraries), 'collectionLibraries mismatch for ' + slug)
    const expectedPaths = [collectionRoot + '/' + slug, ...expectedLibraries.map(lib => libraryRoots[lib])]
    expect(JSON.stringify(command.paths) === JSON.stringify(expectedPaths),
      'invalid paths for ' + slug + ': ' + JSON.stringify(command.paths))
    expect(parseWorkspaceCommand(command).ok, 'submitted command must pass parseWorkspaceCommand: ' + slug)
  }
  const ontologyCall = importedCalls.find(({ command }) => command.source.endsWith('/ontology'))
  expect(Boolean(ontologyCall) && JSON.stringify(ontologyCall.command.paths) === JSON.stringify([
    collectionRoot + '/ontology', libraryRoots.knowledge, libraryRoots.agent,
  ]), 'ontology must submit exact paths [ontology, knowledge, agent]')
  // Verify strict path count & duplicate folder rejection in workspace command parse + apply
  expect(!parseWorkspaceCommand({
    type: 'project.configure', name: '本体', home: 'import', collectionRoot,
    source: collectionRoot + '/ontology', paths: [collectionRoot + '/ontology', libraryRoots.knowledge],
  }).ok, 'ontology with 2 paths must be rejected')
  expect(!parseWorkspaceCommand({
    type: 'project.configure', name: '本体', home: 'import', collectionRoot,
    source: collectionRoot + '/ontology',
    paths: [collectionRoot + '/ontology', libraryRoots.knowledge, libraryRoots.agent, libraryRoots.hci],
  }).ok, 'ontology with 4 paths must be rejected')
  expect(!parseWorkspaceCommand({
    type: 'project.configure', name: '世界状态', home: 'import', collectionRoot,
    source: collectionRoot + '/worldstate',
    paths: [collectionRoot + '/worldstate', libraryRoots.knowledge, libraryRoots.agent],
  }).ok, 'non-ontology item with 3 paths must be rejected')
  const emptyWs = {
    projects: [], threads: [], runtimeDefinitions: [], activeProjectId: '', activeThreadId: '',
    activeWorkspaceTabId: '', activeLocalAppTabId: '', projectHomeViewModes: {},
    sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: [] },
  }
  const makeSpace = (paths, appId) => ({
    folders: paths.map((p, i) => ({ id: 'f' + i, path: p, name: p.split('/').pop() })),
    home: { root: paths[0] + '/.agentos', appId, enabled: true },
  })
  expect(!applyWorkspaceCommand(emptyWs, ontologyCall.command, {
    now: 1, createProjectId: () => 'p-dup',
    preparedSpace: makeSpace([collectionRoot + '/ontology', libraryRoots.knowledge, libraryRoots.knowledge + '/'], 'intelligent.ontology'),
  }).ok, 'applyWorkspaceCommand must reject duplicate folders for ontology')
  expect(!applyWorkspaceCommand(emptyWs, ontologyCall.command, {
    now: 1, createProjectId: () => 'p-two',
    preparedSpace: makeSpace([collectionRoot + '/ontology', libraryRoots.knowledge], 'intelligent.ontology'),
  }).ok, 'applyWorkspaceCommand must reject 2 folders for ontology')
  const reportsCall = importedCalls.find(({ command }) => command.source.endsWith('/reports'))
  expect(!applyWorkspaceCommand(emptyWs, reportsCall.command, {
    now: 1, createProjectId: () => 'p-three',
    preparedSpace: makeSpace([collectionRoot + '/reports', libraryRoots.agent, libraryRoots.knowledge], 'intelligent.reports'),
  }).ok, 'applyWorkspaceCommand must reject 3 folders for non-ontology item')
  expect(getCollection('item-reports').dataset.status === 'failed' &&
    getCollection('item-writing').dataset.status === 'failed', 'failed items should be marked failed')
  // Retry failed items only
  const beforeRetryCount = importedCalls.length
  await clickCollection('submit')
  await waitDone()
  const retryCalls = importedCalls.slice(beforeRetryCount)
  expect(retryCalls.length === 2 && retryCalls.every(call => call.preserveSelection === true),
    'retry must submit only failed items with preserveSelection:true')
  expect(getCollection('item-reports').dataset.status === 'imported' &&
    getCollection('item-writing').dataset.status === 'imported', 'retried items should be imported')
  const colDialog = get('settings')
  const colFieldset = colDialog.querySelector('fieldset')
  const colScroller = colFieldset.parentElement
  const colFooter = colDialog.querySelector('footer')
  expect(colScroller.getBoundingClientRect().bottom <= colFooter.getBoundingClientRect().top, 'collection footer overlap')
  expect(colFieldset.scrollWidth <= colFieldset.clientWidth + 1, 'collection fieldset overflow')
  expect(colDialog.scrollWidth <= colDialog.clientWidth + 1, 'collection dialog overflow')
  expect(getCollection('done').getBoundingClientRect().bottom <= window.innerHeight, 'collection footer outside window')
  await clickCollection('done')
  expect(closed, 'done button must close dialog')

  // UX-16. Re-enter with the actual workspace command results, including duplicate checks.
  let partialState = emptyWs
  const partialCalls = []
  const importAvailable = async command => {
    const slug = command.source.split('/').pop()
    const applied = applyWorkspaceCommand(partialState, command, {
      now: 1, createProjectId: () => 'partial-' + slug,
      preparedSpace: makeSpace(command.paths, 'intelligent.' + slug),
    })
    expect(applied.ok, 'invalid partial import: ' + slug)
    partialCalls.push(slug)
    partialState = applied.state
  }
  const enterPartial = async () => {
    render({ projects: partialState.projects, onImportItem: importAvailable }, true)
    await click('collection-open')
  }
  const chooseFolders = async (...keys) => {
    for (const key of keys) {
      picks.push(key === 'root' ? collectionRoot : libraryRoots[key])
      await clickCollection('pick-' + key)
    }
  }
  await enterPartial()
  await clickCollection('clear')
  await chooseFolders('root', 'agent', 'knowledge')
  expect(getCollection('submit').textContent.includes(narrow ? 'Import 19' : '先导入 19 项'), 'partial import action')
  expect(getCollection('summary').textContent.includes('HCI') && getCollection('summary').textContent.includes('new-hci'),
    'HCI gap must be visible before submitting')
  expect(getCollection('item-hci').dataset.status === 'missing', 'HCI incorrectly available')
  const summaryRect = getCollection('summary').getBoundingClientRect()
  const submitRect = getCollection('submit').getBoundingClientRect()
  expect(summaryRect.top >= 0 && summaryRect.bottom < submitRect.top && submitRect.bottom <= innerHeight &&
    submitRect.right <= innerWidth, 'partial summary or submit button is obscured')
  expect(getCollection('item-hci').closest('details').open &&
    getCollection('item-hci').closest('details') !== getCollection('item-ontology').closest('details'),
    'missing projects should be listed separately from available projects')
  await clickCollection('submit')
  await waitDone()
  expect(partialCalls.length === 19 && !partialCalls.includes('hci'), 'must add all except HCI')
  expect(getCollection('submit').disabled && !getCollection('done'), 'do not present a partial result as complete')
  await clickCollection('close')
  await enterPartial()
  expect(getCollection('pick-root').closest('li').textContent.includes(collectionRoot) &&
    getCollection('pick-agent').closest('li').textContent.includes(libraryRoots.agent) &&
    getCollection('pick-knowledge').closest('li').textContent.includes(libraryRoots.knowledge),
    're-opening must keep selected folders')
  expect(getCollection('item-ontology').dataset.status === 'skipped', 'must skip existing ontology')
  await clickCollection('pick-knowledge')
  expect(getCollection('pick-knowledge').closest('li').textContent.includes(libraryRoots.knowledge),
    'canceling a picker lost the previous selection')
  await chooseFolders('hci')
  expect(getCollection('submit').textContent.includes('1'), 'expected one fill-in item')
  await clickCollection('submit')
  await waitDone()
  expect(partialCalls.length === 20 && partialCalls.at(-1) === 'hci', 'only HCI should be added on re-entry')
  await enterPartial()
  expect(getCollection('done') && !getCollection('submit') && partialCalls.length === 20,
    'all projects present: no third submission')
  expect(getCollection('summary').textContent.includes(narrow ? '20 existing' : '已存在 20 项'),
    'no-op still needs the correct summary')

  // An offline folder affects only its dependents. Retry failures and new items together once.
  partialState = emptyWs
  partialCalls.length = 0
  let failQuote = true
  render({ projects: [], onImportItem: async command => {
    if (failQuote && command.name === '金句') { failQuote = false; throw Error('simulated failure') }
    await importAvailable(command)
  } }, true)
  await click('collection-open')
  await clickCollection('clear')
  await chooseFolders('root', 'agent', 'hci')
  expect(getCollection('item-ontology').dataset.status === 'missing' &&
    getCollection('item-worldstate').dataset.status === 'missing', 'knowledge required for both projects')
  offline.add(libraryRoots.hci)
  await clickCollection('submit')
  await waitDone()
  expect(partialCalls.length === 16 && getCollection('item-hci').dataset.status === 'missing' &&
    getCollection('item-quote').dataset.status === 'failed', 'partial failure and offline directory must be distinct')
  offline.clear()
  await chooseFolders('hci', 'knowledge')
  await clickCollection('submit')
  await waitDone()
  expect(partialCalls.length === 20 && new Set(partialCalls).size === 20 &&
    partialCalls.slice(-4).join() === 'quote,worldstate,ontology,hci', 'wrong recovery queue')
  expect(calls.length === 4, 'collection import must never request an app grant or read data')

  // Verify an already-submitted queue still completes serially if the first import unmounts the dialog (e.g. 0 -> 1 project switch).
  const unmountCalls = []
  let unmountInFlight = 0
  let unmountMaxInFlight = 0
  const onUnmountImportItem = async (command, options) => {
    unmountInFlight += 1
    if (unmountInFlight > unmountMaxInFlight) unmountMaxInFlight = unmountInFlight
    await new Promise(resolve => setTimeout(resolve, 2))
    unmountCalls.push({ command, preserveSelection: options.preserveSelection })
    if (unmountCalls.length === 1) {
      render({
        projects: [{ id: 'first-imported', name: command.name, path: command.paths[0] }],
        onImportItem: onUnmountImportItem,
      }, true)
      await tick()
    }
    unmountInFlight -= 1
  }
  render({ projects: [], onImportItem: onUnmountImportItem }, true)
  await click('collection-open')
  picks.push(collectionRoot, libraryRoots.agent, libraryRoots.knowledge, libraryRoots.hci)
  await clickCollection('pick-root')
  await clickCollection('pick-agent')
  await clickCollection('pick-knowledge')
  await clickCollection('pick-hci')
  await clickCollection('submit')
  for (let i = 0; i < 200; i += 1) {
    if (unmountCalls.length === COLLECTION_ITEMS.length && unmountInFlight === 0) break
    await tick()
  }
  expect(unmountMaxInFlight === 1, 'unmounted collection import must remain serial')
  expect(unmountCalls.length === COLLECTION_ITEMS.length, 'collection queue must finish after dialog unmount')
  expect(unmountCalls[0].preserveSelection === false &&
    unmountCalls.slice(1).every(call => call.preserveSelection === true),
    'unmounted collection queue must preserve selection after first success')

  render(editing)
  const dialog = get('settings')
  get('actions').open = true
  const fieldset = dialog.querySelector('fieldset')
  expect(innerWidth === (narrow ? 390 : 920), 'incorrect viewport width')
  const scroller = fieldset.parentElement
  const footer = dialog.querySelector('footer')
  expect(scroller.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top, 'footer overlap')
  scroller.scrollTop = scroller.scrollHeight
  const revoke = get('revoke').getBoundingClientRect()
  expect(revoke.height > 0 && revoke.bottom <= scroller.getBoundingClientRect().bottom, 'last control obscured')
  expect(fieldset.scrollWidth <= fieldset.clientWidth + 1, 'fieldset overflow')
  expect(dialog.scrollWidth <= dialog.clientWidth + 1, 'dialog overflow')
  expect(get('save').getBoundingClientRect().bottom <= window.innerHeight, 'footer outside window')
  expect(document.documentElement.scrollWidth <= innerWidth, 'workspace overflow')
  expect(getComputedStyle(document.documentElement).colorScheme.includes(narrow ? 'dark' : 'light'), 'theme mismatch')
  parent.postMessage('PASS', '*')
}
check().catch(error => parent.postMessage('FAIL ' + error.message, '*'))
`
await build({
  stdin: { contents, loader: 'tsx', resolveDir: process.cwd() },
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{}' }, jsx: 'automatic', logOverride: { 'duplicate-object-key': 'silent' },
  outfile: join(dir, 'dialog.js'), bundle: true,
})
const css = await readFile(join(dir, 'dialog.css'), 'utf8')
await writeFile(join(dir, 'dialog.html'), '<!doctype html><meta charset="utf-8"><style>' + css +
  '</style><div id="app"></div><script>window.onerror = msg => parent.postMessage("Error " + msg, "*")</script><script src="dialog.js"></script>')
for (const [mode, size] of [['narrow','390,600'], ['wide','920,760']]) {
  // Headless Chrome can clamp the top-level viewport independently of the PNG size.
  const [width, height] = size.split(',')
  await writeFile(join(dir, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Loading</title>' +
    '<style>body{margin:0}iframe{border:0;display:block}</style><script>onmessage = event => { if (event.source === frames[0]) document.title = event.data }</script>' +
    '<iframe width="' + width + '" height="' + height + '" src="dialog.html#' + mode + '"></iframe>')
  const file = join(dir, mode + '.png')
  const output = execFileSync(chrome, [
    '--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking', '--virtual-time-budget=5000',
    '--user-data-dir=' + join(dir, mode), '--window-size=' + size, '--screenshot=' + file, '--dump-dom',
    pathToFileURL(join(dir, 'index.html')).href + '#' + mode,
  ], { timeout: 30000, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] })
  console.log(file)
  assert.equal(output.match(/<title>(.*?)<\/title>/)?.[1], 'PASS')
}
