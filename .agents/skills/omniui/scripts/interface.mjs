// Browser and Node. This language is data, never a JSX/Markdown execution pipeline.
import { fitContext, measureContext, parseSelector, resolveSelector } from "./selection.mjs"
export { measureContext, fitContext, parseSelector, resolveSelector, selectionMatches, selectionSession } from "./selection.mjs"

import { createNavigationCorrector } from "./vocabulary.mjs"

const fields = {
  Interface: "version revision catalog parts vocabulary",
  Capability: "id label page input search returns detail visibility purpose",
  Control: "id label component role page effect visibility",
  Template: "id label page key selection fields",
  Collection: "id label page resolve fields",
  Action: "id label ref input effect confirm visibility",
  Lookup: "id label input returns",
  Live: "revision window epoch seq page count selected",
  Item: "id ref label version",
  Delta: "revision window epoch base seq selected",
}
const pathPattern = /^\/(?:[a-zA-Z0-9_-]+\/)*(?:[a-zA-Z0-9_-]+(?:\.md)?)?$/
export function safePath(path) {
  if (typeof path !== "string" || !pathPattern.test(path)) throw Error("invalid local path")
  return path
}

export function parse(text, live = false) {
  return parseDocument(text, live, 256000)
}

function parseDocument(text, live, limit) {
  if (typeof text !== "string" || text.length > limit || /[{}`\0]|^\s*(?:import|export)\b/m.test(text))
    throw Error("unsafe document")
  const rows = [],
    ids = new Set()
  let section
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (/^##(?:\s|$)/.test(line)) section = line
    if (
      !line ||
      /^<!-- owner \/[\w./-]+ -->$/.test(line) ||
      line === "<!-- generated interface v1 -->" ||
      !/[<>]/.test(line)
    )
      continue
    const match = /^<([A-Za-z]+)((?: +[a-zA-Z]+="[^"<>]*")*) *\/>$/.exec(line)
    if (!match) throw Error("invalid declaration")
    const [, kind, attrs] = match
    if (!Object.hasOwn(fields, kind)) continue
    if (live !== ["Live", "Item", "Delta"].includes(kind)) throw Error("wrong disclosure scope")
    const row = { kind }
    for (const [, key, value] of attrs.matchAll(/([a-zA-Z]+)="([^"]*)"/g)) {
      if (!fields[kind].split(" ").includes(key) || Object.hasOwn(row, key))
        throw Error("invalid attribute: " + key)
      row[key] = value
    }
    // An L2 purpose is one atomic statement. It cannot redefine routing,
    // search, visibility, permissions or the short name from the index.
    if (row.purpose !== undefined && (section !== "## " + row.id || !row.purpose.trim() || Object.keys(row).length !== 3 ||
        /[\u0000-\u001f\u007f\u2028\u2029]/u.test(row.purpose) || !measureContext(line).fits))
      throw Error("invalid capability purpose")
    if (row.page !== undefined) safePath(row.page)
    if (row.detail !== undefined && !/^\.\/[\w-]+\.md#[\w-]+(?:\.[\w-]+)*$/.test(row.detail))
      throw Error("bad detail")
    if (
      row.visibility !== undefined &&
      !["default", "conditional", "demand", "forbidden"].includes(row.visibility)
    )
      throw Error("bad visibility")
    if (!["Interface", "Live", "Delta"].includes(kind)) {
      if (!/^[\w-]+(?:\.[\w-]+)*$/.test(row.id ?? "") || ids.has(row.id)) throw Error("invalid or duplicate id")
      ids.add(row.id)
    }
    if (kind === "Collection") {
      const modes = row.resolve?.split(",")
      if (!row.page || !modes?.length || modes.some(k => !["ordinal", "selected", "query", "all"].includes(k)) ||
          new Set(modes).size !== modes.length) throw Error("invalid collection")
    }
    if (row.fields !== undefined && !fieldList(row.fields).length) throw Error("invalid field list")
    if (kind === "Control" && (!row.component || !row.role || !row.effect || !row.page))
      throw Error("missing control semantics")
    if (kind === "Action" && (!row.effect || !["required", "none"].includes(row.confirm)))
      throw Error("unverified consequence")
    rows.push(Object.freeze(row))
  }
  if (!live) {
    if (
      rows[0]?.kind !== "Interface" ||
      rows[0].version !== "1" ||
      !/^[\w-]+$/.test(rows[0].revision ?? "") ||
      rows.slice(1).some((x) => x.kind === "Interface")
    )
      throw Error("unsupported version")
    const header = rows[0]
    if (header.catalog !== undefined && (rows.length !== 1 || !/^[a-f0-9]{16}$/.test(header.revision) ||
        header.catalog !== "./catalog-" + header.revision + ".md"))
      throw Error("invalid catalog pointer")
    if (header.vocabulary !== undefined && (!header.catalog || header.vocabulary !== "./vocabulary.md"))
      throw Error("invalid vocabulary pointer")
    if (header.parts !== undefined && (!header.catalog || !/^[1-9]\d{0,2}$/.test(header.parts) ||
        Number(header.parts) < 2 || Number(header.parts) > 128)) throw Error("invalid catalog size")
    const templates = new Set(rows.filter(isCollection).map(r => r.id))
    for (const row of rows)
      if (row.kind === "Action" && !templates.has(row.ref))
        throw Error("missing template")
  }
  return Object.freeze(rows)
}

export function entry(text) {
  const links = [...text.matchAll(/^\s*(?:- )?\[(?:界面能力|Interface)\]\(([^)]+)\)\s*$/gim)].map((m) =>
    safePath(m[1]),
  )
  if (links.length > 1) throw Error("conflicting entries")
  return links[0]
}

const isCollection = row => row.kind === "Template" || row.kind === "Collection"

function projectTarget(target, keys) {
  const { id, version } = target
  if (![id, version].every(v => Number.isSafeInteger(v) || (typeof v === "string" && v.trim())))
    throw Error("invalid target identity")
  const out = { id, version }
  for (const key of keys) {
    if (!Object.hasOwn(target, key)) continue
    const value = target[key]
    if (typeof value === "string" || typeof value === "boolean" || Number.isFinite(value)) out[key] = value
  }
  return out
}

// A prompt is data only. Never evaluate it as JSX; escape delimiters also in dynamic labels.
function promptText({ controls, targets, ...view }) {
  const escape = value => String(value).replace(/[&<>"{}\x00-\x1f`]/g, c => "&#" + c.charCodeAt(0) + ";")
  const tag = (name, attrs) => "<" + name + Object.entries(attrs).filter(([,v]) => v !== undefined)
    .map(([k, v]) => " " + k + '="' + escape(v) + '"').join("") + " />"
  return [
    tag("View", view),
    ...controls.map(({kind, ...attrs}) => tag(kind, attrs)),
    ...targets.map(t => tag("Item", t)),
  ].join("\n")
}

