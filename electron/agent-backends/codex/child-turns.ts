import { fields, type Fields } from '../timeline'

type Child = {
  parent: string
  turnId?: string
  lifetime: AbortController
  // Only re-used child threads need a fence against earlier turns.
  retired?: Set<string>
}

/** A child can finish while its parent is still running. Keep the binding for
 * matching late output, but immediately withdraw all of that child's prompts. */
export class CodexChildTurns {
  private readonly children = new Map<string, Child>()

  register(id: string, parent: string, restart = false) {
    const existing = this.children.get(id)
    if (existing && (!restart || !existing.lifetime.signal.aborted || existing.parent !== parent)) return false
    if (parent && !this.live(parent)) return false
    const retired = existing && (existing.retired ?? new Set<string>())
    if (existing?.turnId) retired?.add(existing.turnId)
    this.children.set(id, {parent, lifetime:new AbortController(), retired})
    return !!existing
  }

  live(id: string) {
    const child = this.children.get(id)
    return !!child && !child.lifetime.signal.aborted
  }

  signal(id: unknown) {
    return typeof id === 'string' ? this.children.get(id)?.lifetime.signal : undefined
  }

  matches(id: string, rec: Fields, notification?: string) {
    const child = this.children.get(id)
    if (!child) return false
    const nested = fields(rec.turn).id
    const turnId = rec.turnId ?? nested
    if (turnId !== undefined && (typeof turnId !== 'string' || !turnId ||
      (nested !== undefined && nested !== turnId) || (child.turnId && turnId !== child.turnId))) return false
    // A permission request cannot register itself as the current turn.
    if (!notification) return !child.lifetime.signal.aborted && !!child.turnId && child.turnId === turnId
    if (child.lifetime.signal.aborted) return !!child.turnId && child.turnId === turnId &&
      (notification === 'turn/completed' || notification === 'item/completed' || notification === 'item/agentMessage/delta')
    if (child.retired && !child.turnId) {
      // A late frame from the previous assignment must not reserve this one.
      if (notification !== 'turn/started' || !turnId || child.retired.has(turnId)) return false
    }
    if (turnId) child.turnId = turnId
    return true
  }

  finish(id: string) {
    if (!this.live(id)) return
    this.children.get(id)!.lifetime.abort()
    for (const [key, child] of this.children) if (child.parent === id) this.finish(key)
  }
}
