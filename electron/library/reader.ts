import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

const imageTypes = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'], ['webp', 'image/webp'],
])
export const libraryExtensions = [
  'md', 'mdx', 'markdown', 'txt', 'text', 'rst', 'org', 'adoc', 'csv', 'tsv', 'pdf', ...imageTypes.keys(),
]
export const LIBRARY_IMAGE_BYTES = 10 * 1024 ** 2
export const LIBRARY_TEXT_BYTES = 4 * 1024 ** 2
export const LIBRARY_PDF_BYTES = 64 * 1024 ** 2
const MAX_CHARS = 2_000_000

export interface LibraryFileContent {
  pages: string[]
  image?: string
  truncated?: boolean
  scanned?: boolean
}

export function supportedLibraryFile(name: string): boolean {
  return libraryExtensions.includes(extname(name).slice(1).toLowerCase())
}

export function isLibraryImage(name: string): boolean {
  return imageTypes.has(extname(name).slice(1).toLowerCase())
}

export function libraryByteLimit(name: string) {
  if (isLibraryImage(name)) return LIBRARY_IMAGE_BYTES
  return extname(name).toLowerCase() === '.pdf' ? LIBRARY_PDF_BYTES : LIBRARY_TEXT_BYTES
}

// Inspect the declared canvas without allocating its pixels in the main process.
// Rendering performs the full decode. The filename is the only searchable text.
function imageSize(data: Buffer, mime: string): [number, number] | undefined {
  const n = data.length
  if (n < 24) return
  if (mime === 'image/png') {
    if (n >= 57 && data.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452'
      && data.toString('latin1', n - 8, n - 4) === 'IEND') {
      return [data.readUInt32BE(16), data.readUInt32BE(20)]
    }
  } else if (mime === 'image/gif') {
    if (/^GIF8[79]a$/.test(data.toString('latin1', 0, 6)) && data[n - 1] === 0x3b) {
      return [data.readUInt16LE(6), data.readUInt16LE(8)]
    }
  } else if (mime === 'image/webp') {
    if (data.toString('latin1', 0, 4) !== 'RIFF' || data.readUInt32LE(4) !== n - 8
      || data.toString('latin1', 8, 12) !== 'WEBP') return
    const size = data.readUInt32LE(16)
    if (size > n - 20) return
    switch (data.toString('latin1', 12, 16)) {
      case 'VP8 ':
        if (size >= 10 && data.readUIntBE(23, 3) === 0x9d012a) {
          return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff]
        }
        break
      case 'VP8L':
        if (size >= 5 && data[20] === 0x2f) {
          const bits = data.readUInt32LE(21)
          return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]
        }
        break
      case 'VP8X':
        if (size === 10 && n > 38) return [data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1]
    }
  } else if (mime === 'image/jpeg' && data.readUInt16BE(0) === 0xffd8 && data.readUInt16BE(n - 2) === 0xffd9) {
    // Skip metadata by segment length, never search its contents for SOF markers.
    let offset = 2
    while (offset + 4 < n && data[offset] === 0xff) {
      while (data[offset] === 0xff) offset++
      if (offset + 3 > n) return
      const marker = data[offset++]
      const length = data.readUInt16BE(offset)
      if (length < 2 || offset + length > n - 2 || marker === 0xda || marker === 0xd9) return
      if (marker >= 0xc0 && marker <= 0xc3 && length >= 11) {
        return [data.readUInt16BE(offset + 5), data.readUInt16BE(offset + 3)]
      }
      offset += length
    }
  }
}

function decodeText(bytes: Uint8Array) {
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : undefined
  for (const encoding of bom ? [bom] : ['utf-8', 'gb18030']) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes)
    } catch {
      // A legacy Chinese text file without a BOM may still be readable as GB18030.
    }
  }
  throw Error('library-encoding')
}

// Filesystem access and authorization stay with the caller. Parsing never follows a supplied path.
export async function parseLibraryFile(name: string, bytes: Uint8Array): Promise<LibraryFileContent> {
  if (!supportedLibraryFile(name)) throw Error('library-unsupported')
  if (bytes.byteLength > libraryByteLimit(name)) throw Error('library-too-large')
  const ext = extname(name).slice(1).toLowerCase()
  const mime = imageTypes.get(ext)
  if (mime) {
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const size = imageSize(data, mime)
    if (!size || !size[0] || !size[1]) throw Error('library-image-invalid')
    if (Math.max(...size) > 16_384 || size[0] * size[1] > 40_000_000) throw Error('library-too-large')
    return { pages: [basename(name)], image: 'data:' + mime + ';base64,' + data.toString('base64') }
  }
  if (ext === 'pdf') return parsePdf(bytes)
  const text = decodeText(bytes).replace(/\r\n?/g, '\n')
  if (/[\x00-\x08\x0e-\x1f]/.test(text)) throw Error('library-binary')
  if (text.length <= MAX_CHARS) return { pages: [text] }
  const end = /[\ud800-\udbff]/.test(text[MAX_CHARS - 1]) ? MAX_CHARS - 1 : MAX_CHARS
  return { pages: [text.slice(0, end)], truncated: true }
}

type Job = {
  bytes: Uint8Array
  resolve: (value: LibraryFileContent) => void
  reject: (error: Error) => void
}
type PdfReply = { value: LibraryFileContent } | { error: string }
const pending: Job[] = []
let worker: Worker | undefined
let active: Job | undefined
let timer: NodeJS.Timeout | undefined

// Serialize PDF jobs to bound simultaneous decompression. Retire the worker after an idle period.
function parsePdf(bytes: Uint8Array): Promise<LibraryFileContent> {
  return new Promise((resolve, reject) => {
    pending.push({ bytes, resolve, reject })
    runNext()
  })
}

function retire() {
  clearTimeout(timer)
  const previous = worker
  worker = undefined
  if (previous) void previous.terminate()
}

export function disposeLibraryReader() {
  retire()
  if (active) active.reject(Error('library-pdf-unavailable'))
  active = undefined
  for (const job of pending.splice(0)) job.reject(Error('library-pdf-unavailable'))
}

function startWorker() {
  const entry = join(dirname(fileURLToPath(import.meta.url)), 'library-pdf-worker.js')
  const thread = new Worker(entry, {
    resourceLimits: { maxOldGenerationSizeMb: 320, maxYoungGenerationSizeMb: 16 },
  })
  thread.on('message', (reply: PdfReply) => {
    if (thread !== worker || !active) return
    if ('error' in reply) active.reject(Error(reply.error))
    else active.resolve(reply.value)
    active = undefined
    runNext()
  })
  const failed = () => {
    if (thread === worker) disposeLibraryReader()
  }
  thread.on('error', failed)
  thread.on('exit', failed)
  return thread
}

function runNext() {
  if (active) return
  clearTimeout(timer)
  active = pending.shift()
  if (!active) {
    worker?.unref()
    timer = setTimeout(retire, 15_000).unref()
    return
  }
  try {
    worker ??= startWorker()
    worker.ref()
    // Copy only the selected view. Buffer slices can otherwise expose a larger pooled allocation.
    const data = new Uint8Array(active.bytes)
    worker.postMessage({ data, maxChars: MAX_CHARS }, [data.buffer])
    timer = setTimeout(() => {
      retire()
      active?.reject(Error('library-pdf-timeout'))
      active = undefined
      runNext()
    }, 30_000)
  } catch {
    disposeLibraryReader()
  }
}
