import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const testDir = dirname(fileURLToPath(import.meta.url))

function loadProjectContent() {
  return loadTsModule(resolve(testDir, '../src/project-content.ts'))
}

test('UX-11: scoped file search separates same paths, skips Bot homes and keeps available projects on failure', async () => {
  const { searchFileProjects } = loadTsModule(resolve(testDir, '../src/components/app-file-search.ts'))
  const { createProjectChatScopedReadCollaborator } = loadTsModule(resolve(testDir, './project-chat-runtime-services.ts'))
  const { ProjectContent } = loadProjectContent()
  const files = loadDesktopProjectContent()
  await withTempProject(async base => {
    const projects = ['A', 'B', 'denied', 'bot-home:private'].map(id => ({ id, name: id, path: join(base, id) }))
    for (const project of projects.slice(0, 2)) {
      await mkdir(join(project.path, '资料'), { recursive: true })
      await writeFile(join(project.path, '资料/文案.md'), project.id + ' 投影线')
    }
    await writeFile(join(projects[1].path, '独有.md'), 'B')
    const service = createProjectChatScopedReadCollaborator({
      workspace: { read: () => ({ projects: projects.slice(0, 2) }) },
      searchProjectFiles: files.searchProjectFiles,
    })
    const calls = []
    const content = new ProjectContent({
      getAdapter: () => ({ searchProjectFiles: () => assert.fail('no raw path fallback'), readProjectFile: files.readProjectFilePreview }),
      getProjectChat: () => ({ searchProjectFiles: async input => {
        calls.push(input.projectId)
        return { ok: true, value: await service.searchProjectFiles(input) }
      } }),
    })
    const run = (query, targets = projects) => searchFileProjects(targets, query, new AbortController().signal, content)
    const both = await run('文案.md')
    assert.deepEqual(calls, ['A', 'B', 'denied'])
    assert.deepEqual(both.incomplete, ['denied'])
    assert.deepEqual(both.items.map(hit => [hit.projectId, hit.file.relativePath]), [['A', '资料/文案.md'], ['B', '资料/文案.md']])
    assert.equal(JSON.stringify(both).includes(base), false)
    for (const hit of both.items) {
      const owner = projects.find(project => project.id === hit.projectId)
      assert.equal((await content.preview(owner.path, hit.file.path)).content, owner.id + ' 投影线')
    }
    assert.deepEqual((await run('独有.md')).items.map(hit => hit.projectId), ['B'])
    assert.equal((await run('独有.md', projects.slice(0, 1))).items.length, 0)
    assert.equal((await run('资料')).items.filter(hit => hit.file.type === 'file').length, 2)
    assert.equal((await run('投影线')).items.length, 0)
  })
})

