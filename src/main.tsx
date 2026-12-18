/**
 * React 渲染入口：挂载 AppShell、启用窗口安全区监听。
 * React bootstrap: mount AppShell and subscribe to window safe-area updates.
 */

import 'katex/dist/katex.min.css'
import '@xue160709/omni-ui-react/styles.css'
import './style.css'
import { MultimodalProvider } from '@xue160709/omni-ui-react'
import { lazy, StrictMode, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AppShell } from './components/AppShell'
import { I18nProvider } from './i18n/i18n'
import { agentOsLlmResolver, agentOsMultimodalConfig } from './multimodal/config'
import { applySafeAreaToDocument, installWindowSafeAreaListeners } from './window-safe-area'

const DevTools = import.meta.env.DEV
  ? lazy(() => import('@xue160709/omni-ui-react/devtools').then(({ OmniDevTools }) => ({ default: OmniDevTools })))
  : null

function DevelopmentInspector() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const toggle = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === 'KeyO' && !event.repeat) {
        event.preventDefault()
        setVisible((previous) => !previous)
      }
    }
    window.addEventListener('keydown', toggle)
    return () => window.removeEventListener('keydown', toggle)
  }, [])
  return visible && DevTools ? (
    <aside style={{ position: 'fixed', right: 16, bottom: 16, maxWidth: '42vw', maxHeight: '70vh', overflow: 'auto',
      background: 'var(--color-token-input-background)', padding: 16, zIndex: 10000 }}>
      <Suspense fallback={null}><DevTools /></Suspense>
    </aside>
  ) : null
}

const windowEffects = window.desktop?.windowEffects

if (windowEffects?.macVibrancy) {
  document.documentElement.dataset.windowEffects = 'mac-vibrancy'
}

if (windowEffects?.windowsTitlebarOverlay) {
  document.documentElement.dataset.windowsTitlebarOverlay = 'true'
}

const appRoot = document.querySelector<HTMLDivElement>('#app')
if (!appRoot) throw new Error('Missing #app root element.')

createRoot(appRoot).render(
  <StrictMode>
    <I18nProvider>
      <MultimodalProvider
        config={agentOsMultimodalConfig}
        resolvers={[agentOsLlmResolver]}
        resolverMode="rule-first"
        language="zh-CN"
        device="desktop"
      >
        <AppShell />
        {import.meta.env.DEV && <DevelopmentInspector />}
      </MultimodalProvider>
    </I18nProvider>
  </StrictMode>,
)

installWindowSafeAreaListeners((area) => {
  applySafeAreaToDocument(area)
})

installExternalLinkHandler()

function installExternalLinkHandler() {
  document.addEventListener('click', (event) => {
    const anchor = (event.target as Element | null)?.closest?.('a[href]')
    if (!anchor) return

    const href = anchor.getAttribute('href') ?? ''
    if (!/^https?:\/\//i.test(href)) return

    event.preventDefault()
    event.stopPropagation()

    if (window.desktop?.openExternal) {
      void window.desktop.openExternal(href)
      return
    }

    window.open(href, '_blank', 'noopener,noreferrer')
  })
}
