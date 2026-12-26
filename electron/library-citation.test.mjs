import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const { outputText } = ts.transpileModule(
  readFileSync(new URL('../src/components/chat/library-citation.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } },
)
const events = []
const mainWindow = { desktop: {}, dispatchEvent: event => events.push(event) }
const { libraryCitation, librarySourceLine, onLibraryCitationClick } = Function('exports', 'window', outputText + '\nreturn exports')({}, mainWindow)
const root = '#agentos-library/aB_1-c/R2_3/'
const target = { documentId: 'aB_1-c', revision: 'R2_3' }

test('the host activity offers only exact library locations, even if a model omitted its own citation', () => {
  assert.deepEqual(librarySourceLine('[手册.md · 第 3 行](' + root + 'L3)'), { title: '手册.md · 第 3 行', href: root + 'L3' })
  for (const line of ['[a](https://example.org)', '[a](file:///a.txt)', '[a](' + root + 'L9-2)', 'A.md · L3',
    '[a](' + root + 'p2) [other](https://example.org)']) assert.equal(librarySourceLine(line), undefined)
})

test('library citations preserve a PDF page or text line range and version', () => {
  assert.deepEqual(libraryCitation(root + 'image'), target)
  assert.deepEqual(libraryCitation(root + 'p3'), { ...target, page: 3 })
  assert.deepEqual(libraryCitation(root + 'L5'), { ...target, line: 5 })
  assert.deepEqual(libraryCitation(root + 'L5-9'), { ...target, line: 5, endLine: 9 })
})

test('ordinary URLs, invalid ranges, paths and partial streaming output are not citations', () => {
  for (const href of [
    null, '#heading', 'https://example.com/' + root + 'p3', 'file:///tmp/a.pdf', '#agentos-library//r/p3',
    '#agentos-library/../../p3', '#agentos-library/a/r%2Fv/L9', '#agentos-library/' + 'a'.repeat(129) + '/r/L5',
    ...['', 'p', 'p-1', 'p0', 'p02', 'P2', 'p3-4', 'p2#', 'p1?f=/tmp', 'p1\n', 'L4-', 'L1-0', 'L8-3', 'L1-2/3',
      'L98765432101234567890'].map(suffix => root + suffix),
  ]) assert.equal(libraryCitation(href), undefined, String(href))
})

test('only a trusted primary click in the main window opens a citation, never a path', () => {
  function click(href, options = {}) {
    let prevented = false
    let stopped = false
    const link = { getAttribute: name => name === 'href' ? href : null }
    onLibraryCitationClick({
      target: { closest: selector => selector === 'a[href]' ? link : null },
      preventDefault: () => { prevented = true },
      stopPropagation: () => { stopped = true },
      button: 0, isTrusted: true, ...options,
    })
    return prevented && stopped
  }
  assert.equal(click('https://example.com'), false)
  assert.equal(click('#section'), false)
  assert.equal(click(root + 'L1-'), false)
  click(root + 'L1', { isTrusted: false })
  click(root + 'L1', { button: 1 })
  click(root + 'L1', { defaultPrevented: true })
  mainWindow.desktop = undefined
  click(root + 'p1')
  assert.equal(events.length, 0)
  mainWindow.desktop = {}
  assert.equal(click(root + 'L1-7'), true)
  assert.deepEqual(events.map(e => [e.type, e.detail]), [['agentos:open-library', { ...target, line: 1, endLine: 7 }]])
})
