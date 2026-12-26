// Host collection import verification: real esbuild bundle of collection table,
// workspace command parser/applier, and prepareProjectSpace against temp disk fixtures.
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'agentos-collection-')))
after(() => rmSync(temp, { recursive: true, force: true }))

const bundle = join(temp, 'collection-host.mjs')
await build({
  stdin: {
    contents: [
      `export * from './src/project-app/collection.ts'`,
      `export * from './src/project-app/collection-import.ts'`,
      `export * from './src/project-app/contract.ts'`,
      `export * from './src/workspace-commands.ts'`,
      `export * from './electron/project-app/source.ts'`,
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'esm',
})

const {
  COLLECTION_ITEMS,
  collectionAppId,
  collectionLibraries,
  collectionPermissions,
  planCollectionImport,
  normalizeProjectSpace,
  parseWorkspaceCommand,
  applyWorkspaceCommand,
  workspaceCommandApplied,
  prepareProjectSpace,
} = await import(pathToFileURL(bundle).href)

const appEntry = (title) => `import { Page } from '@agentos/ui'
export default function App() { return <Page title=${JSON.stringify(title)} /> }
`

function writeCollectionApp(slugDir, manifest) {
  const appRoot = join(slugDir, '.agentos')
  mkdirSync(join(appRoot, 'client'), { recursive: true })
  writeFileSync(join(appRoot, 'agentos.json'), JSON.stringify(manifest, null, 2) + '\n')
  writeFileSync(join(appRoot, 'client', 'App.tsx'), appEntry(manifest.name))
}

function createCollectionFixture() {
  const root = mkdtempSync(join(temp, 'fixture-'))
  const collectionRoot = join(root, 'reading-writing-collection')
  const libraries = {
    agent: join(root, 'newAgentOS'),
    knowledge: join(root, 'HCI知识库'),
    hci: join(root, 'new-hci'),
  }
  mkdirSync(collectionRoot, { recursive: true })
  for (const dir of Object.values(libraries)) mkdirSync(dir, { recursive: true })

  for (const item of COLLECTION_ITEMS) {
    const slugDir = join(collectionRoot, item.slug)
    writeCollectionApp(slugDir, {
      id: `intelligent.${item.slug}`,
      name: item.name,
      version: '1.0.0',
      api: 1,
      permissions: item.slug === 'writing' ? ['reading', 'writing'] : ['reading'],
    })
  }
  return { root, collectionRoot, libraries }
}

function createWorkspaceState(projects = []) {
  return {
    projects,
    threads: [],
    runtimeDefinitions: [],
    activeProjectId: projects[0]?.id ?? '',
    activeThreadId: '',
    activeWorkspaceTabId: '',
    activeLocalAppTabId: '',
    projectHomeViewModes: {},
    sidebarPrefs: {
      collapsed: false,
      collapsedProjectIds: [],
      projectOrderIds: projects.map((project) => project.id),
    },
  }
}

function makeCommand(collectionRoot, libraries, item, overrides = {}) {
  const slugDir = join(collectionRoot, item.slug)
  return {
    type: 'project.configure',
    name: item.name,
    paths: [slugDir, ...collectionLibraries(item).map((library) => libraries[library])],
    home: 'import',
    source: slugDir,
    collectionRoot,
    ...overrides,
  }
}

function snapshotTree(dir) {
  const out = []
  const walk = (current, prefix = '') => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      out.push(`${entry.isDirectory() ? 'd' : entry.isSymbolicLink() ? 'l' : 'f'}:${rel}`)
      if (entry.isDirectory()) walk(join(current, entry.name), rel)
    }
  }
  walk(dir)
  return out
}

