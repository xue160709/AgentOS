import { dialog, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import { validLibraryCaller, type LibraryService } from './service'
import { libraryExtensions } from './reader'
import { safeError } from './store-files'

const id = z.string().regex(/^[\w-]{1,128}$/)
const position = z.number().int().positive().max(9_999_999).optional()
const target = z.object({documentId:id, revision:id.optional(), page:position,line:position,endLine:position}).strict()
const query = z.string().max(512)

// 仅允许已注册的主窗口顶层页面。其他窗口即使知道 IPC 名字也拿不到清单或正文。
export async function dispatchLibrary(service: LibraryService, win: BrowserWindow | null | undefined, entry: string,
  event: IpcMainInvokeEvent, op: unknown, arg?: unknown, extra?: unknown, refs?: unknown) {
  if (!win || !validLibraryCaller(win,entry,event)) throw Error('library-denied')
  try {
    switch (op) {
      case 'describe': return await service.describe(id.parse(arg), id.parse(extra), z.array(id).min(1).max(12).parse(refs))
      case 'cancelDescription': return service.cancelDescription(id.parse(arg))
      case 'snapshot': return await service.snapshot(arg === true)
      case 'edit': return await service.edit(arg as Parameters<LibraryService['edit']>[0])
      case 'pick': {
        if (arg !== 'file' && arg !== 'folder') throw Error('library-invalid')
        const result = await dialog.showOpenDialog(win, {
          properties: [arg === 'folder' ? 'openDirectory' : 'openFile', ...(extra === true ? [] : ['multiSelections' as const])],
          filters: arg === 'folder' ? undefined : [{name:'Documents & Images', extensions:libraryExtensions}],
        })
        return result.canceled || !validLibraryCaller(win,entry,event) ? [] : result.filePaths
      }
      case 'search': return await service.search(query.parse(arg),id.optional().parse(extra))
      case 'preview': return await service.preview(target.parse(arg))
      case 'mentions': return await service.mentions(z.string().min(1).max(512).parse(arg),query.parse(extra),refs)
      case 'reveal': return shell.showItemInFolder(await service.location(id.parse(arg)))
      default: throw Error('library-invalid')
    }
  } catch (error) {
    throw error instanceof z.ZodError ? Error('library-invalid') : safeError(error)
  }
}
