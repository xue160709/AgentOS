import { useWorkspaceVoice, voicePlan } from '../multimodal/workspace-voice'
import { useEffect, useRef, useState } from 'react'
import { writeClipboardText } from './chat/clipboard'
import { browserUrl } from '../side-tools'
import { useI18n } from '../i18n/i18n'
import { IconInline } from '../icon-inline'

export function SideBrowser({ partition, title, initialUrl='' }: { partition: string; initialUrl?:string; title: (text: string) => void }) {
  const { locale } = useI18n()
  const zh = locale === 'zh'
  const [address, setAddress] = useState(initialUrl)
  const [src, setSrc] = useState(initialUrl)
  const [error, fail] = useState('')
  const [history, setHistory] = useState({ back: false, forward: false })
  const host = useRef<HTMLDivElement>(null)
  const load = useRef({ completed: 0, failed: 0, navigated: 0 })
  const web = useRef<Electron.WebviewTag | null>(null)
  const heading = useRef(title)
  heading.current = title
  const invalid = zh ? '请输入有效的 HTTP 或 HTTPS 地址' : 'Enter an HTTP or HTTPS URL'
  const unavailable = zh ? '网页未能加载，请检查地址后重试' : 'Page unavailable. Check the URL and retry.'
  useEffect(() => {
    const view = web.current
    if (!view) return
    const navigate = () => {
      load.current.navigated++
      setAddress(view.getURL())
      setHistory({ back: view.canGoBack(), forward: view.canGoForward() })
      if (view.getURL()) heading.current(view.getTitle() || new URL(view.getURL()).hostname)
    }
    const updateTitle = () => heading.current(view.getTitle() || view.getURL())
    const failed = (e: Electron.DidFailLoadEvent) => {
      if (e.isMainFrame && e.errorCode !== -3) { load.current.failed++; fail(unavailable) }
    }
    const reset = () => fail('')
    const completed = () => { load.current.completed++ }
    view.addEventListener('did-finish-load', completed)
    view.addEventListener('did-start-loading', reset)
    view.addEventListener('did-fail-load', failed)
    view.addEventListener('did-navigate', navigate)
    view.addEventListener('did-navigate-in-page', navigate)
    view.addEventListener('page-title-updated', updateTitle)
    return () => {
      view.removeEventListener('did-finish-load', completed)
      view.removeEventListener('did-start-loading', reset)
      view.removeEventListener('did-fail-load', failed)
      view.removeEventListener('did-navigate', navigate)
      view.removeEventListener('did-navigate-in-page', navigate)
      view.removeEventListener('page-title-updated', updateTitle)
    }
  }, [src, unavailable])
  const visit = (url: string) => {
    fail('')
    setAddress(url)
    if (web.current) void web.current.loadURL(url).catch(() => fail(unavailable))
    else setSrc(url)
  }
  const navigation = (key: string, run: () => void, back = false, label?: string) =>
    voicePlan([partition, src, address, key], async ({ wait }) => {
      const { completed, navigated, failed } = load.current
      run()
      await wait(() => load.current.failed !== failed || load.current.completed > completed ||
        (back && load.current.navigated > navigated), 6500)
      return load.current.failed === failed && (load.current.completed > completed || (back && load.current.navigated > navigated))
    }, label)
  useWorkspaceVoice([partition, address, src, history, error], {
    browseSide: ([target]) => {
      const url = browserUrl(target)
      if (!url || new URL(url).origin === location.origin) return
      return navigation(url, () => visit(url), false, url)
    },
    copyBrowserUrl: () => {
      const view = web.current
      if (!view || !src || error || !load.current.completed || view.isLoading()) return
      const url = browserUrl(view.getURL())
      if (!url || url !== address || url !== view.getURL()) return
      return voicePlan([partition, url, load.current.navigated, load.current.completed],
        () => view === web.current && !view.isLoading() && view.getURL() === url && writeClipboardText(url),
        new URL(url).host)
    },
    browserBack: () => history.back && web.current && navigation('back', () => web.current?.goBack(), true),
    browserReload: () => !!src && web.current && navigation('reload', () => web.current?.reload()),
  }, host)
  return (
    <div className="side-browser" ref={host}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const url = browserUrl(address)
          if (!url || new URL(url).origin === location.origin) return fail(invalid)
          visit(url)
        }}
      >
        <button
          type="button"
          disabled={!history.back}
          data-mm-label={zh ? '后退' : 'Back'} title={zh ? '后退' : 'Back'}
          onClick={() => web.current?.goBack()}
        >
          ←
        </button>
        <button
          type="button"
          disabled={!history.forward}
          data-mm-label={zh ? '前进' : 'Forward'} title={zh ? '前进' : 'Forward'}
          onClick={() => web.current?.goForward()}
        >
          →
        </button>
        <button type="button" disabled={!src} data-mm-label={zh ? '刷新' : 'Reload'} title={zh ? '刷新' : 'Reload'} onClick={() => web.current?.reload()}>
          <IconInline name="refresh" />
        </button>
        <input
          autoFocus
          data-mm-label={zh ? '网址' : 'URL'}
          aria-label={zh ? '网址' : 'URL'}
          placeholder={zh ? '输入网址，按回车访问' : 'Enter a URL'}
          value={address}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setAddress(e.target.value)}
        />
      </form>
      {error && <p role="alert">{error}</p>}
      {src ? (
        <webview
          ref={(el) => {
            web.current = el as Electron.WebviewTag | null
          }}
          partition={partition}
          src={src}
        />
      ) : (
        <div className="side-browser-empty">
          <IconInline name="globe" />
          {zh ? '在上方输入网址或本地服务地址' : 'Enter a website or localhost address above'}
        </div>
      )}
    </div>
  )
}
