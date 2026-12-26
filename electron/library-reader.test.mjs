import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { build } from 'esbuild'

// Exercise the actual worker bridge with synthetic, offline PDFs. No personal files or network.
const here = dirname(fileURLToPath(import.meta.url))
let dir, reader
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'agentos-library-reader-'))
  await writeFile(join(dir, 'package.json'), '{"type":"module"}')
  await symlink(resolve(here, '../node_modules'), join(dir, 'node_modules'), 'junction')
  await build({
    entryPoints: { reader: join(here, 'library/reader.ts'), 'library-pdf-worker': join(here, 'library/pdf-worker.ts') },
    outdir: dir, format: 'esm', target: 'node20', platform: 'node', bundle: true, packages: 'external',
  })
  reader = await import(pathToFileURL(join(dir, 'reader.js')).href)
})
after(async () => {
  reader?.disposeLibraryReader()
  if (dir) await rm(dir, { recursive: true, force: true })
})

// Make a standards-compliant xref so the tests do not depend on malformed-document recovery.
function pdf(streams) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${streams.map((_, i) => (6 + 2 * i) + ' 0 R').join(' ')}] /Count ${streams.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [5 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >> /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> >>',
  ]
  for (const stream of streams) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 840] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    )
  }
  let body = '%PDF-1.7\n'
  const offsets = ['0000000000 65535 f ']
  for (const [index, object] of objects.entries()) {
    offsets.push(`${String(body.length).padStart(10, '0')} 00000 n `)
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  return Buffer.from(body + `xref\n0 ${offsets.length}\n${offsets.join('\n')}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`)
}
const text = content => `BT /F1 12 Tf 72 740 Td (${content}) Tj ET`

test('library reads only document extensions and preserves Markdown source line numbers', async () => {
  for (const ext of ['mD', 'mdx', 'markdown', 'txt', 'text', 'rst', 'org', 'adoc', 'csv', 'tsv', 'PDf']) {
    assert.equal(reader.supportedLibraryFile('hello.' + ext), true)
  }
  for (const name of ['.env', 'secret.log', 'config.toml', 'KEY.json', 'index.html', 'a.pdf.zip', 'x.docx', 'x.exe']) {
    assert.equal(reader.supportedLibraryFile(name), false)
    await assert.rejects(reader.parseLibraryFile(name, Buffer.from('hello')), /library-unsupported/)
  }
  const data = Buffer.from('\ufeff# 资料\r\n\r\n正文\r脚注\n')
  assert.deepEqual((await reader.parseLibraryFile('notes.MD', data)).pages, ['# 资料\n\n正文\n脚注\n'])
  assert.deepEqual((await reader.parseLibraryFile('gb.txt', Buffer.from([0xd6, 0xd0, 0xce, 0xc4]))).pages, ['中文'])
  assert.deepEqual((await reader.parseLibraryFile('u.txt', Buffer.from('\ufeff资料', 'utf16le'))).pages, ['资料'])
})

test('library refuses oversized, binary or unreadable input and marks bounded text', async () => {
  await assert.rejects(reader.parseLibraryFile('huge.txt', new Uint8Array(4 * 1024 ** 2 + 1)), /library-too-large/)
  await assert.rejects(reader.parseLibraryFile('binary.txt', Buffer.from('a\0b')), /library-binary/)
  await assert.rejects(reader.parseLibraryFile('broken.txt', Buffer.from([0xff])), /library-encoding/)
  const clipped = await reader.parseLibraryFile('length.txt', Buffer.from('a'.repeat(1_999_999) + '📖more'))
  assert.equal(clipped.truncated, true)
  assert.equal(clipped.pages[0], 'a'.repeat(1_999_999))
})

test('library extracts local CMaps and retains physical PDF pages, including empty pages', async () => {
  const input = pdf([text('First page'), '', 'BT /F2 12 Tf 72 740 Td <4E2D6587> Tj ET', text('Page four')])
  const original = Buffer.from(input)
  const result = await reader.parseLibraryFile('paper.PDF', input)
  assert.deepEqual(result.pages, ['First page', '', '中文', 'Page four'])
  assert.equal(!!result.scanned, false)
  assert.equal(!!result.truncated, false)
  assert.deepEqual(input, original)
})