export function catalog(rows) {
  if (rows[0]?.kind !== "Interface" || rows[0].catalog) throw Error("expected complete interface catalog")
  if (rows.some(row => row.purpose !== undefined)) throw Error("purpose requires a detail")
  const items = rows.filter(x => x.id && x.visibility !== "forbidden")
  const capabilities = items.filter(x => x.kind === "Capability")
  const defaults = capabilities.filter(x => !x.visibility || x.visibility === "default")
  const searchIndex = capabilities.map(row => ({
    row, terms: [row.id, row.label, row.search].filter(Boolean).map(s => s.toLowerCase()),
  }))
  function find(intent) {
    const query = intent.trim().toLowerCase()
    return query ? searchIndex.filter(x => x.terms.some(term => term.includes(query))).map(x => x.row) : []
  }
  const templates = new Map(items.filter(isCollection).map(r => [r.id, r]))
  const pages = new Map()
  for (const item of items) {
    const page = item.kind === "Action" ? templates.get(item.ref)?.page : item.page
    if (!page) continue
    if (!pages.has(page)) pages.set(page, [])
    pages.get(page).push(item)
  }
  // targets are a trusted selection, never an implicit authorization or the full table.
  function project(page, targets, options, text) {
    const { intent = "", promote = [], allowed = [], disclose = [], collection, budget, level = "actions" } = options
    if (level !== "summary" && level !== "actions") throw Error("invalid disclosure level")
    const rights = new Set(allowed), demanded = new Set([intent, ...promote])
    const rows = pages.get(page) ?? []
    const groups = rows.filter(isCollection)
    const group = collection ? groups.find(x => x.id === collection) : groups.length === 1 ? groups[0] : undefined
    if (collection && !group) throw Error("unknown collection")
    if (groups.length > 1 && !group && targets.length) throw Error("ambiguous collection")
    const declared = new Set(["label", ...fieldList(group?.fields)])
    const keys = disclose.filter(k => declared.has(k) && k !== "id" && k !== "version")
    const visible = rows.filter(x =>
      (!collection || !isCollection(x) || x.id === collection) &&
      (x.kind !== "Action" || (rights.has(x.id) && (!collection || x.ref === collection))) &&
      (x.visibility !== "conditional" || (targets.length && (x.kind !== "Action" || x.ref === group?.id))) &&
      (x.visibility !== "demand" || demanded.has(x.id)))
    const limit = options.maxTargets ?? 3
    if (!Number.isSafeInteger(limit) || limit < 0) throw Error("invalid target limit")
    const total = options.total
    if (total !== undefined && (!Number.isSafeInteger(total) || total < targets.length)) throw Error("invalid total")
    const count = targets.length
    // Never present a partial selection as a complete one. Expand via an explicit selector instead.
    const selected = level === "actions" && count <= limit ? targets.map(t => projectTarget(t, keys)) : []
    // Rank before applying limits. Keep each action with its collection, even for a
    // late match on a page with many unrelated controls. Preserve declaration order.
    const byId = new Map(visible.map(row => [row.id, row]))
    function include(chosen, row) {
      if (!row || chosen.has(row)) return
      const parent = row.kind === "Action" ? byId.get(row.ref) : undefined
      if (chosen.size + (parent && !chosen.has(parent) ? 2 : 1) > 12) return
      if (parent) chosen.add(parent)
      chosen.add(row)
    }
    const chosen = new Set()
    include(chosen, byId.get(intent))
    include(chosen, group)
    const primary = visible.filter(row => chosen.has(row))
    for (const id of demanded) include(chosen, byId.get(id))
    const necessary = visible.filter(row => chosen.has(row))
    for (const row of visible) include(chosen, row)
    const controls = visible.filter(row => chosen.has(row))
    function* projections() {
      for (const list of level === "summary" ? [group ? [group] : [], []] : [controls, necessary, primary, []]) {
        const base = {
          page, controls: list, selectedCount: count,
          ...(total === undefined ? {} : { total }),
          ...(collection ? { collection } : {}),
          ...(visible.length > list.length ? { omittedControlCount: visible.length - list.length } : {}),
        }
        if (selected.length) yield { ...base, targets: selected }
        yield { ...base, targets: [], ...(count ? { omittedTargetCount: count } : {}) }
      }
    }
    function* output() {
      for (const value of projections()) yield text ? promptText(value) : value
    }
    return fitContext(output(), budget)
  }
  return {
    revision: rows[0].revision,
    summary() {
      return defaults.map(({ id, label, page }) => ({ id, label, page }))
    },
    find,
    overview(intent = "", budget) {
      const hits = intent.trim() ? find(intent) : defaults
      const first = hits.slice(0, 8).map(({kind,id,label,page}) => ({kind,id,label,page}))
      function* projections() {
        for (let n = first.length; n >= 0; --n) {
          yield promptText({ revision: rows[0].revision, count:hits.length, omitted:hits.length - n,
            controls:first.slice(0,n), targets:[] })
        }
      }
      return fitContext(projections(), budget)
    },
    context(page, targets, options = {}) {
      return project(page, targets, options, false)
    },
    describe(page, targets, options = {}) {
      return project(page, targets, options, true)
    },
    resolve(id, view, input) {
      const collection = templates.get(id)
      const selector = parseSelector(input)
      if (!selector || collection?.kind !== "Collection" || !collection.resolve.split(",").includes(selector.kind))
        return { status: "invalid" }
      return resolveSelector(view, selector)
    },
  }
}

