import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const source = await build({
  entryPoints: [fileURLToPath(new URL('../src/components/library/model.ts', import.meta.url))],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
})
const { isLibraryImage, imagePreviewUrl, stepImageZoom, browseLibrary, pathLines, pageTarget, fileLocation, accessGroups, visibleLines, searchVersion } = await import(
  'data:text/javascript;base64,' + Buffer.from(source.outputFiles[0].text).toString('base64')
)

const folders = [
  { id: 'f1', name: 'Shared', groupIds: ['a'], addedAt: 10 },
  { id: 'f2', name: 'Private', groupIds: ['b'], addedAt: 9 },
  { id: 'f3', name: 'Offline', groupIds: [], status: 'missing', addedAt: 11 },
]
const unique = { id: 'd1', name: 'Beta', groupIds: ['a'], sourceIds: ['f1'] }
const shared = { id: 'd2', name: 'Alpha', groupIds: ['a', 'b'], sourceIds: ['f1', 'f2'] }
const data = {
  groups: [
    { id: 'a', access: 'manual' },
    { id: 'b', access: 'projects', projectIds: ['p1'] },
    { id: 'c', access: 'all' },
  ],
  documents: [unique, shared],
  sources: folders,
  enabled: true,
}
test('catalog keeps missing roots and distinct documents while preserving group boundaries', () => {
  const all = browseLibrary(data, '')
  assert.deepEqual(
    all.sources.map(row => row.id),
    ['f3', 'f1', 'f2'],
  )
  assert.deepEqual(
    all.bySource.get('f1').map(row => row.id),
    ['d2', 'd1'],
  )
  assert.equal(all.byId.size, 2)
  const filtered = browseLibrary(data, 'b')
  assert.deepEqual(
    filtered.sources.map(row => row.id),
    ['f2'],
  )
  assert.deepEqual([...filtered.byId.keys()], ['d2'])
  assert.equal(browseLibrary(data, 'removed').sources.length, 0)
})
test('active access is unioned, manual stays private and global pause is respected', () => {
  assert.deepEqual(
    accessGroups(data, ['a', 'b'], 'p2').map(group => group.id),
    [],
  )
  assert.deepEqual(
    accessGroups(data, ['a', 'b'], 'p1').map(group => group.id),
    ['b'],
  )
  assert.deepEqual(
    accessGroups(data, ['a', 'c'], 'p2').map(group => group.id),
    ['c'],
  )
  assert.deepEqual(accessGroups({ ...data, enabled: false }, ['c'], 'p1'), [])
})
test('pasted paths preserve internal spaces and deduplicate, without splitting commas', () => {
  assert.deepEqual(pathLines('  /my notes,a\r\n\n/my notes,a\n"/a b/c.md"\nC:\\books\\a.pdf'), [
    '/my notes,a',
    '/a b/c.md',
    'C:\\books\\a.pdf',
  ])
})
test('linked files preserve nested location and standalone path context', () => {
  assert.equal(fileLocation('/attachments/notes/2026/one.md', '/attachments/notes'), '2026/one.md')
  assert.equal(fileLocation('C:\\Work\\notes\\one.md', 'C:\\Work'), 'notes\\one.md')
  assert.equal(fileLocation('/same-prefix/one.md', '/same'), '/same-prefix/one.md')
})
test('citation requests include context and pagination uses actual returned line count', () => {
  assert.deepEqual(pageTarget({ documentId: 'd1', line: 13, endLine: 18, revision: 'r1' }), {
    documentId: 'd1',
    line: 8,
    revision: 'r1',
  })
  assert.deepEqual(pageTarget({ documentId: 'd1', line: 1 }), { documentId: 'd1', line: 1 })
  assert.deepEqual(pageTarget({ documentId: 'd1', page: 12 }), { documentId: 'd1', page: 12 })
  assert.equal(visibleLines({ startLine: 8, text: '8\n9\n10', lineCount: 55 }), 3)
  assert.equal(visibleLines({ startLine: 8, text: '8\n9\n10\n', lineCount: 10 }), 3)
})

test('preview IPC strips snippets and untrusted display keys from name or PDF hits', () => {
  assert.deepEqual(pageTarget({ documentId: 'a', revision: 'rev', snippet: 'private', path: '/not-a-request' }), {
    documentId: 'a',
    revision: 'rev',
  })
  assert.deepEqual(pageTarget({ documentId: 'p', page: 4, revision: 'r2', snippet: 'private' }), {
    documentId: 'p',
    page: 4,
    revision: 'r2',
  })
})

test('search version tracks file changes and group membership even between progress updates', () => {
  const revision = searchVersion(browseLibrary(data, 'a'))
  const next = { ...data, documents: [{ ...unique, revision: 'new' }, shared] }
  assert.notEqual(searchVersion(browseLibrary(next, 'a')), revision)
  assert.equal(searchVersion(browseLibrary(next, 'b')), searchVersion(browseLibrary(data, 'b')))
  assert.notEqual(searchVersion(browseLibrary({ ...data, documents: [shared] }, 'a')), revision)
})

test('image previews only use local raster data, including mixed-case file extensions', () => {
  for (const ext of ['jpg', 'JPEG', 'PnG', 'gif', 'webp']) {
    assert.equal(isLibraryImage('海边.2026.' + ext), true)
    const url = 'data:image/' + (ext === 'jpg' ? 'jpeg' : ext.toLowerCase()) + ';base64,ABCD'
    assert.equal(imagePreviewUrl(url), url)
  }
  for (const name of ['notes.png.md', 'image.svg', 'JPG']) assert.equal(isLibraryImage(name), false)
  for (const url of [undefined, '', 'file:///a.png', 'https://example.org/a.jpg', 'data:image/svg+xml;base64,ABC', 'data:text/html;base64,ABC', 'data:image/png;base64,']) {
    assert.equal(imagePreviewUrl(url), undefined)
  }
})

test('image zoom starts from current fit width and clamps repeated changes', () => {
  assert.equal(stepImageZoom(0.29, 1), 0.5)
  assert.equal(stepImageZoom(0.29, -1), 0.25)
  assert.equal(stepImageZoom(1, 1), 1.25)
  assert.equal(stepImageZoom(4, 1), 4)
  assert.equal(stepImageZoom(0.05, -1), 0.05)
})
