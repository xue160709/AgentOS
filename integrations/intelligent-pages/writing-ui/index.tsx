import { useCallback, useEffect, useRef, useState } from 'react'
import { bindHost, isPageCurrent, pageSession, type HostCall } from './bridge'
import { desktop } from './writing/ui/client'
import { message } from './writing/contract'
import { fileFromURL, internalRoute, writingURL } from './writing/routes'
import type { WritingProps } from './writing/entry'
import WritingPage from './writing/ui/WritingPage'
import { Edition, useEditionWatch } from './agentos/ui/links/client'
import { dirty } from './writing/ui/draft'
import { catalog } from './writing/ui/tree'
import './host.css'

const lastDocument = 'writing.last-document.v1'
type Props = { call: HostCall; initialUrl?: string; active?: boolean }

export default function WritingApp({ call, initialUrl, active = true }: Props) {
  bindHost(call)
  const [session] = useState(() => pageSession())
  const [initial, setInitial] = useState<WritingProps['initial']>()
  const [current, setCurrent] = useState(initialUrl || writingURL())
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [notice, setNotice] = useState('')
  const edition = useEditionWatch(!!initial && active, 'writing')
  const previousUrl = useRef(initialUrl)

  const navigate = useCallback((url: string) => {
    if (!isPageCurrent(session)) return
    if (!internalRoute(url)) return setNotice('资料链接无效。')
    if (/^\/writing(?:[?#]|$)/.test(url)) setCurrent(url)
    else void session('navigate', url).catch(e => setNotice(message(e)))
  }, [session])

  useEffect(() => {
    if (initialUrl && previousUrl.current !== initialUrl) navigate(initialUrl)
    previousUrl.current = initialUrl
  }, [initialUrl, navigate])
  useEffect(() => {
    let live = true
    const api = desktop(session)
    async function read() {
      const requested = previousUrl.current && fileFromURL(previousUrl.current)
      const prior = requested || await session('get', lastDocument).catch(() => null)
      if (!live) return
      const data = await api.open(prior || undefined)
      if (!live) return
      const stored = await api.drafts()
      if (!live) return
      const listing = catalog(data.library)
      const drafts = Object.fromEntries(Object.entries(stored ?? {}).filter(([id, draft]) =>
        draft?.base?.id === id && typeof draft.text === 'string' && Array.isArray(draft.images) && dirty(draft)))
      const latest = previousUrl.current && fileFromURL(previousUrl.current)
      setCurrent(latest && listing.entries.has(latest) ? previousUrl.current! : writingURL(data.document?.id))
      setInitial({ ...data, drafts })
    }
    // Avoid duplicate directory reads when development StrictMode replays effects.
    const timer = setTimeout(() => { void read().catch(e => { if (live) setError(message(e)) }) }, 0)
    return () => { live = false; clearTimeout(timer) }
  }, [attempt, session])
  useEffect(() => {
    const id = fileFromURL(current)
    if (initial && id) void session('set', lastDocument, id).catch(e => setNotice(message(e)))
  }, [current, initial, session])

  if (!initial) return <div className="wr-start" role={error ? 'alert' : 'status'}>
    {error || '正在打开资料库…'}
    {error && <button type="button" data-mm-label="重新打开资料库" onClick={() => {
      setError(''); setAttempt(n => n + 1)
    }}>重新打开</button>}
  </div>
  return <Edition.Provider value={edition}>
    <WritingPage active={active} url={current} initial={initial} navigate={navigate}
      warning={notice} dismissWarning={() => setNotice('')} />
  </Edition.Provider>
}