// Share ownership rules with the generator. A forbidden ID stays reserved even
// if a detail tries to reuse it under another kind or drops the visibility flag.
export function checkDetailOwner(owner, part, registry) {
  const parent = registry.get(owner)
  if (parent?.kind !== "Capability" || parent.visibility === "forbidden") throw Error("wrong detail owner")
  for (const row of part) {
    if (row.kind === "Interface") continue
    if (row.id === owner) {
      if (row.kind !== "Capability" || !row.purpose) throw Error("wrong detail owner")
      continue
    }
    const prior = registry.get(row.id)
    if (row.kind === "Control" && (!row.id.startsWith(owner + ".") ||
        (parent.page && row.page !== parent.page))) throw Error("wrong detail owner")
    const sharedTemplate = isCollection(row) && row.kind === prior?.kind &&
      (!row.page || !prior.page || row.page === prior.page)
    // L2 may explain an indexed control owned by this page in more detail.
    const localControl = row.kind === "Control" && prior?.kind === "Control" &&
      row.page === prior.page && row.component === prior.component &&
      (!prior.visibility || prior.visibility === "default" || row.visibility === prior.visibility)
    if (row.detail || row.visibility === "forbidden" || prior?.visibility === "forbidden" ||
        row.kind === "Capability" || (prior && !sharedTemplate && !localControl))
      throw Error("wrong detail owner")
  }
}

