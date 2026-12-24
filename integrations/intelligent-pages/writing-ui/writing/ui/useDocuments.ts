import { isPageCurrent, pageSession } from '../../bridge'
import { forgetInsertions, savedArticle, copyUses, restoreInsertions, snapshotInsertions } from '../../agentos/ui/links/store'
import { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { message, type Article, type CreateInput, type Document, type Library } from '../contract'
import type { WritingProps } from '../entry'
import { fileFromURL, writingURL } from '../routes'
import { desktop } from './client'
import { catalog, insertFile } from './tree'
import { dirty, type Draft } from './draft'

export function useDocuments({ initial, url, navigate, active }: WritingProps) {
  const [session] = useState(() => pageSession())
  const api = desktop(session)
  const [library, setLibrary] = useState(initial.library)
  const restored = initial.document && initial.drafts[initial.document.id]
  const conflict = restored && initial.document && 'text' in initial.document &&
    initial.document.revision !== restored.base.revision
  const [doc, setDoc] = useState<Document | undefined>(restored?.base ?? initial.document)
  const [error, setError] = useState(conflict ? '原文件已有新版本。已恢复未保存的编辑，可另存副本。' : initial.error || '')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failedId, setFailedId] = useState<string | undefined>(conflict ? restored?.base.id : undefined)
  const [drafts, setDrafts] = useState<Record<string, Draft>>(initial.drafts)
  useLayoutEffect(() => {
    if (isPageCurrent(session))
      for (const [id, draft] of Object.entries(initial.drafts)) restoreInsertions(id, draft.insertions)
  }, [initial.drafts, session])
  const [copying, setCopying] = useState(false)
  const [recovered, setRecovered] = useState(() => new Set(Object.keys(initial.drafts)))
  const acknowledge = useCallback((id: string) => setRecovered(ids => {
    if (!ids.has(id)) return ids
    const next = new Set(ids)
    next.delete(id)
    return next
  }), [])
  const [continuation, setContinuation] = useState<(() => void) | null>(null)
  const sequence = useRef(0)
  const lock = useRef(false)
  const listing = useMemo(() => catalog(library), [library])
  const files = useMemo(() => [...listing.articles, ...listing.podcasts], [listing])
  const current = doc && listing.entries.get(doc.id)
  const article = doc && 'text' in doc ? doc : undefined
  const draft = doc && drafts[doc.id]
  const unsaved = Object.values(drafts).some(dirty)
  // Keep the landing document when the host opens the bare /writing route.
  const landing = initial.document?.id
  const requested = fileFromURL(url) ?? (landing && listing.entries.has(landing) ? landing : files[0]?.id)
  const live = useRef({ active, id: doc?.id, draft, url })
  useLayoutEffect(() => {
    live.current = { active, id: doc?.id, draft, url }
  }, [active, doc?.id, draft, url])

  // Preserve unsaved per-document drafts across tab switches. Once a clean
  // editor leaves, its transient quotation choices no longer belong to a draft.
  const openDrafts = useRef(drafts)
  // Hand every committed revision to the host before a tab switch can unmount this tree.
  // The host owns coalescing and keeps its writer alive until the final save or clear is durable.
  const recoveryVersions = useRef(new Map<string, symbol>())
  const recoveryErrors = useRef(new Map<string, string>())
  const [recoveryError, setRecoveryError] = useState('')
  useLayoutEffect(() => {
    const versions = recoveryVersions.current
    return () => versions.clear()
  }, [])
  useLayoutEffect(() => {
    const previous = openDrafts.current
    openDrafts.current = drafts
    for (const id of new Set([...Object.keys(previous), ...Object.keys(drafts)])) {
      const current = drafts[id]
      if (current === previous[id]) continue
      const payload = current && dirty(current) ? { ...current, insertions: snapshotInsertions(id) } : null
      if (!payload && !(previous[id] && dirty(previous[id]))) continue
      const stamp = Symbol()
      recoveryVersions.current.set(id, stamp)
      const finish = (failure?: string) => {
        if (!isPageCurrent(session) || recoveryVersions.current.get(id) !== stamp) return
        recoveryVersions.current.delete(id)
        if (failure) recoveryErrors.current.set(id, failure)
        else recoveryErrors.current.delete(id)
        setRecoveryError([...new Set(recoveryErrors.current.values())].join(' '))
      }
      void api.saveDraft(id, payload).then(() => finish(), error => {
        finish((payload ? '本地恢复草稿未能同步。' : '上次恢复草稿未能清除。') + message(error))
      })
    }
  }, [drafts, api, session])
  useEffect(() => {
    if (!article) return
    const id = article.id
    return () => {
      const draft = openDrafts.current[id]
      if (isPageCurrent(session) && (!draft || !dirty(draft))) forgetInsertions(id)
    }
  }, [article?.id, session])
  const update = useCallback((next: Draft) => {
    setDrafts((prev) => ({ ...prev, [next.base.id]: next }))
  }, [])
  const discard = useCallback((id: string) => {
    if (isPageCurrent(session)) forgetInsertions(id)
    acknowledge(id)
    setFailedId((previous) => (previous === id ? undefined : previous))
    setDrafts((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [acknowledge, session])
  const guard = useCallback(
    (run: () => void) => {
      if (lock.current) return
      const draft = live.current.draft
      if (draft && dirty(draft)) setContinuation(() => run)
      else {
        if (draft) discard(draft.base.id)
        run()
      }
    },
    [discard],
  )
  const select = useCallback(
    (id: string, hash = '') => {
      if (id === doc?.id && !hash) return
      guard(() => navigate(writingURL(id) + hash))
    },
    [doc?.id, guard, navigate],
  )

  const read = useCallback(
    async (id: string) => {
      const request = ++sequence.current
      setError('')
      setNotice('')
      setLoading(true)
      try {
        const next = await api.read(id)
        if (sequence.current === request) {
          const openDraft = live.current.draft
          if (openDraft?.base.id !== id || !dirty(openDraft)) {
            if (openDraft?.base.id === id) discard(id)
            setDoc(next)
          }
        }
      } catch (error) {
        if (sequence.current === request) {
          setError(message(error))
          const current = live.current
          if (current.active && current.id !== id) navigate(writingURL(current.id), true)
        }
      } finally {
        if (sequence.current === request) setLoading(false)
      }
    },
    [navigate, discard, api],
  )

  // A reading link can select another file while the editor is hidden.
  // A draft is always paired with the exact revision it was started from.
  useEffect(() => {
    if (!active) return
    setLoading(false)
    if (!requested || requested === doc?.id) return
    if (!listing.entries.has(requested)) {
      setError('这篇文章不在当前资料库中。')
      navigate(writingURL(doc?.id), true)
      return
    }
    if (drafts[requested]) {
      setDoc(drafts[requested].base)
      setError('')
      setNotice('')
      return
    }
    void read(requested)
    return () => {
      sequence.current++
    }
  }, [active, requested, doc?.id, navigate, read, listing, drafts])

  useLayoutEffect(() => {
    if (!unsaved) return
    void api.setDirty(true).catch((error) => setError(message(error)))
    return () => {
      void api.setDirty(false).catch((error) => setError(message(error)))
    }
  }, [unsaved, api])

  const save = useCallback(async (base: Article, text: string, images: Draft['images'] = []) => {
    if (lock.current) throw new Error('正在保存，请稍候。')
    lock.current = true
    setSaving(true)
    setError('')
    try {
      const saved = await api.save({ id: base.id, revision: base.revision, text, images })
      if (!isPageCurrent(session)) return
      savedArticle(saved.id, saved.text)
      acknowledge(saved.id)
      if (live.current.id === saved.id) setDoc(saved)
      setFailedId((previous) => (previous === saved.id ? undefined : previous))
      // A disk write can finish after another keystroke. Advance the base
      // revision, keeping the newer text and only uncommitted attachments.
      setDrafts((previous) => {
        const current = previous[saved.id]
        if (!current) return previous
        const next = { ...previous }
        if (current.text === saved.text) delete next[saved.id]
        else
          next[saved.id] = {
            ...current,
            base: saved,
            images: current.images.filter((item) => !saved.text.includes('attachments/' + item.name)),
          }
        return next
      })
    } catch (error) {
      setFailedId(base.id)
      throw error
    } finally {
      lock.current = false
      setSaving(false)
    }
  }, [acknowledge, api, session])

  // 副本始终获得新的文档身份，不覆盖旧文件，也不给只读文档授予写入权限。
  const saveCopy = useCallback(async (name?: string, stay = false, directory?: string) => {
    if (lock.current || !article) throw Error('请等当前操作结束后再试。')
    const id = article.id
    lock.current = true
    setCopying(true)
    setSaving(true)
    try {
      const copy = await api.saveCopy({
        id, revision: article.revision, text: draft?.text ?? article.text, images: draft?.images ?? [], name,
        ...(directory ? { directory } : {}),
      })
      ++sequence.current
      if (!isPageCurrent(session)) return
      copyUses(id, { id: copy.article.id, name: copy.file.name }, copy.article.text)
      discard(id)
      setLibrary(copy.library)
      setError('')
      const destination = catalog(copy.library).destinations.find(row => row.id === copy.file.parent)
      setNotice('已另存到「' + (destination?.name || '我的草稿') + '」 · ' + copy.file.name)
      if (!stay && live.current.active && live.current.id === id) {
        setDoc(copy.article)
        navigate(writingURL(copy.file.id))
      }
    } finally {
      lock.current = false
      setCopying(false)
      setSaving(false)
    }
  }, [article, draft, discard, navigate, api, session])

  const retrySave = useCallback(async () => {
    if (!draft || !dirty(draft) || draft.base.readonly || article?.readonly ||
        failedId !== draft.base.id || lock.current) return
    // A declined write may be retried once by the user. Keep the original revision and the
    // failed flag until the host confirms success, so auto-save cannot repeat the prompt.
    await save(draft.base, draft.text, draft.images)
  }, [draft, article, failedId, save])

  const saveDraft = useCallback(async (stay = false) => {
    if (!draft) return
    if (!dirty(draft)) discard(draft.base.id)
    else if (draft.base.readonly || failedId === draft.base.id) await saveCopy(undefined, stay)
    else await save(draft.base, draft.text, draft.images)
  }, [draft, save, discard, saveCopy, failedId])

  const refresh = useCallback(async () => {
    const request = ++sequence.current
    setLoading(true)
    setError('')
    try {
      const result = await api.open(doc?.id)
      if (request !== sequence.current) return
      startTransition(() => {
        setLibrary(result.library)
        setDoc(result.document)
        setNotice(result.error ? '' : '已重新读取资料库')
        setError(result.error ?? '')
        if (live.current.active && doc?.id !== result.document?.id) navigate(writingURL(result.document?.id), true)
      })
    } catch (error) {
      setError(message(error))
    } finally {
      if (request === sequence.current) setLoading(false)
    }
  }, [doc?.id, navigate, api])
  const replaceLibrary = useCallback(
    (next: Library) => {
      // The host changes routes in a transition. Commit the index at the same
      // priority so the old URL is never looked up in the replacement index.
      startTransition(() => {
        setLibrary(next)
        setError('')
        const nextList = catalog(next)
        if (doc && nextList.entries.has(doc.id)) return
        const first = nextList.articles[0] || nextList.podcasts[0]
        setDoc(undefined)
        if (live.current.active) navigate(writingURL(first?.id), true)
      })
    },
    [doc, navigate],
  )
  const create = useCallback(
    async (input: CreateInput) => {
      const { file, article } = await api.create(input)
      ++sequence.current
      setLoading(false)
      startTransition(() => {
        setLibrary((prev) => ({ ...prev, articles: insertFile(prev.articles, file) }))
        setDoc(article)
        setError('')
        setNotice(input.text === undefined ? '' : '已导入 ' + file.name)
        if (input.text === undefined) update({ base: article, text: article.text, images: [] })
        if (live.current.active) navigate(writingURL(file.id))
      })
    },
    [navigate, update, api],
  )
  const afterIllustration = useCallback(
    (id: string) => {
      if (live.current.id === id && (!live.current.draft || !dirty(live.current.draft)) && !lock.current)
        void read(id)
    },
    [read],
  )

  return {
    library,
    listing,
    files,
    current,
    doc,
    article,
    draft,
    update,
    saveFailed: !!doc && doc.id === failedId,
    saveDraft,
    retrySave,
    saveCopy,
    copying,
    recoveryError,
    recovered: !!doc && recovered.has(doc.id),
    select,
    guard,
    continuation,
    setContinuation,
    discard,
    create,
    refresh,
    replaceLibrary,
    afterIllustration,
    error,
    setError,
    notice,
    setNotice,
    busy: saving || loading,
    saving,
  }
}
