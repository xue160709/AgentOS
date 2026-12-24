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
  let disposed = false
  function check(){
    if (disposed) throw new Error('当前项目页面已关闭')
    options.check()
  }
  return {
    async call(request:string, args:unknown[]) {
      check()
      if (['reading.cite','writing.citations','writing.removeCitation'].includes(request)) return transfer(request,args)
      if (request==='reading.exportMarkdown' || request==='reading.copy' || request==='reading.openExternal' || request==='writing.copy' ||
        request==='writing.openExternal' || request==='writing.pdf') return outputs.call(request.slice(request.indexOf('.')+1),args)
      if (request.startsWith('reading.')) {
        reader ??= createReaderService(options)
        return reader.call(request.slice(8),args)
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