// read(path) is provided by the host. Only load a detail for an explicit, permitted intent.
// The physical parts are only fragments. Validate IDs, order and template
// references over the whole logical catalog, without relaxing parse() limits.
export function assembleCatalog(parts, revision) {
  if (!Array.isArray(parts) || !parts.length || parts.length > 128) throw Error("invalid catalog size")
  const chunks = parts.map((text, i) => {
    if (typeof text !== "string" || text.length > 256000) throw Error("unsafe document")
    if (parts.length === 1) return text
    const marker = "# Catalog " + (i + 1) + "/" + parts.length + " " + revision + "\n"
    const start = text.indexOf(marker)
    if (start < 0 || !/^<!-- generated interface v1 -->\n<!-- owner \/[\w./-]+ -->\n$/.test(text.slice(0,start)))
      throw Error("invalid catalog part")
    const body = text.slice(start + marker.length)
    const end = "# End " + (i+1) + "/" + parts.length + " " + revision + "\n"
    if (!body.endsWith(end) || !body.slice(0,-end.length).trim()) throw Error("incomplete catalog part")
    return body.slice(0,-end.length)
  })
  const rows = parseDocument(chunks.join("\n"), false, parts.length * 256000)
  if (rows[0].catalog || rows[0].revision !== revision) throw Error("stale catalog")
  return rows
}

// Vocabulary is a separate static document, never included in model projections.
export function parseVocabulary(text, rows) {
  if (typeof text !== "string" || text.length > 256000) throw Error("invalid vocabulary")
  const [mark,owner,heading,header,...lines] = text.trimEnd().split(/\r?\n/)
  if (mark !== "<!-- generated interface v1 -->" || !/^<!-- owner \/[\w./-]+ -->$/.test(owner) ||
      heading !== "# Vocabulary" || header !== '<Vocabulary revision="' + rows[0].revision + '" />')
    throw Error("stale vocabulary")
  const ids = new Set(rows.filter(r => r.kind === "Capability" && r.visibility !== "forbidden").map(r=>r.id))
  const rules = lines.map(line=>{
    const m = /^<Correction from="([^"]+)" to="([^"]+)" target="([^"]+)" \/>$/.exec(line)
    if (!m || !ids.has(m[3])) throw Error("invalid vocabulary target or declaration")
    return {from:m[1],to:m[2],target:m[3]}
  })
  return createNavigationCorrector(rules)
}