test('library distinguishes an image-only PDF from an invalid PDF and recovers on the next job', async () => {
  const blank = pdf(['q 50 0 0 50 10 20 cm BI /W 1 /H 1 /CS /RGB /BPC 8 /F /AHx ID FF0000> EI Q'])
  const [a, b, c] = await Promise.allSettled([
    reader.parseLibraryFile('scan.pdf', blank),
    reader.parseLibraryFile('broken.pdf', Buffer.from('x')),
    reader.parseLibraryFile('valid.pdf', pdf([text('Last page')])),
  ])
  assert.equal(a.status, 'fulfilled')
  assert.deepEqual(a.value.pages, [''])
  assert.equal(a.value.scanned, true)
  assert.equal(b.status, 'rejected')
  assert.match(b.reason.message, /library-pdf-invalid/)
  assert.equal(c.status, 'fulfilled')
  assert.deepEqual(c.value.pages, ['Last page'])
})

test('library worker aborts in-flight jobs on disposal and restarts later', async () => {
  const bytes = pdf([text('Reopened')])
  const inFlight = [reader.parseLibraryFile('old.pdf', bytes), reader.parseLibraryFile('queued.pdf', bytes)]
  reader.disposeLibraryReader()
  for (const result of await Promise.allSettled(inFlight)) assert.equal(result.status, 'rejected')
  assert.deepEqual((await reader.parseLibraryFile('new.pdf', bytes)).pages, ['Reopened'])
})

test('library limits oversized PDFs by bytes, extracted characters and physical pages', async t => {
  await assert.rejects(reader.parseLibraryFile('oversized.pdf', new Uint8Array(64 * 1024 ** 2 + 1)), /library-too-large/)
  const pages = await reader.parseLibraryFile('long.pdf', pdf(Array(501).fill(text('A'))))
  assert.equal(pages.pages.length, 500)
  assert.equal(pages.truncated, true)

  // A small worker budget exercises a mid-page cut without a multi-megabyte fixture.
  const worker = new Worker(join(dir, 'library-pdf-worker.js'))
  t.after(() => worker.terminate())
  for (const [maxChars, truncated] of [[3, true], [6, false]]) {
    const reply = once(worker, 'message')
    worker.postMessage({ data: pdf([text('ABCDEF')]), maxChars })
    const [message] = await reply
    assert.deepEqual(message.value, { pages: ['ABCDEF'.slice(0, maxChars)], truncated, scanned: false })
  }
})

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg=='
const jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJVAA//Z'
const webp = 'UklGRiYAAABXRUJQVlA4IBoAAAAwAQCdASoBAAEAAIAOJaQAA3AA/v9gGAAAAA=='
const gif = 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='

test('images share the chooser extensions and expose only their names as searchable text', async () => {
  for (const [ext, type, data] of [['PNG','png',png],['JpG','jpeg',jpeg],['jpeg','jpeg',jpeg],['webp','webp',webp],['gif','gif',gif]]) {
    const name = '海岸.' + ext
    assert.ok(reader.libraryExtensions.includes(ext.toLowerCase()))
    assert.ok(reader.isLibraryImage(name))
    assert.equal(reader.libraryByteLimit(name), 10 * 1024 ** 2)
    const packed = Buffer.concat([Buffer.from('prefix'),Buffer.from(data,'base64'),Buffer.from('suffix')])
    const result = await reader.parseLibraryFile(join('local',name), packed.subarray(6,-6))
    assert.deepEqual(result, {pages:[name],image:'data:image/' + type + ';base64,' + data})
  }
})

test('images reject disguised, truncated and unbounded data before returning any bytes', async () => {
  assert.equal(reader.supportedLibraryFile('active.svg'), false)
  await assert.rejects(reader.parseLibraryFile('empty.png', Buffer.alloc(0)), /library-image-invalid/)
  await assert.rejects(reader.parseLibraryFile('wrong.jpg', Buffer.from(png,'base64')), /library-image-invalid/)
  await assert.rejects(reader.parseLibraryFile('wrong.gif', Buffer.from('<svg onload="alert(1)"></svg>')), /library-image-invalid/)
  await assert.rejects(reader.parseLibraryFile('huge.webp', Buffer.alloc(10*1024**2 + 1)), /library-too-large/)
  for (const [name,data] of [['a.png',png],['b.jpg',jpeg],['c.webp',webp],['d.gif',gif]]) {
    await assert.rejects(reader.parseLibraryFile(name, Buffer.from(data,'base64').subarray(0,-1)), /library-image-invalid/)
  }
  for (const [width,height,error] of [[0,100,/library-image-invalid/],[16385,1,/library-too-large/],[8000,8000,/library-too-large/]]) {
    const bytes = Buffer.from(png,'base64')
    bytes.writeUInt32BE(width,16)
    bytes.writeUInt32BE(height,20)
    await assert.rejects(reader.parseLibraryFile('oversized.png',bytes),error)
  }
})
