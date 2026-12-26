import { peerLink, sourceDesk } from './peer-link'
import { readingCollection } from './collection'
import type { AppData } from '../../electron/project-app/data'
import type { BrowserWindow } from 'electron'
import type { PageHostContext } from '../../electron/project-app/engine'
import { createReaderService } from './reader-host'
import { createWritingService, type WritingServiceOptions } from './writing-service'
import { createWritingActions, type PublishingConfig } from './writing-actions'
import { createPageExports } from './exports'
import { createCitations } from './citations'
import { createIllustrationBridge } from './illustration'

type PageOptions = PageHostContext & {
  window: () => BrowserWindow | undefined
  citations: string
  collection?: Pick<Parameters<typeof readingCollection>[0], 'base' | 'projects'>
  pickFolder: NonNullable<WritingServiceOptions['pickFolder']>
  publishing: PublishingConfig
  illustration: () => ReturnType<typeof createIllustrationBridge>
}

// Only an explicitly granted service can enter this router. Never pass a renderer-issued
// method to another permission group. Reading alone never constructs a writing library.
const dirty = new Set<symbol>()
export const hasDirtyWriting = () => dirty.size !== 0
export function createPageServices(options:PageOptions) {
  const key = Symbol()
  let reader: ReturnType<typeof createReaderService> | undefined
  let writing: ReturnType<typeof createWritingService> | undefined
  let actions: ReturnType<typeof createWritingActions> | undefined
  let illustration: ReturnType<typeof createIllustrationBridge> | undefined
  const outputs = createPageExports(options)
  const transfer = createCitations(options.citations,options)
  // 首次请求在当前版本 ready 之后发出，此时才能按已生效的授权核对合集。
  let group: ReturnType<typeof readingCollection> | null = null
  function collection() {
    if (group === null) group = options.collection ? readingCollection({ ...options, ...options.collection }) : undefined
    return group
  }
  let disposed = false
  function check(){
    if (disposed) throw new Error('当前项目页面已关闭')
    options.check()
  }
  return {
    async preference(action: 'get' | 'set', args: unknown[], local: AppData) {
      check()
      const current = collection()
      return current ? current.preference(action, args, local) : local.call('preferences.' + action, args)
    },
    async call(request:string, args:unknown[]) {
      check()
      if (request === 'writing.citations' || request === 'writing.removeCitation') return transfer(request,args)
      if (request==='reading.exportCsv' || request==='reading.exportMarkdown' || request==='reading.copy' || request==='reading.openExternal' || request==='writing.copy' ||
        request==='writing.openExternal' || request==='writing.pdf') return outputs.call(request.slice(request.indexOf('.')+1),args)
      if (request.startsWith('reading.')) {
        // Reopen the host binding on an explicit reader reconnect. A removed
        // member must not trap a healthy project in a permanently stale group.
        if (request === 'reading.readerFolders' && !args.length && reader) {
          reader.dispose()
          reader = undefined
          group = null
        }
        const current = collection()
        if (request === 'reading.linkCollection' && args.length === 1 && typeof args[0] === 'boolean') {
          if (!current) throw Error('没有可关联的已授权合集。')
          const changed = await current.toggle(args[0])
          if (changed) {
            reader?.dispose()
            reader = undefined
          }
          return changed
        }
        const scope = await current?.session()
        check()
        if (request === 'reading.cite') {
          // 关联来源可能在确认窗口打开期间被撤销。写入时仍核对发起这次摘录的范围。
          const cite = createCitations(options.citations, {
            confirm: options.confirm,
            check: () => { check(); if (scope?.linked) scope.check() },
          })
          return cite(request, args)
        }
        if (request === 'reading.deskScope' && !args.length) return scope?.linked ? 'shared' : 'local'
        if (request === 'reading.peerTarget' && args.length === 1) {
          const origin = sourceDesk(args[0])
          if (origin) return current?.deskTarget(origin) ?? null
          const target = peerLink(args[0])
          if (!target) throw Error('无法打开此项目链接。')
          const id = target.slug === 'writing' ? scope?.writingId : scope?.followersId
          if (!id || id === options.projectId) return null
          if (dirty.has(key)) throw Error('请先保存文稿或等待暂存完成，再打开粉丝看板。')
          return id
        }
        reader ??= createReaderService({ ...options, ...scope })
        const result = await reader.call(request.slice(8),args)
        if (['reading.readerFolders','reading.readerSelectFolder'].includes(request)) {
          const projectName = options.collection?.projects().find(p => p.id === options.projectId)?.name
          if (!scope) return { ...result as object, projectName }
          const { linked, count, writingId, followersId, previousGroup } = scope
          const origins = linked ? [] : current?.deskSources()
          return { ...result as object, projectName, collection: { linked, count, origins, previousGroup, writing: Boolean(writingId), followers: Boolean(followersId && followersId !== options.projectId) } }
        }
        return result
      }
      if (!request.startsWith('writing.')) throw new Error('未开放此页面功能')
      const method=request.slice(8)
      writing ??= createWritingService({...options,onDirty:state=>{ if (state && !disposed) dirty.add(key); else dirty.delete(key) }})
      if (method==='openProjectWindow') {
        if (!illustration || args.length!==1 || args[0]!==options.projectId) throw new Error('配图任务未关联当前项目')
        return illustration.openProjectWindow(options.projectId)
      }
      if (['capabilities','draft','publish','illustrate','progress'].includes(method)) {
        illustration ??= options.illustration()
        actions ??= createWritingActions({
          directory:options.directory, check, confirm:options.confirm,
          resolveArticle:writing.resolveArticle,resolveImage:writing.resolveImage,
          publishing:options.publishing, illustrate:illustration.illustrate,
          progress:illustration.progress,modelLabel:illustration.modelLabel,
        })
        return actions.call(method,args)
      }
      return writing.call(method,args)
    },
    dispose() {
      disposed = true
      dirty.delete(key)
      outputs.dispose()
      actions?.dispose()
      writing?.dispose()
      reader?.dispose()
    },
  }
}