test('COLLECTION_ITEMS defines the exact 24 ordered reading/writing collection projects', () => {
  assert.deepEqual(COLLECTION_ITEMS, [
    { slug: 'today', name: '今天', library: 'agent' },
    { slug: 'reports', name: '日报', library: 'agent' },
    { slug: 'quote', name: '金句', library: 'agent' },
    { slug: 'research', name: '研究', library: 'agent' },
    { slug: 'attention', name: '关注', library: 'agent' },
    { slug: 'novelty', name: '发现', library: 'agent' },
    { slug: 'trend', name: '趋势', library: 'agent' },
    { slug: 'worldstate', name: '世界状态', library: 'knowledge' },
    { slug: 'future', name: '未来', library: 'agent' },
    { slug: 'need', name: '痛点库', library: 'agent' },
    { slug: 'opportunity', name: '机会', library: 'agent' },
    { slug: 'ontology', name: '本体', library: 'knowledge' },
    { slug: 'hci', name: 'HCI', library: 'hci' },
    { slug: 'pitches', name: '选题', library: 'agent' },
    { slug: 'calendar', name: '运行日历', library: 'agent' },
    { slug: 'note', name: '读书笔记', library: 'agent' },
    { slug: 'desk', name: '书桌', library: 'agent' },
    { slug: 'decisions', name: '我的判断', library: 'agent' },
    { slug: 'followers', name: '粉丝看板', library: 'agent' },
    { slug: 'people', name: '人物', library: 'agent' },
    { slug: 'deep', name: '深读原文库', library: 'agent' },
    { slug: 'monthly', name: '月度分析', library: 'agent' },
    { slug: 'inspiration', name: '创意库', library: 'agent' },
    { slug: 'writing', name: '写作', library: 'agent' },
  ])
  assert.equal(collectionAppId('today'), 'intelligent.today')
  assert.deepEqual(collectionPermissions('today'), ['reading'])
  assert.deepEqual(collectionPermissions('writing'), ['reading', 'writing'])
  for (const item of COLLECTION_ITEMS) {
    assert.deepEqual(
      collectionLibraries(item),
      item.slug === 'ontology' ? ['knowledge', 'agent'] : [item.library],
    )
  }
})

test('imports all 24 collection projects cleanly without mutating any source directory', () => {
  const { root, collectionRoot, libraries } = createCollectionFixture()
  const beforeTree = snapshotTree(root)

  // Pre-existing project using the shared agent library root must not block collection imports.
  let state = createWorkspaceState([
    {
      id: 'existing-lib',
      name: '原有资料库',
      path: libraries.agent,
      createdAt: 1,
      updatedAt: 1,
    },
  ])

  let seq = 0
  for (const item of COLLECTION_ITEMS) {
    const raw = makeCommand(collectionRoot, libraries, item)
    const parsed = parseWorkspaceCommand(raw)
    assert.equal(parsed.ok, true, `parse failed for ${item.slug}: ${parsed.message}`)
    assert.equal(parsed.command.collectionRoot, collectionRoot)

    const expectedLibraries = item.slug === 'ontology' ? ['knowledge', 'agent'] : [item.library]
    const expectedPaths = [join(collectionRoot, item.slug), ...expectedLibraries.map((lib) => libraries[lib])]
    const preparedSpace = prepareProjectSpace(parsed.command)
    assert.deepEqual(
      preparedSpace.folders.map((folder) => folder.path),
      expectedPaths,
    )
    assert.deepEqual(preparedSpace.home, {
      root: join(collectionRoot, item.slug, '.agentos'),
      appId: `intelligent.${item.slug}`,
      enabled: true,
    })
    assert.ok(normalizeProjectSpace(preparedSpace, preparedSpace.folders[0].path))

    const applied = applyWorkspaceCommand(state, parsed.command, {
      now: 100 + seq,
      createProjectId: () => `proj-${++seq}`,
      preparedSpace,
    })
    assert.equal(applied.ok, true, `apply failed for ${item.slug}: ${applied.message}`)
    assert.equal(applied.changed, true)
    assert.equal(workspaceCommandApplied(applied.state, parsed.command, applied.projectId), true)
    state = applied.state
  }

  assert.equal(state.projects.length, 25)
  const ontologyProject = state.projects.find((project) => project.name === '本体')
  assert.deepEqual(
    ontologyProject.space.folders.map((folder) => folder.path),
    [join(collectionRoot, 'ontology'), libraries.knowledge, libraries.agent],
  )
  for (const project of state.projects) {
    if (project.id === 'existing-lib' || project.name === '本体') continue
    assert.equal(project.space.folders.length, 2, `unexpected folder count for ${project.name}`)
  }
  assert.deepEqual(snapshotTree(root), beforeTree)
})

