import { lazy, Suspense, useCallback, useLayoutEffect, useState } from 'react'
import { createPageSession, type HostCall } from './writing-ui/bridge'
import ReaderPage from './reader-ui'
import './kit.css'

const Writer = lazy(() => import('./writing-ui'))
const reading = new Set(['readerQuery', 'readerStatus', 'readerFolders', 'readerSelectFolder', 'syncDailyReports', 'cite', 'exportMarkdown'])
const shared = new Set(['openExternal', 'copy'])
type Props = {
  page: 'calendar' | 'reports' | 'writing'
  initialUrl?: string
  request: (method: string, args: unknown[]) => Promise<unknown>
}

// Only the host can load these modules. Each mount gets its own revocable call
// function. Project code receives neither document contents nor this function.
export default function IntelligentPage({ page, initialUrl, request }: Props) {
  const [reference, open] = useState<string>()
  const [documentUrl, setDocumentUrl] = useState(initialUrl)
  const [call, setCall] = useState<HostCall>()
  const writing = page === 'writing'
  const dispatch = useCallback<HostCall>(async (method, ...args) => {
    if (method === 'navigate') {
      const url = String(args[0] ?? '')
      if (!writing || !/^\/(?!\/)[^\0\\\r\n]{0,4096}$/.test(url)) throw new Error('不支持此资料链接')
      if (/^\/writing(?:[?#]|$)/.test(url)) {
        setDocumentUrl(url)
        open(undefined)
      } else open(url)
      return
    }
    if (method === 'get' || method === 'set') return request(writing ? 'writing.call' : 'reading.call', [method, args])
    if (reading.has(method)) return request('reading.call', [method, args])
    if (!writing && !shared.has(method)) throw new Error('阅读界面不允许此操作')
    return request(writing ? 'writing.call' : 'reading.call', [method, args])
  }, [writing, request])
  useLayoutEffect(() => {
    const session = createPageSession(dispatch)
    setCall(() => session)
    return () => session.dispose()
  }, [dispatch])
  if (!call) return null
  if (page !== 'writing') return <div className="ip-root">
    <ReaderPage page={page} initialUrl={initialUrl} call={call} />
  </div>
  return <div className="ip-root">
    <div className="ip-root" hidden={!!reference} inert={!!reference}>
      <Suspense fallback={<div className="reader-wait" role="status">正在打开写作…</div>}>
        <Writer call={call} active={!reference} initialUrl={documentUrl} />
      </Suspense>
    </div>
    {reference && <div className="ip-attachment">
      <div><button type="button" className="btn btn-toolbar" data-mm-label="回到写作" onClick={() => open(undefined)}>← 回到写作</button></div>
      <div><ReaderPage key={reference} page="reports" initialUrl={reference} call={call} writingAvailable /></div>
    </div>}
  </div>
}
