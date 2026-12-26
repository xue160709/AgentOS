// Host-only writing service. No method accepts an absolute path from the application frame.
import { Catalog } from './catalog'
import { Documents, first } from './documents'
import { Storage } from './storage'
import { message, type CreateInput, type DocumentRef, type Kind, type Options, type SaveCopyInput, type SaveInput } from './types'

export type { Options as WritingServiceOptions }

export function createWritingService(options: Options) {
  let disposed = false
  let dirty = false
  const check = () => {
    if (disposed) throw new Error('写作窗口已关闭。')
    options.check()
  }
  const scoped = { ...options, check }
  const storage = new Storage(options.directory, check)
  const catalog = new Catalog(scoped, storage)
  const documents = new Documents(scoped, catalog)
  let pending: Promise<unknown> = Promise.resolve()
  // Serialize saves, mount changes and recovery writes. A failed operation must not poison the queue.
  function serial<T>(work: () => Promise<T>) {
    const result = pending.then(async () => {
      check()
      const value = await work()
      check()
      return value
    })
    pending = result.catch(() => undefined)
    return result
  }

  async function dispatch(method: string, args: unknown[]) {
    if (!Array.isArray(args)) throw new Error('写作请求参数无效。')
    const [a,b,c] = args
    if (method === 'open') {
      documents.reset()
      const library = await catalog.scan()
      // 从书桌或发布反馈回跳时，失效链接不能打开另一篇稿件。
      if (typeof a === 'string' && a && !catalog.hasDocument(a)) {
        return { library, error: '这篇稿件已移动、已移除或不在当前资料库中，请从资料库重新选择。' }
      }
      const target = typeof a === 'string' && a ? a : first(library.articles) ?? first(library.podcasts)
      if (!target) return { library }
      try { return { library, document: await documents.read(target) } }
      catch (error) { return { library, error: message(error) } }
    }
    await catalog.ensure()
    switch (method) {
      case 'read': return documents.read(a as string)
      case 'image': return documents.image(a as string, b as string)
      case 'audio': return documents.audio(a as string, b as number, c as number | undefined)
      case 'link': return documents.link(a as string, b as string)
      case 'addFolder': documents.reset(); return catalog.add(a as Kind)
      case 'removeFolder': documents.reset(); return catalog.remove(a as string)
      case 'create': return documents.create(a as CreateInput)
      case 'save': return documents.save(a as SaveInput)
      case 'saveCopy': return documents.saveCopy(a as SaveCopyInput)
      case 'drafts': return storage.drafts(id => catalog.hasDocument(id, 'article'))
      case 'saveDraft':
        if (b !== null) catalog.entry(a as string, 'article')
        return storage.saveDraft(a as string, b)
      default: throw new Error('不支持此写作操作。')
    }
  }

  function mark(value: boolean) {
    if (value === dirty) return
    dirty = value
    options.onDirty?.(value)
  }

  return {
    async call(method: string, args: unknown[]): Promise<unknown> {
      check()
      if (method === 'setDirty') {
        if (!Array.isArray(args) || typeof args[0] !== 'boolean') throw new Error('草稿状态无效。')
        return mark(args[0])
      }
      return serial(() => dispatch(method, args))
    },
    isDirty: () => dirty,
    // Private adapters for publishing and illustration. Neither receives a user-supplied filesystem path.
    resolveArticle: (ref: DocumentRef) => serial(async () => { await catalog.ensure(); return documents.current(ref) }),
    resolveImage: (ref: DocumentRef, source: string) => serial(async () => { await catalog.ensure(); return documents.publicationImage(ref, source) }),
    dispose() {
      disposed = true
      documents.reset()
      mark(false)
    },
  }
}
