import { isPageCurrent, pageSession } from '../../bridge'
import { forgetInsertions, savedArticle, copyUses, restoreInsertions, snapshotInsertions } from '../../agentos/ui/links/store'
import { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { message, type Article, type CreateInput, type Document, type Library } from '../contract'
import type { WritingProps } from '../entry'
import { fileFromURL, writingURL } from '../routes'
import { desktop } from './client'
import { catalog, insertFile } from './tree'
import { dirty, type Draft } from './draft'

const conflictNotice = '原文件已有新版本。已恢复未保存的编辑，可对照原稿或另存副本。'

// 基于编辑开始时的版本恢复。读取权限来自本次挂载，旧草稿不能扩大它。
function restoreBase(draft: Draft, current: Article): Article {
  return {
    ...draft.base,
    readonly: !!(draft.base.readonly || current.readonly),
    canIllustrate: current.canIllustrate && !draft.base.readonly,
  }
}

export function useDocuments({ initial, url, navigate, active }: WritingProps) {
  const [session] = useState(() => pageSession())
  const api = desktop(session)
  const [library, setLibrary] = useState(initial.library)
  const restored = initial.document && initial.drafts[initial.document.id]
  const conflict = restored && initial.document && 'text' in initial.document &&
    initial.document.revision !== restored.base.revision
  const [doc, setDoc] = useState<Document | undefined>(() =>
    restored && initial.document && 'text' in initial.document ? restoreBase(restored, initial.document) : initial.document)
  const [error, setError] = useState(conflict ? conflictNotice : initial.error || '')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(() => new Set(conflict ? [restored!.base.id] : []))
  const markFailed = useCallback((id: string, hasFailed: boolean) => setFailed(previous => {
    if (previous.has(id) === hasFailed) return previous
    const next = new Set(previous)
    if (hasFailed) next.add(id)
    else next.delete(id)
    return next
  }), [])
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
  const [canKeep, setCanKeep] = useState(false)
  const [continuation, setContinuation] = useState<(() => void) | null>(null)
  const sequence = useRef(0)
  const lock = useRef(false)
  const listing = useMemo(() => catalog(library), [library])
  const files = useMemo(() => [...listing.articles, ...listing.podcasts], [listing])
  const current = doc && listing.entries.get(doc.id)
  const article = doc && 'text' in doc ? doc : undefined
  const draft = doc && drafts[doc.id]
  // 只有未保存的文件集合变动时才重绘文件树，避免每次输入都遍历整份资料库。
  const pendingIds = Object.keys(drafts).filter(id => dirty(drafts[id])).join('\0')
  const pendingDrafts = useMemo(() => pendingIds.split('\0').flatMap(id => {
    const file = listing.entries.get(id)
    return file ? [file] : []
  }), [pendingIds, listing])
  const unsaved = !!pendingIds
  // Keep the landing document when the host opens the bare /writing route.
  const landing = initial.document?.id
  const requested = fileFromURL(url) ?? (landing && listing.entries.has(landing) ? landing : initial.error ? undefined : files[0]?.id)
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
  const [retrying, setRetrying] = useState(false)
  const persistRecovery = useCallback(async (id: string, current?: Draft) => {
    const payload = current && dirty(current) ? { ...current, insertions: snapshotInsertions(id) } : null
    const stamp = Symbol()
    recoveryVersions.current.set(id, stamp)
    let failure = ''
    try {
      await api.saveDraft(id, payload)
    } catch (error) {
      failure = (payload ? '本地恢复草稿未能同步。' : '上次恢复草稿未能清除。') + message(error)
    }
    // 过时的保存或清除回包都不能覆盖同一稿件更晚的结果。
    if (!isPageCurrent(session) || recoveryVersions.current.get(id) !== stamp) return false
    recoveryVersions.current.delete(id)
    if (failure) recoveryErrors.current.set(id, failure)
    else recoveryErrors.current.delete(id)
    setRecoveryError([...new Set(recoveryErrors.current.values())].join(' '))
    return !failure
  }, [api, session])
  useLayoutEffect(() => {
    const previous = openDrafts.current
    openDrafts.current = drafts
    for (const id of new Set([...Object.keys(previous), ...Object.keys(drafts)])) {
      const current = drafts[id]
      if (current === previous[id]) continue
      if (!(current && dirty(current)) && !(previous[id] && dirty(previous[id]))) continue
      void persistRecovery(id, current)
    }
  }, [drafts, persistRecovery])
  const retryRecovery = useCallback(async () => {
    if (retrying) return
    setRetrying(true)
    try {
      const ids = [...recoveryErrors.current.keys()]
      await Promise.all(ids.map(id => persistRecovery(id, openDrafts.current[id])))
    } finally { setRetrying(false) }
  }, [retrying, persistRecovery])
  const keepDraft = useCallback(async () => {
    const current = live.current.draft
    if (!current || !await persistRecovery(current.base.id, current) || live.current.draft !== current)
      throw Error('草稿未能暂存，请返回编辑或稍后重试。')
    setRecovered(ids => new Set([...ids, current.base.id]))
  }, [persistRecovery])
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
    markFailed(id, false)
    setDrafts((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [acknowledge, markFailed, session])
  const guard = useCallback(
    (run: () => void, allowKeep = false) => {
      if (lock.current) return
      const draft = live.current.draft
      if (draft && dirty(draft)) {
        setCanKeep(allowKeep)
        setContinuation(() => run)
      } else {
        if (draft) discard(draft.base.id)
        run()
      }
    },
    [discard],
  )
  const select = useCallback(
    (id: string, hash = '') => {
      if (id === doc?.id && !hash) return
      guard(() => navigate(writingURL(id) + hash), id !== doc?.id)
    },
    [doc?.id, guard, navigate],
  )

  const read = useCallback(
    async (id: string, recovering?: Draft) => {
      const request = ++sequence.current
      setError('')
      setNotice('')
      setLoading(true)
      try {
        const next = await api.read(id)
        if (sequence.current === request) {
          if (!next || next.id !== id) throw Error('这篇文章不在当前资料库中。')
          if (recovering && 'text' in next) {
            if (next.revision !== recovering.base.revision) {
              markFailed(id, true)
              setError(conflictNotice)
            }
            setDoc(restoreBase(recovering, next))
            return
          }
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
    [navigate, discard, api, markFailed],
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
    // 对每篇恢复稿重新核对版本，不能只检查启动时打开的第一篇。
    void read(requested, drafts[requested])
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
      markFailed(saved.id, false)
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
      markFailed(base.id, true)
      throw error
    } finally {
      lock.current = false
      setSaving(false)
    }
  }, [acknowledge, api, markFailed, session])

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
        !failed.has(draft.base.id) || lock.current) return
    // A declined write may be retried once by the user. Keep the original revision and the
    // failed flag until the host confirms success, so auto-save cannot repeat the prompt.
    await save(draft.base, draft.text, draft.images)
  }, [draft, article, failed, save])

  const saveDraft = useCallback(async (stay = false) => {
    if (!draft) return
    if (!dirty(draft)) discard(draft.base.id)
    else if (draft.base.readonly || article?.readonly || failed.has(draft.base.id)) await saveCopy(undefined, stay)
    else await save(draft.base, draft.text, draft.images)
  }, [draft, save, discard, saveCopy, failed, article?.readonly])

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
    saveFailed: !!doc && failed.has(doc.id),
    pendingDrafts,
    keepDraft: canKeep ? keepDraft : undefined,
    retryRecovery,
    retrying,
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
    useOriginal: (current: Article) => {
      if (live.current.id !== current.id || lock.current) return
      discard(current.id)
      setDoc(current)
      setError('')
      setNotice('已重新打开磁盘原稿')
    },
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
