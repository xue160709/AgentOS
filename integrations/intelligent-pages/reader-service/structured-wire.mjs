// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
/**
 * Graph-preserving structured wire codec shared between Node worker and Vite renderer.
 * Preserves Map, Set, undefined, Date, special numbers (NaN/Infinity/-0),
 * and object/array/Map/Set reference identity across JSON IPC/NDJSON boundaries.
 */

const WIRE_MAGIC = 1

function isPlainOrContainer(value) {
  return value !== null && typeof value === 'object'
}

export function encodeStructured(value) {
  const seen = new Map()
  const refs = []

  function encodeVal(v) {
    if (v === undefined) return { $s: 'u' }
    if (v === null) return null
    const t = typeof v
    if (t === 'boolean' || t === 'string') return v
    if (t === 'number') {
      if (Number.isNaN(v)) return { $s: 'NaN' }
      if (v === Infinity) return { $s: 'Inf' }
      if (v === -Infinity) return { $s: '-Inf' }
      if (Object.is(v, -0)) return { $s: '-0' }
      return v
    }
    if (t === 'bigint') return { $s: 'bi', v: v.toString() }
    if (t !== 'object') return { $s: 'u' }

    const existing = seen.get(v)
    if (existing !== undefined) return { $r: existing }

    const id = refs.length
    seen.set(v, id)
    refs.push(null)

    if (v instanceof Date) {
      refs[id] = { t: 'd', v: v.getTime() }
    } else if (v instanceof Map) {
      const entries = []
      for (const [mk, mv] of v.entries()) {
        entries.push([encodeVal(mk), encodeVal(mv)])
      }
      refs[id] = { t: 'm', v: entries }
    } else if (v instanceof Set) {
      const items = []
      for (const sv of v.values()) {
        items.push(encodeVal(sv))
      }
      refs[id] = { t: 's', v: items }
    } else if (Array.isArray(v)) {
      const arr = new Array(v.length)
      for (let i = 0; i < v.length; i++) {
        arr[i] = i in v ? encodeVal(v[i]) : { $s: 'u' }
      }
      refs[id] = { t: 'a', v: arr }
    } else {
      const obj = Object.create(null)
      for (const key of Object.keys(v)) {
        const propVal = v[key]
        if (typeof propVal === 'function' || typeof propVal === 'symbol') continue
        obj[key] = encodeVal(propVal)
      }
      refs[id] = { t: 'o', v: obj }
    }

    return { $r: id }
  }

  const root = encodeVal(value)
  return { $wire: WIRE_MAGIC, root, refs }
}

export function decodeStructured(payload) {
  if (!isPlainOrContainer(payload) || payload.$wire !== WIRE_MAGIC || !Array.isArray(payload.refs)) {
    return payload
  }

  const { refs, root } = payload
  const instances = new Array(refs.length)

  // Pass 1: allocate containers to preserve shared & cyclic references
  for (let i = 0; i < refs.length; i++) {
    const rec = refs[i]
    if (!rec || typeof rec !== 'object') {
      instances[i] = undefined
      continue
    }
    switch (rec.t) {
      case 'a':
        instances[i] = new Array(rec.v.length)
        break
      case 'o':
        instances[i] = Object.create(null)
        break
      case 'm':
        instances[i] = new Map()
        break
      case 's':
        instances[i] = new Set()
        break
      case 'd':
        instances[i] = new Date(rec.v)
        break
      default:
        instances[i] = undefined
    }
  }

  function resolveVal(v) {
    if (v === null || typeof v !== 'object') return v
    if (Object.hasOwn(v, '$r')) return instances[v.$r]
    if (Object.hasOwn(v, '$s')) {
      switch (v.$s) {
        case 'u': return undefined
        case 'NaN': return Number.NaN
        case 'Inf': return Infinity
        case '-Inf': return -Infinity
        case '-0': return -0
        case 'bi': return BigInt(v.v)
        default: return undefined
      }
    }
    return v
  }

  // Pass 2: populate container contents
  for (let i = 0; i < refs.length; i++) {
    const rec = refs[i]
    const inst = instances[i]
    if (!rec || typeof rec !== 'object') continue
    if (rec.t === 'a') {
      for (let j = 0; j < rec.v.length; j++) {
        inst[j] = resolveVal(rec.v[j])
      }
    } else if (rec.t === 'o') {
      for (const [k, rawVal] of Object.entries(rec.v)) {
        inst[k] = resolveVal(rawVal)
      }
    } else if (rec.t === 'm') {
      for (const [rk, rv] of rec.v) {
        inst.set(resolveVal(rk), resolveVal(rv))
      }
    } else if (rec.t === 's') {
      for (const rv of rec.v) {
        inst.add(resolveVal(rv))
      }
    }
  }

  return resolveVal(root)
}
