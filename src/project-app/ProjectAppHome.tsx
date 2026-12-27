import { Component, Suspense, useLayoutEffect, useRef, useState } from 'react'
import type { WorkspaceProject } from '../components/types'
import { useI18n, type AppLocale } from '../i18n/i18n'
import { PROJECT_APP_METHODS, type AppCommand, type AppCapability, type AppResponse } from './contract'
import { renderProject, type ProjectRender } from './NativeTree'
import { draftQueue, pendingRecovery, privateSaveKey } from './draft-queue'
import { watchWebLayout } from './web-layout'
import './ProjectAppHome.css'

type Props = {
  hidden?: boolean
  navigationId?: string
  publishMenu?: (projectId: string, items: import('./navigation').NavigationItem[]) => void
  project: WorkspaceProject
  onDevelop: () => void
  onSettings: () => void
  entryUrl?: string
  onPeer?: (projectId: string, url: string) => void
}
const copy = {
  zh: {
    loading: '正在打开项目界面…', failed: '项目界面未能打开', stopped: '项目界面已停用',
    resume: '重新启用', retry: '重新打开', develop: '开发界面', settings: '项目设置', dismiss: '关闭提示',
    timeout: '界面启动超时。请重新打开，或在开发窗口修复。',
    unavailable: '无法连接 AgentOS。请重新打开项目。', rejected: '无法执行这项请求。', error: '项目界面运行出错。',
  },
  en: {
    loading: 'Opening project interface…', failed: 'Couldn’t open the project interface', stopped: 'Project interface disabled',
    resume: 'Enable again', retry: 'Reopen', develop: 'Develop interface', settings: 'Project settings', dismiss: 'Dismiss',
    timeout: 'Startup timed out. Reopen the interface or repair it in the development window.',
    unavailable: 'Couldn’t connect to AgentOS. Reopen this project.', rejected: 'Request unavailable.', error: 'Project interface error.',
  },
}

// Reading and writing belong to the reviewed host components. The guest
// cannot call their private methods, even if it fabricates an SDK packet.
const methods = new Set(Object.keys(PROJECT_APP_METHODS).filter(key => !/^(reading|writing)\./.test(key)))
type InitialView =
  | { state: 'loading' | 'stopped' }
  | { state: 'failed'; message: string }
type Mounted = { state: 'native'; ready: boolean; mounted: () => void; failed: (reason: string) => void } & ProjectRender
type WebView = { state: 'web'; session: string; layout: (bounds: import('./extensions').WebBounds | null) => void }
type View = InitialView | Mounted | WebView
type HomeProps = Props & {
  locale: AppLocale
  resume: boolean
  initial: InitialView
  onRetry: (resume: boolean) => void
  onWarning: (message: string) => void
}

class NativeBoundary extends Component<{ view: Mounted }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: unknown) { this.props.view.failed(String(error).slice(0, 500)) }
  componentDidMount() { if (!this.state.failed) this.props.view.mounted() }
  render() { return this.state.failed ? null : this.props.view.content }
}

function WebSurface({ view, label }: { view: WebView; label: string }) {
  const host = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    if (!host.current) return
    const unsubscribe = window.desktop?.onProjectAppNotice?.(notice => {
      if (notice.webReady === view.session) setReady(true)
    })
    const stop = watchWebLayout(host.current, view.layout)
    return () => { unsubscribe?.(); stop() }
  }, [view])
  return <div ref={host} className="project-app-home__web" data-testid="project-app-web"
    data-state={ready ? 'ready' : 'loading'} aria-busy={!ready}>
    {!ready && <div className="project-app-home__status" role="status">{label}</div>}
  </div>
}