test('UX-11/12: entering B’s directory pins its project, attached folder and exact subtree until cleared', async () => {
  const { searchFileProjects, fileDirectoryScope } = loadTsModule(resolve(testDir, '../src/components/app-file-search.ts'))
  const { createProjectChatScopedReadCollaborator } = loadTsModule(resolve(testDir, './project-chat-runtime-services.ts'))
  const { ProjectContent } = loadProjectContent()
  const files = loadDesktopProjectContent()
  await withTempProject(async base => {
    const root = await realpath(base)
    const folders = ['b1', 'b2'].map(id => ({ id, name: 'src', path: join(root, id, 'src') }))
    const projects = [{ id: 'A', name: 'A', path: join(root, 'A') },
      { id: 'B', name: 'B', path: folders[0].path, space: { folders } }]
    for (const owner of [projects[0], ...folders]) {
      for (const path of ['资料', '资料备份', '其他/资料', '资料/下级']) {
        await mkdir(join(owner.path, path), { recursive: true })
        await writeFile(join(owner.path, path, '文案.md'), owner.id)
      }
    }
    const reads = []
    const service = createProjectChatScopedReadCollaborator({
      workspace: { read: () => ({ projects }) }, realpath,
      searchProjectFiles: (path, query) => { reads.push([path, query]); return files.searchProjectFiles(path, query) },
    })
    const content = new ProjectContent({
      getAdapter: () => ({ searchProjectFiles: () => assert.fail('no raw path fallback') }),
      getProjectChat: () => ({ searchProjectFiles: async input => ({ ok: true, value: await service.searchProjectFiles(input) }) }),
    })
    const run = (query, directory) => searchFileProjects(projects, query, new AbortController().signal, content, directory)
    const initial = await run('资料')
    const chosen = initial.items.find(hit => hit.projectId === 'B' && hit.file.folderId === 'b2' && hit.file.relativePath === '资料')
    const directory = fileDirectoryScope(projects[1], chosen.file)
    assert.equal(directory.label, 'B · src (2)/资料/')
    reads.length = 0
    const inside = await run('', directory)
    assert.deepEqual(reads, [[folders[1].path, '资料/']])
    assert.deepEqual(inside.items.map(hit => hit.file.relativePath).sort(), ['资料/下级', '资料/下级/文案.md', '资料/文案.md'])
    assert.ok(inside.items.every(hit => hit.projectId === 'B' && hit.file.folderId === 'b2'))
    const nested = fileDirectoryScope(projects[1], inside.items.find(hit => hit.file.type === 'directory').file)
    assert.deepEqual((await run('文案', nested)).items.map(hit => hit.file.relativePath), ['资料/下级/文案.md'])
    assert.deepEqual(await run('资料'), initial)
    reads.length = 0
    projects[1].space.folders = [folders[0]]
    assert.deepEqual(await run('', directory), { items: [], incomplete: ['B'] })
    assert.deepEqual(reads, [])
  })
})

test('UX-11/12: a directory filters fuzzy siblings and inconsistent folder IDs even if search returns them', async () => {
  const { searchFileProjects, fileDirectoryScope } = loadTsModule(resolve(testDir, '../src/components/app-file-search.ts'))
  const project = { id: 'B', name: 'B', path: '/mock/B' }
  const directory = fileDirectoryScope(project, { type: 'directory', relativePath: '资料' })
  const files = ['资料/文案.md', '资料备份/文案.md', '归档/资料/文案.md', '资料'].map(relativePath => ({ relativePath }))
  files.unshift({ relativePath: '资料/文案.md', folderId: 'other' })
  const page = await searchFileProjects([project], '', new AbortController().signal, {
    search: async () => ({ ok: true, items: files }),
  }, directory)
  assert.deepEqual(page.items.map(hit => hit.file), [{ relativePath: '资料/文案.md' }])
})

test('UX-11: abort discards late hits and stops scheduling projects, partial errors never include private text', async () => {
  const { searchFileProjects } = loadTsModule(resolve(testDir, '../src/components/app-file-search.ts'))
  const projects = Array.from({ length: 12 }, (_, i) => ({ id: 'p' + i, name: 'P' + i, path: '/tmp/p' + i }))
  const controller = new AbortController()
  const pending = []
  const old = searchFileProjects(projects, 'old', controller.signal, {
    search: () => new Promise(resolve => pending.push(resolve)),
  })
  controller.abort()
  assert.ok(pending.length > 0 && pending.length <= 4)
  const hit = { label: 'public.md', relativePath: 'public.md', path: 'public.md', type: 'file' }
  pending.forEach(resolve => resolve({ ok: true, items: [hit] }))
  assert.equal(await old, undefined)
  const current = await searchFileProjects(projects.slice(0, 2), 'public', new AbortController().signal, {
    search: async (_, __, id) => {
      if (id === 'p1') throw new Error('/private/private-text.md')
      return { ok: true, items: [hit], partial: true }
    },
  })
  assert.deepEqual(current.incomplete, ['P0', 'P1'])
  assert.deepEqual(current.items.map(hit => hit.projectId), ['p0'])
  assert.equal(JSON.stringify(current).includes('private-text.md'), false)
})