test('UX-16 imports 23, fills only HCI and then imports nothing, with all sources unchanged', () => {
  const { root, collectionRoot, libraries } = createCollectionFixture()
  for (const folder of Object.values(libraries)) writeFileSync(join(folder, 'private.txt'), 'fixture')
  const snapshot = () => snapshotTree(root).map(entry => entry.startsWith('f:')
    ? [entry, readFileSync(join(root, entry.slice(2)), 'utf8')] : entry)
  const before = snapshot()
  let state = createWorkspaceState()
  const run = roots => {
    const rows = planCollectionImport(roots, state.projects)
    const imported = []
    for (const { item, command } of rows) {
      if (!command) continue
      const parsed = parseWorkspaceCommand(command)
      assert.ok(parsed.ok, item.slug)
      const result = applyWorkspaceCommand(state, parsed.command, {
        createProjectId: () => 'added-' + item.slug,
        now: 1,
        preparedSpace: prepareProjectSpace(parsed.command),
      })
      assert.ok(result.ok, item.slug)
      state = result.state
      imported.push(item.slug)
    }
    return imported
  }
  const all = { collection: collectionRoot, ...libraries }
  assert.deepEqual(run({ ...all, hci: '' }), COLLECTION_ITEMS.map(item => item.slug).filter(slug => slug !== 'hci'))
  assert.deepEqual(run(all), ['hci'])
  assert.deepEqual(run(all), [])
  assert.equal(state.projects.length, 24)
  assert.deepEqual(snapshot(), before)
})

test('UX-16 checks each dependency, including both ontology folders, and skips duplicates first', () => {
  const all = { collection: '/apps', agent: '/agent', knowledge: '/knowledge', hci: '/hci' }
  for (const [missing, expected] of [
    [['collection'], 0], [['knowledge'], 22], [['agent'], 2], [['agent', 'knowledge'], 1],
    [['knowledge', 'hci'], 21], [['agent', 'hci'], 1], [['agent', 'knowledge', 'hci'], 0],
  ]) {
    const roots = { ...all }
    for (const key of missing) roots[key] = ''
    const plan = planCollectionImport(roots, [])
    assert.equal(plan.filter(row => row.command).length, expected)
    const ontology = plan.find(row => row.item.slug === 'ontology')
    assert.equal(ontology.command, null)
    assert.deepEqual(ontology.missing, ['collection', 'knowledge', 'agent'].filter(key => missing.includes(key)))
  }
  const projects = [{ name: '其他', path: '/other', space: { folders: [{ path: '/apps/ontology/' }] } }]
  const row = planCollectionImport({ ...all, knowledge: '' }, projects).find(row => row.item.slug === 'ontology')
  assert.equal(row.command, null)
  assert.equal(row.skipReason, 'path')
  assert.deepEqual(row.missing, [])
})

test('normalizes a symlinked collectionRoot parent while accepting reversed writing permissions', () => {
  const { root, collectionRoot, libraries } = createCollectionFixture()
  const aliasRoot = join(root, 'collection-alias')
  symlinkSync(collectionRoot, aliasRoot)

  const writing = COLLECTION_ITEMS.find((entry) => entry.slug === 'writing')
  writeCollectionApp(join(collectionRoot, 'writing'), {
    id: 'intelligent.writing',
    name: '写作',
    version: '1.0.0',
    api: 1,
    permissions: ['writing', 'reading'],
  })

  const raw = makeCommand(aliasRoot, libraries, writing)
  const parsed = parseWorkspaceCommand(raw)
  assert.equal(parsed.ok, true, parsed.message)

  const preparedSpace = prepareProjectSpace(parsed.command)
  assert.equal(preparedSpace.folders[0].path, join(collectionRoot, 'writing'))
  assert.equal(preparedSpace.home.root, join(collectionRoot, 'writing', '.agentos'))
  assert.equal(preparedSpace.home.appId, 'intelligent.writing')
})