function ProjectSurface({ project, navigationId: target, publishMenu, locale, resume, initial, onRetry, onDevelop, onSettings, onWarning, entryUrl, onPeer }: HomeProps) {
  const [initialEntry] = useState(entryUrl)
  const [navigationId] = useState(target)
  const previousTarget = useRef(target)
  const navigate = useRef(onPeer)
  navigate.current = onPeer
  const strings = copy[locale]
  const [view, setView] = useState<View>(initial)
  const projectId = project.id

  // Legacy and native pages still mount with their requested navigation ID.
  // A stale response must never remount over a more recent sidebar choice.
  const retryRef = useRef(onRetry)
  retryRef.current = onRetry
  useLayoutEffect(() => {
    if (previousTarget.current === target) return
    previousTarget.current = target
    if (!target || view.state !== 'web' || initialEntry) {
      retryRef.current(false)
      return
    }
    let current = true
    const fallback = () => { if (current) retryRef.current(false) }
    const timer = window.setTimeout(fallback, 1500)
    void window.desktop?.projectApp?.({ op: 'webNavigate', session: view.session, navigationId: target })
      .then(result => {
        window.clearTimeout(timer)
        if (!result.ok || result.value !== true) fallback()
      }, fallback)
    return () => { current = false; window.clearTimeout(timer) }
  }, [target, view, initialEntry])

  useLayoutEffect(() => {
    if (initial.state !== 'loading') return
    let live = true
    let session: string | undefined
    let worker: Worker | undefined
    let timeout: number | undefined
    let confirming = false
    let ready = false
    let lastId = 0
    let sequence = 0
    let delivered = 0
    let permissions: AppCapability[] = []
    const drafts = draftQueue(projectId)
    const queue: (() => void)[] = []
    const invoke = async (command: AppCommand): Promise<AppResponse> => {
      try {
        const result = await window.desktop?.projectApp?.(command)
        if (result) return result
      } catch { /* Transport errors must not disclose arguments or credentials. */ }
      return { ok: false, message: strings.unavailable }
    }
    function release() {
      live = false
      window.clearTimeout(timeout)
      worker?.terminate()
      worker = undefined
      const current = session
      session = undefined
      for (const resume of queue.splice(0)) resume()
      return current
    }
    function fail(message: string) {
      if (!live) return
      const current = release()
      setView({ state: 'failed', message })
      if (current) drafts.close(async () => {
        await invoke({ op: 'failed', session: current, message })
        await invoke({ op: 'close', session: current })
      })
    }
    // Provisional versions cannot access host data until their first tree has
    // been validated AND React has successfully mounted it in the main window.
    async function mounted() {
      if (!live || !session || confirming) return
      confirming = true
      const result = await invoke({ op: 'ready', session })
      if (!live) return
      if (!result.ok) return fail(result.message)
      ready = true
      window.clearTimeout(timeout)
      setView(old => old.state === 'native' ? { ...old, ready: true } : old)
      for (const resume of queue.splice(0)) resume()
    }
    async function request(method: string, args: unknown[]) {
      if (!live || !session || queue.length >= 64) throw new Error(strings.unavailable)
      if (!ready) await new Promise<void>(resolve => queue.push(resolve))
      if (!live || !session) throw new Error(strings.unavailable)
      const current = session
      const perform = () => invoke({ op: 'call', session: current, method, args })
      const saveKey = privateSaveKey(method, args)
      if (saveKey) {
        return drafts.save(saveKey, async () => {
          const result = await perform()
          if (!result.ok) throw new Error(result.message)
          return result.value
        })
      }
      const result = await perform()
      if (!live) throw new Error(strings.unavailable)
      if (!result.ok) throw new Error(result.message)
      return result.value
    }
    function dispatch(event: number, value?: string) {
      const seq = ++sequence
      if (live && ready) worker?.postMessage({ event, value, seq })
      return seq
    }
    async function openPeer(url: string) {
      const id = await request('reading.call', ['peerTarget', [url]])
      if (!live) throw Error(strings.unavailable)
      if (typeof id !== 'string' || !navigate.current) return false
      navigate.current(id, url)
      return true
    }
    function receive({ data }: MessageEvent) {
      if (!live || !session || !data || typeof data !== 'object') return
      if (typeof data.failed === 'string') return fail(data.failed.slice(0, 500) || strings.error)
      if (Array.isArray(data.tree)) {
        try {
          if (data.ack < delivered || data.ack > sequence) throw new Error(strings.rejected)
          const next = renderProject(data.tree, data.ack, {
            permissions, dispatch, request, entryUrl: initialEntry, openPeer, locale,
          })
          delivered = data.ack
          setView({ state: 'native', ...next, ready, mounted, failed: fail })
        } catch (error) { fail(String(error).slice(0, 500)) }
        return
      }
      const { id, method, args } = data
      if (!Number.isSafeInteger(id) || id <= lastId) return
      lastId = id
      if (!methods.has(method) || !Array.isArray(args) || args.length > 8) {
        worker?.postMessage({ id, ok: false, message: strings.rejected })
        return
      }
      void request(method, args).then(
        value => worker?.postMessage({ id, ok: true, value }),
        error => worker?.postMessage({ id, ok: false, message: error instanceof Error ? error.message : strings.rejected }),
      )
    }
    async function start() {
      const closing = pendingRecovery(projectId)
      if (closing) await closing
      if (!live) return
      const result = await invoke({ op: 'open', projectId, resume, navigationId, entryUrl: initialEntry })
      if (!live) {
        if (result.ok && result.mount) await invoke({ op: 'close', session: result.mount.session })
        return
      }
      if (!result.ok) return fail(result.message)
      if (!result.mount) {
        if ((result.value as { stopped?: boolean } | undefined)?.stopped) return setView({ state: 'stopped' })
        return fail(strings.unavailable)
      }
      const mount = result.mount
      session = mount.session
      publishMenu?.(projectId, mount.manifest.navigation ?? [])
      permissions = mount.manifest.permissions
      if (mount.warning) onWarning(mount.warning)
      if (mount.manifest.api === 2 && mount.manifest.mode === 'web') {
        // Only main owns the isolated web page and can commit its first render.
        setView({ state: 'web', session, layout: bounds => {
          if (!live) return
          void invoke({ op: 'web', session: mount.session, bounds }).then(response => {
            if (!response.ok && live) fail(response.message)
          })
        } })
        return
      }
      try {
        // The worker program is part of the host. User TSX is separate input to
        // QuickJS and cannot run as JavaScript in the worker or the UI process.
        const src = URL.createObjectURL(new Blob([mount.worker], { type: 'text/javascript' }))
        try { worker = new Worker(src) } finally { URL.revokeObjectURL(src) }
        worker.onmessage = receive
        worker.onmessageerror = () => fail(strings.error)
        worker.onerror = e => { e.preventDefault(); fail(e.message?.slice(0, 500) || strings.error) }
        timeout = window.setTimeout(() => fail(strings.timeout), 20_000)
        worker.postMessage({ init: mount.script })
      } catch { fail(strings.error) }
    }

    const opening = window.setTimeout(start, 0)
    return () => {
      window.clearTimeout(opening)
      const current = release()
      if (current) drafts.close(() => invoke({ op: 'close', session: current }))
    }
  }, [projectId, locale, resume, initial, strings, onWarning, initialEntry, publishMenu, navigationId])

  if (view.state === 'failed' || view.state === 'stopped') {
    const stopped = view.state === 'stopped'
    const label = stopped ? strings.resume : strings.retry
    return <div className="project-app-home__status" role={stopped ? 'status' : 'alert'}>
      <strong>{stopped ? strings.stopped : strings.failed}</strong>
      {view.state === 'failed' && <p>{view.message}</p>}
      <div className="project-app-home__actions">
        <button type="button" className="btn btn-primary" data-mm-label={label} onClick={() => onRetry(stopped)}>{label}</button>
        <button type="button" className="btn btn-ghost" data-mm-label={strings.develop} onClick={onDevelop}>{strings.develop}</button>
        <button type="button" className="btn btn-ghost" data-mm-label={strings.settings} onClick={onSettings}>{strings.settings}</button>
      </div>
    </div>
  }
  if (view.state === 'web') return <WebSurface view={view} label={strings.loading} />
  const loading = <div className="project-app-home__status" role="status">{strings.loading}</div>
  if (view.state !== 'native') return loading
  return <>
    <div className="project-app-native" data-content={view.kind} hidden={!view.ready}>
      <Suspense fallback={view.ready ? loading : null}><NativeBoundary view={view} /></Suspense>
    </div>
    {!view.ready && loading}
  </>
}

