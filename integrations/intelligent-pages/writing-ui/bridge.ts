export type HostCall = (method: string, ...args: any[]) => Promise<any>
export type PageSession = HostCall & { dispose(): void }

// A Kit mount owns one capability. Reader and editor share it, including an embedded reader.
// Never let a deferred callback look up a newer project's transport through a mutable ref.
let active: PageSession | undefined
let standalone: HostCall | undefined
const resetters = new Set<() => void>()
const expired = () => Error('页面已关闭，请返回当前项目重试。')
export function onPageReset(reset: () => void) {
  resetters.add(reset)
}
export function createPageSession(call: HostCall): PageSession {
  active?.dispose()
  const page = Object.assign(async (method: string, ...args: unknown[]) => {
    if (active !== page) throw expired()
    const result = await call(method, ...args)
    if (active !== page) throw expired()
    return result
  }, {
    dispose() {
      if (active !== page) return
      active = undefined
      standalone = undefined
      for (const reset of resetters) reset()
    },
  })
  active = page
  return page
}

// Direct standalone mounts use the same lifecycle. A stale render cannot rebind an old session.
export function bindHost(call: HostCall) {
  if (call === active || 'dispose' in call) return
  if (!active || (standalone && standalone !== call)) {
    createPageSession(call)
    standalone = call
  }
}
export function pageSession(): PageSession {
  if (!active) throw expired()
  return active
}
export function isPageCurrent(session: HostCall): boolean {
  return session === active
}
export async function invoke<T>(method: string, ...args: unknown[]): Promise<T> {
  return pageSession()(method, ...args)
}