test('parseWorkspaceCommand strictly validates collectionRoot and leaves ordinary configure intact', () => {
  const { collectionRoot, libraries } = createCollectionFixture()
  const today = COLLECTION_ITEMS[0]
  const worldstate = COLLECTION_ITEMS.find((entry) => entry.slug === 'worldstate')
  const ontology = COLLECTION_ITEMS.find((entry) => entry.slug === 'ontology')

  const invalidCases = [
    makeCommand(collectionRoot, libraries, today, { extraField: 'nope' }),
    makeCommand(collectionRoot, libraries, today, { collectionRoot: '' }),
    makeCommand(collectionRoot, libraries, today, { collectionRoot: '   ' }),
    makeCommand(collectionRoot, libraries, today, { collectionRoot: 123 }),
    makeCommand(collectionRoot, libraries, today, { collectionRoot: `${collectionRoot}\0` }),
    makeCommand(collectionRoot, libraries, today, { projectId: 'existing-1' }),
    makeCommand(collectionRoot, libraries, today, { projectId: 'existing-1', folderIds: ['f1', null] }),
    makeCommand(collectionRoot, libraries, today, { home: 'create', source: undefined }),
    makeCommand(collectionRoot, libraries, today, { home: 'default', source: undefined }),
    makeCommand(collectionRoot, libraries, today, { paths: [join(collectionRoot, 'today')] }),
    makeCommand(collectionRoot, libraries, today, { paths: [join(collectionRoot, 'today'), libraries.agent, libraries.hci] }),
    makeCommand(collectionRoot, libraries, worldstate, { paths: [join(collectionRoot, 'worldstate'), libraries.knowledge, libraries.agent] }),
    makeCommand(collectionRoot, libraries, ontology, { paths: [join(collectionRoot, 'ontology')] }),
    makeCommand(collectionRoot, libraries, ontology, { paths: [join(collectionRoot, 'ontology'), libraries.knowledge] }),
    makeCommand(collectionRoot, libraries, ontology, { paths: [join(collectionRoot, 'ontology'), libraries.knowledge, libraries.agent, libraries.hci] }),
    makeCommand(collectionRoot, libraries, today, { name: '不在清单中的名字' }),
  ]

  for (const bad of invalidCases) {
    const parsed = parseWorkspaceCommand(bad)
    assert.equal(parsed.ok, false, `expected invalid command: ${JSON.stringify(bad)}`)
    assert.equal(parsed.code, 'invalid-command')
  }

  const ontologyParsed = parseWorkspaceCommand(makeCommand(collectionRoot, libraries, ontology))
  assert.equal(ontologyParsed.ok, true, ontologyParsed.message)
  assert.deepEqual(ontologyParsed.command.paths, [
    join(collectionRoot, 'ontology'),
    libraries.knowledge,
    libraries.agent,
  ])

  // Ordinary project.configure without collectionRoot still parses and works unchanged.
  const normalRaw = {
    type: 'project.configure',
    name: '普通项目',
    paths: [libraries.agent],
    home: 'default',
  }
  for (const showInNavigation of [true, false]) for (const allowNewChat of [true, false]) {
    const parsed = parseWorkspaceCommand({ ...normalRaw, showInNavigation, allowNewChat })
    assert.equal(parsed.ok, true)
    const saved = prepareProjectSpace(parsed.command)
    const restored = normalizeProjectSpace(JSON.parse(JSON.stringify(saved)), libraries.agent)
    assert.equal(restored.showInNavigation, showInNavigation)
    assert.equal(restored.allowNewChat, allowNewChat)
    const edited = prepareProjectSpace({ ...normalRaw, projectId: 'test' }, { id:'test', space:restored })
    assert.deepEqual(JSON.parse(JSON.stringify(edited)), restored)
  }
  assert.equal(parseWorkspaceCommand({ ...normalRaw, allowNewChat:'false' }).ok, false)
  assert.equal(parseWorkspaceCommand({ ...normalRaw, showInNavigation:1 }).ok, false)
  const normalParsed = parseWorkspaceCommand(normalRaw)
  assert.equal(normalParsed.ok, true, normalParsed.message)
  assert.equal('collectionRoot' in normalParsed.command, false)
  const normalSpace = prepareProjectSpace(normalParsed.command)
  assert.equal(normalSpace.folders.length, 1)
  assert.equal(normalSpace.folders[0].path, libraries.agent)
})