function BoundHome(props: Props & { locale: AppLocale }) {
  const { project, locale } = props
  const strings = copy[locale]
  const updateLabel = locale === 'en' ? 'Update page' : '更新页面'
  const [warning, setWarning] = useState('')
  const [edited, setEdited] = useState(false)
  async function update() {
    const result = await window.desktop?.projectApp?.({op:'update', projectId:project.id})
    if (result && !result.ok) setWarning(result.message)
    if (result?.ok) window.dispatchEvent(new Event('project-pages-changed'))
  }
  const [request, setRequest] = useState<{ key: number; resume: boolean; initial: InitialView }>({
    key: 0, resume: false, initial: { state: 'loading' },
  })
  const retry = (resume: boolean) => {
    setWarning('')
    setRequest(old => ({ key: old.key + 1, resume, initial: { state: 'loading' } }))
  }
  useLayoutEffect(() => window.desktop?.onProjectAppNotice?.(notice => {
    if (notice.projectId !== project.id) return
    if (notice.sourceChanged) setEdited(true)
    if (notice.stopped || notice.changed || notice.failed) {
      setEdited(false)
      const initial: InitialView = notice.failed
        ? { state: 'failed', message: notice.error || strings.error }
        : { state: notice.stopped ? 'stopped' : 'loading' }
      setWarning('')
      setRequest(old => ({ key: old.key + 1, resume: false, initial }))
    }
    if (notice.error && !notice.failed) setWarning(notice.error)
  }), [project.id, strings])

  return <section hidden={props.hidden} className={props.hidden ? undefined : 'project-app-home'} aria-label={project.name}>
    {edited && <div className="project-app-home__notice" role="status">
      <span>{locale==='en'?'Page source changed. Save your work before updating.':'页面源码有变化，请先保存编辑。'}</span>
      <button type="button" className="btn btn-ghost btn-compact" data-mm-label={updateLabel}
        data-mm-ignore="true" data-mm-sensitive="true" onClick={() => void update()}>
        {updateLabel}
      </button>
    </div>}
    {warning && <div className="project-app-home__notice"  role="alert">
      <span>{warning}</span>
      <button type="button" className="btn btn-ghost btn-compact" data-mm-label={strings.dismiss} onClick={() => setWarning('')}>
        {strings.dismiss}
      </button>
    </div>}
    <ProjectSurface key={request.key} {...props} resume={request.resume} initial={request.initial}
      onRetry={retry} onWarning={setWarning} />
  </section>
}

export function ProjectAppHome(props: Props) {
  const { locale } = useI18n()
  const { project } = props
  // 目录授权、应用身份和语言变化时抛弃旧视图，异步返回的旧挂载也会主动释放。
  const key = JSON.stringify([project.id, project.name, project.space, locale])
  return <BoundHome key={key} {...props} locale={locale} />
}
