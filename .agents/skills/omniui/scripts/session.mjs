import { authorizationTurns } from "./selection.mjs"

// One instance per authorized host session. Never send this object or its callbacks to a model.
export function liveContext(snapshot, lookup, { fields = ["label"] } = {}) {
  const keys = fields.filter(key => typeof key === "string" && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) &&
    !/^(id|version|constructor|prototype)$|password|secret|token|cookie|authorization|credential|api_?key/i.test(key))
  let current,
    versions = new Map()
  const validate = (frame) => {
    if (
      !frame.window ||
      !frame.revision ||
      !frame.page ||
      !Number.isSafeInteger(frame.epoch) ||
      !Number.isSafeInteger(frame.seq) ||
      !Array.isArray(frame.selected) ||
      new Set(frame.selected).size !== frame.selected.length
    )
      throw Error("bad snapshot")
    const { window, revision, page, seq, epoch, selected } = frame
    if (!selected.every((id) => typeof id === "string" && id.length > 0)) throw Error("invalid selection")
    return { window, revision, page, seq, epoch, selected: [...selected] }
  }
  function read(delta) {
    try {
      const truth = validate(snapshot())
      const items = targets(truth)
      const next = new Map(items.map((item) => [item.id, item.version]))
      const increment =
        current &&
        delta &&
        delta.window === current.window &&
        delta.epoch === current.epoch &&
        delta.base === current.seq &&
        delta.seq === current.seq + 1 &&
        delta.revision === current.revision &&
        Object.keys(delta).every((k) => ["base", "seq", "revision", "window", "epoch", "selected"].includes(k)) &&
        JSON.stringify({ ...current, seq: delta.seq, selected: delta.selected }) === JSON.stringify(truth)
      const result = increment
        ? {
            delta: structuredClone(delta),
            targets: items.filter((item) => versions.get(item.id) !== item.version),
            removed: [...versions.keys()].filter((id) => !next.has(id)),
          }
        : { snapshot: structuredClone(truth), targets: items }
      current = truth
      versions = next
      return result
    } catch (error) {
      // Never diff against an unacknowledged frame. Recover with a complete selected snapshot.
      current = undefined
      versions.clear()
      throw error
    }
  }
  function targets(frame) {
    return frame.selected.map((id) => {
      const item = lookup(id)
      if (
        item?.id !== id ||
        !(Number.isSafeInteger(item.version) || (typeof item.version === "string" && item.version.trim()))
      )
        throw Error("target missing")
      const target = { id, version: item.version }
      for (const key of keys) {
        if (!Object.hasOwn(item, key) || item[key] == null) continue
        const v = item[key]
        if (!(typeof v === "string" || typeof v === "boolean" || Number.isFinite(v))) throw Error("invalid target")
        target[key] = v
      }
      return target
    })
  }
  return { read }
}

// Bind these callbacks at speech start. A microphone name is not an utterance ID.
export function voice(startTurn, { finalTimeoutMs = 30000, requireStop = false } = {}) {
  if (typeof requireStop !== "boolean") throw new TypeError("invalid stop policy")
  if (!Number.isSafeInteger(finalTimeoutMs) || finalTimeoutMs < 1 || finalTimeoutMs > 2147483647)
    throw new RangeError("invalid final timeout")
  let active
  const cancel = () => active?.cancel()
  return {
    cancel,
    start(source) {
      cancel()
      const turn = startTurn(source)
      let draining = false, submitted = false, timer, deadline
      const handle = Object.freeze({
        interim(text) {
          if (active === handle && !draining) return text
        },
        // End audio capture but accept the recognizer's final once.
        stop() {
          if (active !== handle || draining) return
          draining = true
          deadline = Date.now() + finalTimeoutMs
          timer = setTimeout(() => handle.cancel(), finalTimeoutMs)
          timer.unref?.()
        },
        cancel() {
          if (active !== handle) return
          active = undefined
          clearTimeout(timer)
          turn.cancel()
        },
        final(text) {
          if (active !== handle || submitted || (requireStop && !draining)) return
          if (deadline !== undefined && Date.now() >= deadline) {
            handle.cancel()
            return
          }
          clearTimeout(timer)
          submitted = draining = true
          return (async () => {
            let outcome
            try {
              outcome = await turn.submit(text)
              // Do not return an obsolete preview to the next window. Keep
              // an already-dispatched request observable for reconciliation.
              if (active !== handle && outcome?.status !== "stale") {
                if (typeof outcome?.requestId === "string" && outcome.requestId)
                  return { status: "detached", requestId: outcome.requestId }
                return
              }
              return outcome
            } finally {
              // A returned preview is still pending. Cancellation or a new
              // utterance must revoke its approval even after submit resolved.
              if (active === handle && outcome?.status !== "needs_confirmation") active = undefined
            }
          })()
        },
      })
      active = handle
      return handle
    },
  }
}

export function operations(host) {
  const turns = authorizationTurns()
  const capture = () => JSON.stringify(host.snapshot())
  function begin() {
    const turn = turns.begin()
    const token = { id: crypto.randomUUID(), anchor: capture() }
    const valid = () => {
      try { return turn.current() && token.anchor === capture() && turn.current() }
      catch { return false }
    }
    return {
      cancel: turn.cancel,
      async propose(input) {
        if (!valid() || token.used) return { status: "stale" }
        token.used = true
        const proposal = structuredClone(input)
        const authorized = () => turn.authorize(signal => host.authorize(proposal, signal))
        if (!await authorized()) return { status: turn.current() ? "denied" : "stale" }
        if (!valid()) return { status: "stale" }
        const plan = host.resolve(proposal)
        if (!valid()) return { status: "stale" }
        if (!plan) return { status: "clarify" }
        const sealed = JSON.stringify(plan)
        async function commit() {
          if (!valid() || token.committing) return { status: "stale" }
          token.committing = true
          if (!await authorized()) return { status: turn.current() ? "denied" : "stale" }
          if (!valid() || JSON.stringify(host.resolve(proposal)) !== sealed || !valid()) return { status: "stale" }
          const requestId = token.id
          try {
            const result = await host.commit(requestId, JSON.parse(sealed), token.anchor)
            if (!validAfterWrite()) return { status: "detached", requestId }
            return {
              status: result?.requestId === requestId && result.committed === true ? "changed" : "unverified",
              requestId,
            }
          } catch {
            return { status: validAfterWrite() ? "unverified" : "detached", requestId }
          }
        }
        function validAfterWrite() {
          try { return turn.attached() && host.inScope(JSON.parse(token.anchor)) === true && turn.attached() }
          catch { return false }
        }
        if (plan.confirm === false) return commit()
        return {
          status: "needs_confirmation",
          preview: JSON.parse(sealed),
          approve: commit,
          cancel: turn.cancel,
        }
      },
    }
  }
  return { begin, cancel: turns.cancel }
}