test('prepareProjectSpace rejects privilege escalation, forged manifests, and path mismatches', () => {
  const { root, collectionRoot, libraries } = createCollectionFixture()
  const today = COLLECTION_ITEMS[0]
  const worldstate = COLLECTION_ITEMS.find((entry) => entry.slug === 'worldstate')
  const ontology = COLLECTION_ITEMS.find((entry) => entry.slug === 'ontology')
  const writing = COLLECTION_ITEMS.find((entry) => entry.slug === 'writing')

  // Extra permission on non-writing item (reading + writing)
  writeCollectionApp(join(collectionRoot, 'today'), {
    id: 'intelligent.today',
    name: '今天',
    version: '1.0.0',
    api: 1,
    permissions: ['reading', 'writing'],
  })
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, today)), /权限/)

  // Extra permission on non-writing item (reading + files.read)
  writeCollectionApp(join(collectionRoot, 'today'), {
    id: 'intelligent.today',
    name: '今天',
    version: '1.0.0',
    api: 1,
    permissions: ['reading', 'files.read'],
  })
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, today)), /权限/)

  // Missing required permission on non-writing item
  writeCollectionApp(join(collectionRoot, 'today'), {
    id: 'intelligent.today',
    name: '今天',
    version: '1.0.0',
    api: 1,
    permissions: [],
  })
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, today)), /权限/)

  // Wrong appId
  writeCollectionApp(join(collectionRoot, 'today'), {
    id: 'intelligent.reports',
    name: '今天',
    version: '1.0.0',
    api: 1,
    permissions: ['reading'],
  })
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, today)), /标识/)

  // Wrong manifest name
  writeCollectionApp(join(collectionRoot, 'today'), {
    id: 'intelligent.today',
    name: '伪造名称',
    version: '1.0.0',
    api: 1,
    permissions: ['reading'],
  })
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, today)), /名称/)

  // Restore valid today manifest
  writeCollectionApp(join(collectionRoot, 'today'), {
    id: 'intelligent.today',
    name: '今天',
    version: '1.0.0',
    api: 1,
    permissions: ['reading'],
  })

  // Extra permission on writing item
  writeCollectionApp(join(collectionRoot, 'writing'), {
    id: 'intelligent.writing',
    name: '写作',
    version: '1.0.0',
    api: 1,
    permissions: ['reading', 'writing', 'files.write'],
  })
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, writing)), /权限/)

  // Missing writing permission on writing item
  writeCollectionApp(join(collectionRoot, 'writing'), {
    id: 'intelligent.writing',
    name: '写作',
    version: '1.0.0',
    api: 1,
    permissions: ['reading'],
  })
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, writing)), /权限/)

  // Direct prepareProjectSpace guards: existing projectId / old, wrong dir count, wrong home, source mismatch
  assert.throws(
    () =>
      prepareProjectSpace(makeCommand(collectionRoot, libraries, today, { projectId: 'p1' }), {
        id: 'p1',
        name: '旧项目',
        path: libraries.agent,
        createdAt: 1,
        updatedAt: 1,
      }),
    /新增/,
  )
  assert.throws(
    () => prepareProjectSpace(makeCommand(collectionRoot, libraries, today, { paths: [join(collectionRoot, 'today')] })),
    /2 个目录/,
  )
  assert.throws(
    () =>
      prepareProjectSpace(
        makeCommand(collectionRoot, libraries, today, {
          paths: [join(collectionRoot, 'today'), libraries.agent, libraries.knowledge],
        }),
      ),
    /2 个目录/,
  )
  assert.throws(
    () =>
      prepareProjectSpace(
        makeCommand(collectionRoot, libraries, worldstate, {
          paths: [join(collectionRoot, 'worldstate'), libraries.knowledge, libraries.agent],
        }),
      ),
    /2 个目录/,
  )
  assert.throws(
    () =>
      prepareProjectSpace(
        makeCommand(collectionRoot, libraries, ontology, {
          paths: [join(collectionRoot, 'ontology'), libraries.knowledge],
        }),
      ),
    /3 个目录/,
  )
  assert.throws(
    () =>
      prepareProjectSpace(
        makeCommand(collectionRoot, libraries, ontology, {
          paths: [join(collectionRoot, 'ontology'), libraries.knowledge, libraries.agent, libraries.hci],
        }),
      ),
    /3 个目录/,
  )
  assert.throws(
    () =>
      prepareProjectSpace(
        makeCommand(collectionRoot, libraries, ontology, {
          paths: [join(collectionRoot, 'ontology'), libraries.knowledge, libraries.knowledge],
        }),
      ),
    /同一文件夹/,
  )
  assert.throws(
    () =>
      prepareProjectSpace(
        makeCommand(collectionRoot, libraries, ontology, {
          paths: [join(collectionRoot, 'ontology'), join(collectionRoot, 'ontology'), libraries.agent],
        }),
      ),
    /同一文件夹/,
  )
  const knowledgeAlias = join(root, 'knowledge-alias')
  symlinkSync(libraries.knowledge, knowledgeAlias)
  assert.throws(
    () =>
      prepareProjectSpace(
        makeCommand(collectionRoot, libraries, ontology, {
          paths: [join(collectionRoot, 'ontology'), libraries.knowledge, knowledgeAlias],
        }),
      ),
    /同一文件夹/,
  )
  assert.throws(
    () => prepareProjectSpace(makeCommand(collectionRoot, libraries, today, { home: 'create', source: undefined })),
    /导入/,
  )
  assert.throws(
    () => prepareProjectSpace(makeCommand(collectionRoot, libraries, today, { source: join(collectionRoot, 'today', '.agentos') })),
    /来源目录/,
  )
  assert.throws(
    () => prepareProjectSpace(makeCommand(collectionRoot, libraries, today, { source: join(collectionRoot, 'reports') })),
    /来源目录/,
  )
  assert.throws(
    () =>
      prepareProjectSpace(
        makeCommand(collectionRoot, libraries, today, {
          paths: [join(collectionRoot, 'reports'), libraries.agent],
          source: join(collectionRoot, 'reports'),
        }),
      ),
    /预期子目录/,
  )
  assert.throws(
    () =>
      prepareProjectSpace(
        makeCommand(collectionRoot, libraries, today, {
          paths: [join(collectionRoot, 'today'), join(collectionRoot, 'today')],
        }),
      ),
    /同一文件夹/,
  )

  // Forged agentos.json in slug root directory
  const slugForged = join(collectionRoot, 'today', 'agentos.json')
  writeFileSync(slugForged, JSON.stringify({ id: 'intelligent.today', name: '今天', version: '1.0.0', api: 1, permissions: ['reading'] }))
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, today)), /伪造 agentos\.json/)
  unlinkSync(slugForged)

  // Forged agentos.json in collection root directory
  const rootForged = join(collectionRoot, 'agentos.json')
  writeFileSync(rootForged, JSON.stringify({ id: 'intelligent.today', name: '今天', version: '1.0.0', api: 1, permissions: ['reading'] }))
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, today)), /根目录不允许存在 agentos\.json/)
  unlinkSync(rootForged)
})