async function loadIndex(read, path, root, strict) {
  const { catalog: pointer, revision, parts } = root[0]
  const docs = []
  if (pointer) {
    const first = path.slice(0, path.lastIndexOf("/") + 1) + pointer.slice(2)
    for (let i = 1; i <= Number(parts ?? 1); i++)
      docs.push(await read(i === 1 ? first : first.slice(0,-3) + "-" + i + ".md"))
  }
  const rows = pointer ? assembleCatalog(docs, revision) : root
  let correctNavigation = createNavigationCorrector([])
  let cacheable = true
  if (root[0].vocabulary) {
    try {
      const body = await read(path.slice(0,path.lastIndexOf("/") + 1) + "vocabulary.md")
      correctNavigation = parseVocabulary(body,rows)
    } catch (error) {
      // A stale or missing optional lexicon must never break ordinary navigation.
      // Preflight reports the error, and a later request can retry the static read.
      if (strict) throw error
      cacheable = false
    }
  }
  const byId = new Map(rows.filter(x => x.id).map(x => [x.id, x])),
    cache = new Map()
  async function loadDetail(id, detail) {
    const [file, anchor] = detail.split("#")
    if (anchor !== id) throw Error("wrong detail owner")
    const body = await read(path.slice(0, path.lastIndexOf("/") + 1) + file.slice(2))
    const part = parse(body)
    const lines = body.split(/\r?\n/).map(line => line.trim())
    const headings = lines.filter(line => /^##(?:\s|$)/.test(line))
    if (part[0].catalog || part[0].revision !== rows[0].revision || headings.length !== 1 || headings[0] !== "## " + id ||
        parse(lines.slice(0, lines.indexOf(headings[0])).join("\n")).length !== 1)
      throw Error("stale detail")
    checkDetailOwner(id, part, byId)
    return part
  }
  const index = {
    ...catalog(rows),
    correctNavigation,
    rows,
    async detail(id, permitted) {
      const item = byId.get(id)
      if (!item?.detail || item.visibility === "forbidden" || (await permitted(id)) !== true) throw Error("denied")
      if (!cache.has(id)) {
        // Share only the static read and validation. Never share an authorization
        // decision, and let the next call retry after a transient failure.
        const pending = loadDetail(id, item.detail).catch(error => {
          cache.delete(id)
          throw error
        })
        cache.set(id, pending)
      }
      const part = await cache.get(id)
      if ((await permitted(id, part)) !== true) throw Error("denied")
      return part
    },
  }
  return {index,cacheable}
}

// One instance per trusted root. Never cache a permission decision or live state.
export function createDiscovery(read) {
  return discoveryReader(read, false)
}

function discoveryReader(read, strict) {
  let current, pending
  async function refresh() {
    let failed
    for (;;) {
      const path = entry(await read("/llms.txt"))
      if (!path) throw Error("missing entry")
      const text = await read(path)
      if (failed && failed.path === path && failed.text === text) throw failed.error
      if (current && current.path === path && current.text === text) return current.index
      const root = parse(text)
      try {
        const {index,cacheable} = await loadIndex(read, path, root, strict)
        current = cacheable ? { path, text, index } : undefined
        return index
      } catch (error) {
        // Read a new pointer once if a publisher retired the old catalog.
        // Never retry a command, a grant or a detail on a different revision.
        if (failed || !root[0].catalog) throw error
        failed = { path, text, error }
      }
    }
  }
  return () => pending ??= refresh().finally(() => { pending = undefined })
}

export function discover(read) {
  return createDiscovery(read)()
}

// Deployment preflight: call with the actual host reader and its path policy.
// Only static public documents are checked. Do not use the result to authorize actions.
export async function verifyDiscovery(read) {
  const index = await discoveryReader(read, true)()
  let details = 0
  for (const row of index.rows) {
    if (!row.detail) continue
    await index.detail(row.id, () => true)
    details++
  }
  return {revision:index.revision, declarations:index.rows.length - 1, details}
}

// Public field names can narrow a host policy, never grant access.
function fieldList(value) {
  if (typeof value !== "string") return []
  const keys = value.split(",").map((k) => k.trim())
  if (
    keys.some(
      (k) =>
        !/^([\p{L}_][\p{L}\p{N}_.-]*)$/u.test(k) ||
        /^(?:none|false|true|null|undefined|unknown|off|no|__proto__|constructor|prototype)$/i.test(k) ||
        /(?:password|secret|token|cookie|authorization|credential|api[_-]?key|密码|密钥|口令)/i.test(k),
    )
  )
    return []
  return keys
}
export function supports(filters, declared, policy) {
  if (!Array.isArray(policy?.filters)) return false
  const available = fieldList(declared).filter((k) => policy.filters.includes(k))
  if (!available.length || !filters || typeof filters !== "object" || Array.isArray(filters)) return false
  const entries = Object.entries(filters)
  return (
    (entries.length > 0 || policy.allowEmpty === true) &&
    entries.every(
      ([k, v]) =>
        available.includes(k) &&
        ((typeof v === "string" && v.trim().length > 0) || Number.isFinite(v) || typeof v === "boolean"),
    )
  )
}

export async function search(index, id, filters, host) {
  const cap = index.find(id).find((c) => c.id === id)
  if (!cap) return { status: "unknown" }
  const policy = host.policies?.[id]
  if (!fieldList(cap.search).length || typeof host.query !== "function" || !policy)
    return { status: "navigate", page: cap.page }
  try {
    const input = structuredClone(filters)
    if (!supports(input, cap.search, policy)) return { status: "unsupported" }
    const scope = host.scope()
    if (scope == null || (await host.canRead(id)) !== true || scope !== host.scope()) return { status: "denied" }
    const result = await host.query(id, input)
    if (
      (await host.canRead(id)) !== true ||
      scope !== host.scope() ||
      policy !== host.policies[id] ||
      !supports(input, cap.search, policy)
    )
      return { status: "denied" }
    if (!Array.isArray(result.items)) throw Error("invalid search result")
    const allowed = new Set([
      "id",
      ...(cap.returns ?? "")
        .split(",")
        .map((k) => k.trim())
        .filter((k) => fieldList(k).length && Array.isArray(policy.returns) && policy.returns.includes(k)),
    ])
    const items = result.items.map((item) =>
      Object.fromEntries(
        Object.entries(item).filter(
          ([k, v]) => allowed.has(k) && (typeof v === "string" || typeof v === "boolean" || Number.isFinite(v)),
        ),
      ),
    )
    if (items.some(({ id }) => !(Number.isSafeInteger(id) || (typeof id === "string" && id.trim()))))
      throw Error("missing id")
    const next = result.next ?? null
    if (next !== null && (!Number.isSafeInteger(next) || next < 0)) throw Error("invalid cursor")
    return {
      status: !items.length
        ? next === null
          ? "empty"
          : "more"
        : items.length > 1 || next !== null
          ? "choose"
          : "found",
      items,
      next,
    }
  } catch (e) {
    return { status: e?.code === "denied" ? "denied" : "unavailable" }
  }
}

// Keep full query results and cursors local. A clipped projection never becomes a unique hit.
export function describeSearch(result, { disclose = [], budget } = {}) {
  const items = result.items ?? []
  const fields = disclose.filter(key => typeof key === "string" && fieldList(key).length === 1 && key !== "id")
  const targets = items.slice(0, 3).map(row => Object.fromEntries(
    ["id", ...fields].filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]),
  ))
  function* projections() {
    for (let n = targets.length; n >= 0; --n) {
      yield promptText({ status:result.status, count:items.length, omitted:items.length - n,
        more: result.next != null, page:result.page, controls:[], targets: targets.slice(0,n) })
    }
  }
  return fitContext(projections(), budget)
}
