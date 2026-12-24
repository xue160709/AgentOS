import { pageSession, type HostCall } from '../../bridge'
import type { WritingAPI } from '../contract'

// All host entry points are enumerated. The page never receives paths as writable handles.
const clients = new WeakMap<HostCall, WritingAPI>()
export function desktop(invoke: HostCall = pageSession()): WritingAPI {
  const cached = clients.get(invoke)
  if (cached) return cached
  const api: WritingAPI = {
    open: id => invoke('open', id),
    read: id => invoke('read', id),
    image: (id, source) => invoke('image', id, source),
    link: (id, source) => invoke('link', id, source),
    addFolder: kind => invoke('addFolder', kind),
    removeFolder: id => invoke('removeFolder', id),
    create: input => invoke('create', input),
    save: input => invoke('save', input),
    saveCopy: input => invoke('saveCopy', input),
    setDirty: dirty => invoke('setDirty', dirty),
    drafts: () => invoke('drafts'),
    saveDraft: (id, draft) => invoke('saveDraft', id, draft),
    copy: content => invoke('copy', content),
    pdf: (id, payload) => invoke('pdf', id, payload),
    audio: (id, offset, length) => invoke('audio', id, offset, length),
    capabilities: () => invoke('capabilities'),
    draft: input => invoke('draft', input),
    publish: (doc, category) => invoke('publish', doc, category),
    illustrate: (doc, instructions) => invoke('illustrate', doc, instructions),
    progress: id => invoke('progress', id),
    openExternal: url => invoke('openExternal', url),
    openProjectWindow: id => invoke('openProjectWindow', id),
  }
  clients.set(invoke, api)
  return api
}
export const copyText = (text: string) => desktop().copy({ html: '', text })