test('prepareProjectSpace rejects symlink escapes on slug dir, .agentos dir, source files, and external aliases', () => {
  const { root, collectionRoot, libraries } = createCollectionFixture()
  const today = COLLECTION_ITEMS[0]
  const reports = COLLECTION_ITEMS[1]
  const quote = COLLECTION_ITEMS[2]

  // 1) Slug directory itself is a symlink pointing outside collectionRoot
  const outsideSlug = join(root, 'outside-today')
  writeCollectionApp(outsideSlug, {
    id: 'intelligent.today',
    name: '今天',
    version: '1.0.0',
    api: 1,
    permissions: ['reading'],
  })
  rmSync(join(collectionRoot, 'today'), { recursive: true, force: true })
  symlinkSync(outsideSlug, join(collectionRoot, 'today'))
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, today)), /软链/)

  // 2) .agentos directory inside slug is a symlink pointing outside
  const outsideAgentos = join(root, 'outside-reports-agentos')
  mkdirSync(join(outsideAgentos, 'client'), { recursive: true })
  writeFileSync(
    join(outsideAgentos, 'agentos.json'),
    JSON.stringify({ id: 'intelligent.reports', name: '日报', version: '1.0.0', api: 1, permissions: ['reading'] }),
  )
  writeFileSync(join(outsideAgentos, 'client', 'App.tsx'), appEntry('日报'))
  rmSync(join(collectionRoot, 'reports', '.agentos'), { recursive: true, force: true })
  symlinkSync(outsideAgentos, join(collectionRoot, 'reports', '.agentos'))
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, reports)), /软链/)

  // 3) Source file inside .agentos is a symlink pointing outside
  const outsideAppTsx = join(root, 'outside-App.tsx')
  writeFileSync(outsideAppTsx, appEntry('金句'))
  unlinkSync(join(collectionRoot, 'quote', '.agentos', 'client', 'App.tsx'))
  symlinkSync(outsideAppTsx, join(collectionRoot, 'quote', '.agentos', 'client', 'App.tsx'))
  assert.throws(() => prepareProjectSpace(makeCommand(collectionRoot, libraries, quote)), /链接/)

  // 4) External symlink passed as paths[0] / source pointing into a valid slug dir
  const research = COLLECTION_ITEMS[3]
  const externalAlias = join(root, 'alias-research')
  symlinkSync(join(collectionRoot, 'research'), externalAlias)
  assert.throws(
    () =>
      prepareProjectSpace(
        makeCommand(collectionRoot, libraries, research, {
          paths: [externalAlias, libraries.agent],
          source: externalAlias,
        }),
      ),
    /预期子目录/,
  )
})

