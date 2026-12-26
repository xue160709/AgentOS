import { createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
import { parentPort } from 'node:worker_threads'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { LibraryFileContent } from './reader'

const dist = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
const MAX_PAGES = 500

// Use only bytes and packaged lookup tables. No remote documents, evaluation, forms or image rendering.
async function extract(data: Uint8Array, maxChars: number): Promise<LibraryFileContent> {
  const task = getDocument({
    data,
    cMapUrl: join(dist, 'cmaps') + sep,
    standardFontDataUrl: join(dist, 'standard_fonts') + sep,
    useWorkerFetch: false,
    isEvalSupported: false,
    useWasm: false,
    verbosity: 0,
  })
  try {
    const doc = await task.promise
    if (doc.numPages < 1) throw Error('library-pdf-invalid')
    const pages: string[] = []
    let remaining = maxChars
    let truncated = doc.numPages > MAX_PAGES
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n)
      const stream = page.streamTextContent().getReader()
      let text = ''
      try {
        while (remaining >= 0) {
          const { value, done } = await stream.read()
          if (done) break
          for (const item of value.items) {
            if (!('str' in item)) continue
            const part = item.str + (item.hasEOL ? '\n' : '')
            text += part.slice(0, remaining)
            remaining -= part.length
            if (remaining < 0) break
          }
        }
        // A blank physical page must not shift the page numbers of following citations.
        pages.push(text.replace(/[\ud800-\udbff]$/, '').trim())
        if (remaining < 0 || (remaining === 0 && n < doc.numPages)) {
          truncated = true
          if (remaining < 0) await stream.cancel(Error('library-extraction-limit'))
          break
        }
      } finally {
        page.cleanup()
      }
    }
    return { pages, truncated, scanned: !pages.some(Boolean) }
  } finally {
    await task.destroy()
  }
}

parentPort!.on('message', async ({ data, maxChars }: { data: Uint8Array; maxChars: number }) => {
  try {
    parentPort!.postMessage({ value: await extract(data, maxChars) })
  } catch (error) {
    // Keep parser diagnostics and user content out of desktop logs.
    const protectedFile = error instanceof Error && error.name === 'PasswordException'
    parentPort!.postMessage({ error: protectedFile ? 'library-pdf-protected' : 'library-pdf-invalid' })
  }
})