test('UX-12: find in an open text preview is literal, case-insensitive and keeps source offsets', () => {
  const { findPreviewMatch } = loadTsModule(resolve(testDir, '../src/components/preview-find.ts'))
  const text = '# 投影线\n[a.b] İ [A.B] axb 投影线'
  assert.deepEqual(findPreviewMatch(text, '投影线', 0), { total: 2, start: 2, end: 5 })
  const match = findPreviewMatch(text, '[a.b]', 1)
  assert.equal(match.total, 2)
  assert.equal(text.slice(match.start, match.end), '[A.B]')
  assert.equal(findPreviewMatch(text, 'missing', 0).total, 0)
  assert.equal(findPreviewMatch(text, '', 0).total, 0)
})

function loadDesktopProjectContent(overrides = {}) {
  return loadTsModule(resolve(testDir, './project-content.ts'), new Map(), overrides)
}

function loadTsModule(modulePath, cache = new Map(), overrides = {}) {
  const resolvedPath = resolve(modulePath)
  const cached = cache.get(resolvedPath)
  if (cached) return cached.exports

  const source = readFileSync(resolvedPath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: resolvedPath,
  })
  const module = { exports: {} }
  cache.set(resolvedPath, module)
  const localRequire = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(overrides, specifier)) return overrides[specifier]
    if (specifier.startsWith('.')) {
      const candidate = resolve(dirname(resolvedPath), `${specifier}.ts`)
      if (existsSync(candidate)) return loadTsModule(candidate, cache, overrides)
    }
    return require(specifier)
  }
  Function('exports', 'module', 'require', outputText)(module.exports, module, localRequire)
  return module.exports
}