test('applyWorkspaceCommand atomically rejects duplicate imports and name/path/appId conflicts without altering existing projects', () => {
  const { root, collectionRoot, libraries } = createCollectionFixture()
  const today = COLLECTION_ITEMS[0]
  const reports = COLLECTION_ITEMS[1]
  const otherDir = join(root, 'other-dir')
  mkdirSync(otherDir, { recursive: true })

  const todayCmd = parseWorkspaceCommand(makeCommand(collectionRoot, libraries, today)).command
  const todaySpace = prepareProjectSpace(todayCmd)

  // 1) Duplicate import of the same item
  const first = applyWorkspaceCommand(createWorkspaceState(), todayCmd, {
    now: 10,
    createProjectId: () => 'p-today',
    preparedSpace: todaySpace,
  })
  assert.equal(first.ok, true)

  const duplicate = applyWorkspaceCommand(first.state, todayCmd, {
    now: 20,
    createProjectId: () => 'p-today-2',
    preparedSpace: todaySpace,
  })
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.code, 'workspace-conflict')
  assert.equal(first.state.projects.length, 1)

  // 2) Conflict by same name only (different path and no appId)
  const sameNameState = createWorkspaceState([
    { id: 'existing-name', name: '今天', path: otherDir, createdAt: 1, updatedAt: 1 },
  ])
  const sameNameRes = applyWorkspaceCommand(sameNameState, todayCmd, {
    now: 30,
    createProjectId: () => 'p-new',
    preparedSpace: todaySpace,
  })
  assert.equal(sameNameRes.ok, false)
  assert.equal(sameNameRes.code, 'workspace-conflict')
  assert.match(sameNameRes.message, /同名/)

  // 3) Conflict by same primary path only (different name and no appId)
  const samePathState = createWorkspaceState([
    { id: 'existing-path', name: '其他名字', path: join(collectionRoot, 'today'), createdAt: 1, updatedAt: 1 },
  ])
  const samePathRes = applyWorkspaceCommand(samePathState, todayCmd, {
    now: 40,
    createProjectId: () => 'p-new',
    preparedSpace: todaySpace,
  })
  assert.equal(samePathRes.ok, false)
  assert.equal(samePathRes.code, 'workspace-conflict')
  assert.match(samePathRes.message, /同路径/)

  // 4) Conflict by secondary folder matching collection item path
  const sameFolderState = createWorkspaceState([
    {
      id: 'existing-folder',
      name: '组合项目',
      path: otherDir,
      createdAt: 1,
      updatedAt: 1,
      space: {
        folders: [
          { id: 'f1', path: otherDir, name: 'other-dir' },
          { id: 'f2', path: join(collectionRoot, 'today'), name: 'today' },
        ],
      },
    },
  ])
  const sameFolderRes = applyWorkspaceCommand(sameFolderState, todayCmd, {
    now: 50,
    createProjectId: () => 'p-new',
    preparedSpace: todaySpace,
  })
  assert.equal(sameFolderRes.ok, false)
  assert.equal(sameFolderRes.code, 'workspace-conflict')
  assert.match(sameFolderRes.message, /同路径/)

  // 5) Conflict by same appId only (different name and different path)
  const sameAppIdState = createWorkspaceState([
    {
      id: 'existing-app',
      name: '自定义日报',
      path: otherDir,
      createdAt: 1,
      updatedAt: 1,
      space: {
        folders: [{ id: 'f1', path: otherDir, name: 'other-dir' }],
        home: { root: join(otherDir, '.agentos'), appId: 'intelligent.reports', enabled: true },
      },
    },
  ])
  const reportsCmd = parseWorkspaceCommand(makeCommand(collectionRoot, libraries, reports)).command
  const reportsSpace = prepareProjectSpace(reportsCmd)
  const sameAppIdRes = applyWorkspaceCommand(sameAppIdState, reportsCmd, {
    now: 60,
    createProjectId: () => 'p-new',
    preparedSpace: reportsSpace,
  })
  assert.equal(sameAppIdRes.ok, false)
  assert.equal(sameAppIdRes.code, 'workspace-conflict')
  assert.match(sameAppIdRes.message, /同应用 ID/)

  // 6) applyWorkspaceCommand enforces exact folder count and rejects duplicate folders
  const ontology = COLLECTION_ITEMS.find((entry) => entry.slug === 'ontology')
  const ontologyCmd = parseWorkspaceCommand(makeCommand(collectionRoot, libraries, ontology)).command
  const ontologySpace = prepareProjectSpace(ontologyCmd)

  const ontologyTooFew = applyWorkspaceCommand(createWorkspaceState(), ontologyCmd, {
    now: 70,
    createProjectId: () => 'p-ont-few',
    preparedSpace: { ...ontologySpace, folders: ontologySpace.folders.slice(0, 2) },
  })
  assert.equal(ontologyTooFew.ok, false)
  assert.equal(ontologyTooFew.code, 'invalid-command')

  const ontologyDup = applyWorkspaceCommand(createWorkspaceState(), ontologyCmd, {
    now: 71,
    createProjectId: () => 'p-ont-dup',
    preparedSpace: {
      ...ontologySpace,
      folders: [
        ontologySpace.folders[0],
        ontologySpace.folders[1],
        { ...ontologySpace.folders[2], path: `${libraries.knowledge}/` },
      ],
    },
  })
  assert.equal(ontologyDup.ok, false)
  assert.equal(ontologyDup.code, 'invalid-command')

  const todayThirdRoot = applyWorkspaceCommand(createWorkspaceState(), todayCmd, {
    now: 72,
    createProjectId: () => 'p-today-3',
    preparedSpace: {
      ...todaySpace,
      folders: [...todaySpace.folders, { id: 'f-extra', path: libraries.knowledge, name: 'HCI知识库' }],
    },
  })
  assert.equal(todayThirdRoot.ok, false)
  assert.equal(todayThirdRoot.code, 'invalid-command')
})