async function withTempProject(callback) {
  const rootPath = await mkdtemp(join(tmpdir(), 'agentos-project-content-'))
  try {
    return await callback(rootPath)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
}

function waitForProjectEvent(events, timeoutMs = 2500) {
  return new Promise((resolveWait, rejectWait) => {
    const startedAt = Date.now()
    const timer = setInterval(() => {
      if (events.length > 0) {
        clearInterval(timer)
        resolveWait(events[0])
        return
      }
      if (Date.now() - startedAt > timeoutMs) {
        clearInterval(timer)
        rejectWait(new Error('Timed out waiting for project file event'))
      }
    }, 25)
  })
}

test('Project Content interface routes list, preview, and search through one adapter', async () => {
  const { ProjectContent } = loadProjectContent()
  const calls = []
  const content = new ProjectContent({
    getAdapter: () => ({
      listProjectFiles: async (rootPath) => {
        calls.push(['list', rootPath])
        return { ok: true, rootPath, rootName: 'project', nodes: [], truncated: false }
      },
      readProjectFile: async (rootPath, filePath) => {
        calls.push(['preview', rootPath, filePath])
        return {
          ok: true,
          rootPath,
          path: filePath,
          relativePath: 'README.md',
          name: 'README.md',
          kind: 'markdown',
          mimeType: 'text/markdown',
          size: 10,
          content: '# Readme',
        }
      },
      searchProjectFiles: async (rootPath, query) => {
        calls.push(['search', rootPath, query])
        return { ok: true, rootPath, query, items: [], truncated: false }
      },
    }),
  })

  assert.equal((await content.list('/project')).ok, true)
  assert.equal((await content.preview('/project', '/project/README.md')).ok, true)
  assert.equal((await content.search('/project', 'readme')).ok, true)
  assert.deepEqual(calls, [
    ['list', '/project'],
    ['preview', '/project', '/project/README.md'],
    ['search', '/project', 'readme'],
  ])
})

test('Project Content interface returns null when the desktop adapter is unavailable', async () => {
  const { ProjectContent } = loadProjectContent()
  const content = new ProjectContent({ getAdapter: () => undefined })
  assert.equal(await content.list('/project'), null)
  assert.equal(await content.preview('/project', '/project/a.ts'), null)
  assert.deepEqual(await content.search('/project', 'a'), {
    ok: false,
    rootPath: '/project',
    message: '当前运行环境无法搜索项目文件',
  })
})

test('Project Content search normalizes adapter failures', async () => {
  const { ProjectContent } = loadProjectContent()
  const content = new ProjectContent({
    getAdapter: () => ({
      searchProjectFiles: async () => {
        throw new Error('search backend failed')
      },
    }),
  })

  assert.deepEqual(await content.search('/project', 'readme'), {
    ok: false,
    rootPath: '/project',
    message: 'search backend failed',
  })
})

test('configured project searches use the scoped bridge and never retry with raw renderer paths', async () => {
  const { ProjectContent } = loadProjectContent()
  let bridge
  const calls = []
  const service = new ProjectContent({
    getAdapter: () => ({ searchProjectFiles: async () => calls.push('unexpected-path-search') }),
    getProjectChat: () => bridge,
  })
  assert.equal((await service.search('/renderer-path', 'README.md', 'p')).ok, false)
  const hit = { folderId: 'b', folderLabel: 'B', label: 'README.md', relativePath: 'docs/README.md', type: 'file' }
  bridge = { searchProjectFiles: async input => {
    calls.push(input)
    return { ok: true, value: [hit] }
  } }
  const result = await service.search('/renderer-path', 'README.md', 'p')
  assert.equal(result.ok, true)
  assert.deepEqual(result.items, [{ ...hit, path: hit.relativePath }])
  assert.deepEqual(calls, [{ projectId: 'p', query: 'README.md' }])
})

test('Project Content search session only delivers the latest result', async () => {
  const { ProjectContent } = loadProjectContent()
  const pending = []
  const content = new ProjectContent({
    getAdapter: () => ({
      searchProjectFiles: (rootPath, query) => new Promise((resolveSearch) => {
        pending.push({ rootPath, query, resolveSearch })
      }),
    }),
  })
  const session = content.createSearchSession()
  const results = []
  const settled = []

  session.search({
    rootPath: '/project',
    query: 'old',
    onResult: (result) => results.push(result),
    onSettled: () => settled.push('old'),
  })
  session.search({
    rootPath: '/project',
    query: 'new',
    onResult: (result) => results.push(result),
    onSettled: () => settled.push('new'),
  })

  pending[1].resolveSearch({ ok: true, rootPath: '/project', items: [{ label: 'new.ts', path: '/project/new.ts', relativePath: 'new.ts', type: 'file' }] })
  await Promise.resolve()
  pending[0].resolveSearch({ ok: true, rootPath: '/project', items: [{ label: 'old.ts', path: '/project/old.ts', relativePath: 'old.ts', type: 'file' }] })
  await Promise.resolve()
  await Promise.resolve()

  assert.deepEqual(results.map((result) => (result.ok ? result.items[0].relativePath : result.message)), ['new.ts'])
  assert.deepEqual(settled, ['new'])
})

test('Project Content interface filters change events and balances watch lifecycle', async () => {
  const { ProjectContent } = loadProjectContent()
  let changeHandler
  let unsubscribed = false
  const unwatched = []
  const received = []
  const content = new ProjectContent({
    getAdapter: () => ({
      watchProjectFiles: async () => ({ ok: true, rootPath: '/resolved/project' }),
      unwatchProjectFiles: async (rootPath) => {
        unwatched.push(rootPath)
      },
      onProjectFilesChanged: (handler) => {
        changeHandler = handler
        return () => {
          unsubscribed = true
        }
      },
    }),
  })

  const dispose = content.subscribe('/project', (event) => received.push(event))
  await Promise.resolve()
  changeHandler({ rootPath: '/other' })
  changeHandler({ rootPath: '/resolved/project', relativePath: 'a.ts' })
  dispose()

  assert.deepEqual(received, [{ rootPath: '/resolved/project', relativePath: 'a.ts' }])
  assert.equal(unsubscribed, true)
  assert.deepEqual(unwatched, ['/resolved/project'])
})

test('Project Content interface releases a watcher that resolves after disposal', async () => {
  const { ProjectContent } = loadProjectContent()
  let resolveWatch
  const unwatched = []
  const content = new ProjectContent({
    getAdapter: () => ({
      watchProjectFiles: () => new Promise((resolve) => {
        resolveWatch = resolve
      }),
      unwatchProjectFiles: async (rootPath) => {
        unwatched.push(rootPath)
      },
      onProjectFilesChanged: () => () => {},
    }),
  })

  const dispose = content.subscribe('/project', () => {})
  dispose()
  resolveWatch({ ok: true, rootPath: '/resolved/project' })
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(unwatched, ['/resolved/project'])
})

test('Project Content desktop implementation owns tree, preview, search, and path rules', async () => {
  const content = loadDesktopProjectContent()

  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await mkdir(join(rootPath, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(rootPath, 'src', 'README.md'), '# Readme\n')
    await writeFile(join(rootPath, 'src', 'app.ts'), 'export const ok = true\n')
    await writeFile(join(rootPath, 'node_modules', 'ignored.ts'), 'ignored\n')

    const tree = await content.readProjectFileTree(rootPath)
    assert.equal(tree.ok, true)
    assert.deepEqual(tree.nodes.map((node) => node.name), ['src'])
    assert.deepEqual(tree.nodes[0].children.map((node) => node.relativePath), ['src/app.ts', 'src/README.md'])

    const preview = await content.readProjectFilePreview(rootPath, 'src/README.md')
    assert.equal(preview.ok, true)
    assert.equal(preview.kind, 'markdown')
    assert.equal(preview.content, '# Readme\n')

    const escapedPreview = await content.readProjectFilePreview(rootPath, '../outside.txt')
    assert.equal(escapedPreview.ok, false)
    assert.equal(escapedPreview.message, '只能预览当前项目内的文件')

    await writeFile(join(rootPath, 'src', 'large.png'), Buffer.alloc(5 * 1024 * 1024 + 1))
    const largeImagePreview = await content.readProjectFilePreview(rootPath, 'src/large.png')
    assert.equal(largeImagePreview.ok, false)
    assert.equal(largeImagePreview.message, '图片超过 5MB，暂不在应用内预览')

    const search = await content.searchProjectFiles(rootPath, 'read')
    assert.equal(search.ok, true)
    assert.deepEqual(search.items.map((item) => item.relativePath), ['src/README.md'])

    assert.equal(await content.pathExistsUnderProject(rootPath, 'src/app.ts'), true)
    assert.equal(await content.pathExistsUnderProject(rootPath, '../outside.txt'), false)
  })
})

test('Project Content desktop implementation emits watched file changes', async () => {
  let watchCallback
  let closeCount = 0
  const content = loadDesktopProjectContent({
    'node:fs': {
      watch: (_rootPath, optionsOrCallback, maybeCallback) => {
        watchCallback = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback
        return {
          close: () => {
            closeCount += 1
          },
        }
      },
    },
  })

  await withTempProject(async (rootPath) => {
    const events = []
    content.configureProjectContentEvents((event) => events.push(event))
    const watched = await content.watchProjectFiles(rootPath)
    assert.equal(watched.ok, true)

    watchCallback('change', 'changed.txt')
    const event = await waitForProjectEvent(events)

    assert.equal(event.rootPath, rootPath)
    assert.equal(event.relativePath, 'changed.txt')

    await content.unwatchProjectFiles(rootPath)
    content.disposeProjectFileWatchers()
    assert.equal(closeCount, 1)
  })
})
