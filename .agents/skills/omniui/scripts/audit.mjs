// Private, deterministic accounting. A registry is a host review, never an execution grant.
import { randomUUID } from "node:crypto"
import { dirname, resolve, relative, basename } from "node:path"
import { existsSync, realpathSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { checkOutput } from "./scan.mjs"
import { routePath } from "./collect.mjs"
import { digest, fixedCandidate, observeInventory, readJSON } from "./audit-source.mjs"

const text = (x) => typeof x === "string" && !!x.trim()
const modes = ["direct", "context", "confirm", "navigate", "discover", "none"]
const privateLayers = ["private", "forbidden", "L3"]
const matchFields = [
  "keys",
  "path",
  "kind",
  "component",
  "tag",
  "wrapper",
  "id",
  "domId",
  "href",
  "handler",
  "callHash",
  "targetHash",
  "linkEffect",
  "category",
  "group",
  "page",
]
const asList = (x) => (Array.isArray(x) ? x : [x])
const canonical = (x) =>
  JSON.stringify(x, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  )
const hash = (x) => digest(canonical(x))
const countBy = (rows, field) => {
  const counts = {}
  for (const row of rows) counts[row[field]] = (counts[row[field]] ?? 0) + 1
  return counts
}
function stats(rows) {
  return {
    total: rows.length,
    voiceDirect: rows.filter((x) => x.voiceDirect).length,
    byOutcome: countBy(rows, "outcome"),
    byMode: countBy(rows, "mode"),
    byStatus: countBy(rows, "status"),
    byLayer: countBy(rows, "layer"),
  }
}
function registry(adapter, snapshot) {
  const features = new Map(),
    signatures = new Set()
  const limit = adapter.l0Limit ?? 6
  if (!Number.isSafeInteger(limit) || limit < 0) throw Error("invalid l0Limit")
  let primary = 0
  for (const f of adapter.registry ?? []) {
    if (!text(f.id) || !/^\w[\w-]*(?:\.[\w-]+)*$/.test(f.id) || features.has(f.id))
      throw Error("invalid or duplicate feature")
    if (!text(f.label) || !modes.includes(f.mode) || (f.reviewed === true && !text(f.basis)))
      throw Error("missing feature label, mode or review basis: " + f.id)
    if (f.page !== undefined && (!text(f.page) || routePath(f.page) !== f.page))
      throw Error("invalid feature page: " + f.id)
    if (f.destination === true && !f.page) throw Error("destination needs a page")
    if (["direct", "context", "confirm"].includes(f.mode) && !text(f.action))
      throw Error("missing host action: " + f.id)
    if (f.mode === "confirm" && !f.requires?.length) throw Error("missing confirmation prerequisites")
    for (const list of [f.requires, f.controlIds, f.handlers])
      if (list !== undefined && (!Array.isArray(list) || !list.every(text))) throw Error("invalid binding list")
    if (f.params !== undefined && (!f.params || Array.isArray(f.params) || typeof f.params !== "object"))
      throw Error("invalid parameters")
    const definitions = snapshot.definitions.get(f.action) ?? []
    if (f.sdk === true && !definitions.length) throw Error("missing defineAction evidence: " + f.id)
    if (f.action) {
      const signature = canonical([f.action, f.params ?? {}, f.page])
      if (signatures.has(signature)) throw Error("duplicate action, parameters and page: " + f.id)
      signatures.add(signature)
    }
    let layer = f.layer ?? (f.mode === "none" ? "L3" : f.destination ? "L1" : "L2")
    if (!["L0", "L1", "L2", ...privateLayers].includes(layer)) throw Error("invalid layer")
    if (f.sensitive === true || f.visibility === "forbidden") layer = "private"
    if (f.reviewed !== true || f.mode === "none") layer = "private"
    if (layer === "L0" && ++primary > limit) layer = "L1"
    features.set(f.id, { ...f, layer, definitions, keys: [], requires: f.requires ?? [] })
  }
  return features
}

function mapRules(rules, rows, features) {
  const mapping = new Map()
  for (const [i, rule] of rules.entries()) {
    const match = rule.match
    if (
      !match ||
      !Object.keys(match).length ||
      Object.keys(match).some(
        (k) => !matchFields.includes(k) || !asList(match[k]).length || !asList(match[k]).every(text),
      )
    )
      throw Error("invalid selector: " + i)
    if (rule.feature !== undefined ? !features.has(rule.feature) : !text(rule.reason) || !text(rule.remedy))
      throw Error("missing rule feature or reason/remedy: " + i)
    if (
      rule.feature &&
      !["keys", "id", "domId", "href", "handler", "callHash", "targetHash", "group", "page"].some((k) =>
        Object.hasOwn(match, k),
      )
    )
      throw Error("a page/component name alone does not prove a control action: " + i)
    const matched = rows.filter((row) =>
      Object.entries(match).every(([k, v]) => {
        const actual = k === "keys" ? [row.key, row.routeKey] : k === "path" ? (row.paths ?? [row.path]) : [row[k]]
        return asList(v).some((value) => actual.includes(value))
      }),
    )
    if (!matched.length) throw Error("orphan rule: " + i)
    if (
      match.keys &&
      (asList(match.keys).length !== matched.length ||
        asList(match.keys).some((key) => !matched.some((r) => r.key === key || r.routeKey === key)))
    )
      throw Error("missing or duplicate rule key: " + i)
    for (const row of matched) {
      if (mapping.has(row.key)) throw Error("overlapping rules: " + row.key)
      mapping.set(row.key, { ...rule, ruleIndex: i })
    }
  }
  return mapping
}

function associate(row, rule, features) {
  const blocked = row.forbidden || ["non-user", "sensitive"].includes(row.category)
  if (blocked) {
    row.forbidden = true
    if (rule?.feature) throw Error("forbidden source mapping: " + row.key)
  }
  if (row.missing || blocked) {
    row.status = row.missing ? "missing" : "forbidden"
    row.reason = row.missing ? "冻结来源已消失" : (row.reason ?? "原审核禁止公开")
    row.remedy = row.missing ? "核实变更，另建版本基线" : "保持隔离，不从目录执行"
    return
  }
  if (rule) {
    row.ruleIndex = rule.ruleIndex
    if (!rule.feature) {
      Object.assign(row, { status: "excluded", reason: rule.reason, remedy: rule.remedy })
      return
    }
  }
  const exact = rule && ["keys", "id", "domId", "group", "callHash", "targetHash"].some((k) => rule.match[k])
  const byIdentifier = (f) =>
    (row.id && f.controlIds?.includes(row.id)) || (row.domId && f.controlIds?.includes(row.domId))
  if (rule && !exact && (row.callHash || row.targetHash))
    throw Error("parameterized effects require a precise key: " + row.key)
  const destination = row.kind === "Capability" ? row.page : row.category === "link" ? row.href : undefined
  const candidates = rule
    ? [features.get(rule.feature)]
    : [...features.values()].filter(
        (f) =>
          (f.destination === true && f.page === destination) ||
          byIdentifier(f) ||
          (!row.callHash &&
            !row.targetHash &&
            ((row.handler && f.handlers?.includes(row.handler)) ||
              (row.capability && [f.id, f.action].includes(row.capability)))),
      )
  if (candidates.length !== 1) {
    row.status = candidates.length ? "ambiguous" : "pending"
    if (candidates.length) row.candidates = candidates.map((f) => f.id)
    if (row.callHash) row.reason = "带参数或复合处理器需要核对具体效果"
    row.reason = candidates.length ? "存在多个业务目标" : (row.reason ?? "没有核实的业务动作映射")
    row.remedy = candidates.length
      ? "按稳定键和参数消歧"
      : "核实实际处理器、权限和目标，绑定宿主命令或记录排除依据"
    return
  }
  const f = candidates[0]
  if (f.destination === true && ((row.page && f.page !== row.page) || (row.href && f.page !== row.href)))
    throw Error("destination mismatch: " + row.key)
  row.feature = f.id
  row.association = rule
    ? "rule"
    : row.page
      ? "route"
      : destination && f.destination
        ? "link"
        : row.handler && f.handlers?.includes(row.handler)
          ? "handler"
          : "identifier"
  f.keys.push(row.key)
}

// This exception needs a literal local address and a complete host review of
// every exact source. Never apply it to actions, general rules or a parent route.
function fixedDestination(f, byKey, rules, resolverHash) {
  const links = f.fixedLinks
  if (
    !Array.isArray(links) ||
    links.length < 2 ||
    links.length !== f.keys.length ||
    f.readOnly !== true ||
    f.mode !== "direct" ||
    privateLayers.includes(f.layer) ||
    !f.page ||
    f.destination ||
    f.requires.length ||
    f.input ||
    f.search
  )
    throw Error("invalid fixed link navigation: " + f.id)
  const sources = f.keys.map((k) => byKey.get(k))
  const literal = sources.find((r) => r[fixedCandidate]?.destinationHash)?.[fixedCandidate]
  if (!literal || literal.page !== f.page)
    throw Error("fixed links require a matching local literal: " + f.id)
  const proofs = new Map(links.map((p) => [p?.key, p]))
  for (const row of sources) {
    const proof = proofs.get(row.key)
    const target = row[fixedCandidate]
    if (
      !asList(rules?.[row.ruleIndex]?.match.keys).includes(row.key) ||
      !target ||
      row.callHash ||
      row.handler ||
      row.repeated ||
      !proof ||
      proof.sourceHash !== row.sourceHash ||
      proof.targetHash !== row.targetHash ||
      !row.targetHash ||
      proof.destinationHash !== literal.destinationHash ||
      target.valueHash !== literal.valueHash ||
      (target.destinationHash && target.destinationHash !== literal.destinationHash)
    )
      throw Error("invalid or stale fixed link proof: " + row.key)
    if (target.base) {
      const expected = target.base.literal ? literal.page : literal.page.split("/").at(-1)
      if (
        target.keyHash !== literal.keyHash ||
        target.base.hash !== digest(expected) ||
        proof.baseHash !== digest(literal.page) ||
        !resolverHash ||
        proof.resolverHash !== resolverHash
      )
        throw Error("invalid or stale fixed link base proof: " + row.key)
    }
  }
  return literal.destinationHash
}

function verify(adapter, features, all, resolverHash) {
  const proofs = new Map(),
    receipts = new Set(),
    byKey = new Map(all.map((r) => [r.key, r]))
  for (const e of adapter.evidence ?? []) {
    if (!features.has(e.feature) || proofs.has(e.feature) || receipts.has(e.receipt))
      throw Error("orphan or duplicate evidence")
    if (!text(e.receipt) || !text(e.assertion) || !text(e.via) || typeof e.passed !== "boolean")
      throw Error("invalid evidence")
    receipts.add(e.receipt)
    proofs.set(e.feature, e)
  }
  for (const f of features.values()) {
    if (!f.keys.length && f.standalone !== true) throw Error("orphan feature: " + f.id)
    const destinationHash =
      f.fixedLinks === undefined ? undefined : fixedDestination(f, byKey, adapter.rules, resolverHash)
    const effects = new Map()
    const origins = f.keys.sort().map((key) => {
      const row = byKey.get(key)
      if (f.mode === "direct" && (row.callHash || row.targetHash)) {
        const name = row.handler ?? "target",
          effect = [row.callHash, destinationHash ?? row.targetHash].join(":")
        if (effects.has(name) && effects.get(name) !== effect)
          throw Error("distinct parameterized effects cannot share a direct receipt: " + f.id)
        effects.set(name, effect)
      }
      return [key, row.paths ?? row.path, row.sourceHash, row.group, row.association]
    })
    if (destinationHash) origins.push(["fixedLinks", resolverHash])
    f.binding = hash([adapter.revision ?? null, f, origins])
    const e = proofs.get(f.id)
    if ((e?.binding !== undefined && e.binding !== f.binding) || (e && !e.binding))
      throw Error("stale evidence: " + f.id)
    if (destinationHash && e?.passed && e.via === "voice-final" && e.destinationHash !== destinationHash)
      throw Error("fixed link receipt must verify the full destination: " + f.id)
    if (e) f.evidence = e
    f.status =
      f.reviewed !== true
        ? "pending"
        : f.mode === "none"
          ? "excluded"
          : !e
            ? "untested"
            : !e.passed
              ? "failed"
              : e.via === "voice-final"
                ? "verified"
                : "untested"
    // Preserve the submitted binding and receipt, but never count a session-only
    // operation as globally addressable in either the row or feature summaries.
    if (f.layer === "L3" && f.mode === "direct") {
      f.declaredMode = f.mode
      f.mode = "context"
    }
    f.voiceDirect = f.status === "verified" && f.mode === "direct" && !privateLayers.includes(f.layer)
    f.outcome = f.voiceDirect
      ? "direct"
      : f.layer === "private" || f.layer === "forbidden"
        ? "private"
        : f.mode === "none"
          ? "none"
          : ["discover", "navigate"].includes(f.mode)
            ? f.mode
            : f.status === "verified"
              ? f.mode
              : f.status
    f.public = f.reviewed === true && !privateLayers.includes(f.layer) && f.mode !== "none"
    f.reason = f.voiceDirect
      ? null
      : (f.reason ??
        {
          private: "未审核或仅限私有会话",
          context: "依赖当前页面或目标",
          confirm: "需要可信确认",
          navigate: "仅能导航",
          discover: "仅提供功能发现",
          failed: "实测未通过",
          untested: "缺少匹配当前绑定的语音终稿实测",
          none: "宿主未提供能力",
        }[f.outcome] ??
        "待核实")
    f.remedy = f.voiceDirect
      ? null
      : (f.remedy ??
        (f.outcome === "private"
          ? "保留访问边界"
          : f.outcome === "confirm"
            ? "按最新目标进行可信确认"
            : f.outcome === "context"
              ? "提供所需实时上下文"
              : "核实业务入口并回放终稿，检查界面及业务回执"))
  }
}

function complete(row, f) {
  if (!f) {
    row.mode = "none"
    row.layer = "private"
    row.voiceDirect = false
    row.outcome = row.status === "excluded" ? "none" : row.status
  } else {
    for (const field of [
      "label",
      "action",
      "params",
      "mode",
      "declaredMode",
      "layer",
      "requires",
      "binding",
      "status",
      "outcome",
      "voiceDirect",
      "reason",
      "remedy",
      "evidence",
    ])
      row[field] = f[field]
    row.reviewBasis = f.basis
  }
  row.recommendedLayer = ["forbidden", "missing", "excluded"].includes(row.status)
    ? "private"
    : row.kind === "Capability"
      ? "L1"
      : row.category === "input" || row.repeated
        ? "L3"
        : "L2"
}

// A private source must not re-enter the projection via a renamed, standalone
// feature, a manually approved legacy proof or a detail inside another feature.
function guardPrivate(rows, features, base) {
  const ids = new Set(),
    handlers = new Set(),
    pages = new Set()
  for (const row of rows) {
    if (!row.forbidden && !["sensitive", "non-user"].includes(row.category)) continue
    for (const id of [row.key, row.id, row.domId, row.capability]) if (id) ids.add(id)
    if (row.handler) handlers.add(row.handler)
    if (row.page || row.href) pages.add(row.page ?? row.href)
  }
  function check(row) {
    if (row.visibility === "forbidden") return
    if (
      [
        row.id,
        row.action,
        row.ref,
        row.proof?.sourceId,
        row.proof?.dom,
        row.proof?.sdk,
        ...(row.controlIds ?? []),
      ].some((id) => ids.has(id)) ||
      row.handlers?.some((h) => handlers.has(h)) ||
      pages.has(row.page)
    )
      throw Error("forbidden source binding")
    for (const detail of row.detailRows ?? []) check(detail)
  }
  for (const f of features.values()) if (!privateLayers.includes(f.layer)) check(f)
  for (const row of base?.public ?? []) if (row.proof?.reviewed === true) check(row)
}

// An audited executor keeps its restrictions across feature renames. Only an
// explicit Action proof links two IDs. Labels, templates and pages are not aliases.
function guardActions(features, base) {
  const required = new Set(),
    forbidden = new Set(),
    aliases = new Map()
  function visit(row, reviewed = false, hidden = false) {
    reviewed ||= row.proof?.reviewed === true
    hidden ||= row.visibility === "forbidden"
    if (row.kind === "Action" && (reviewed || hidden) && text(row.id)) {
      if (hidden) forbidden.add(row.id)
      else if (row.confirm === "required") required.add(row.id)
      const sdk = row.proof?.sdk
      if (text(sdk) && sdk !== row.id) {
        for (const [from, to] of [
          [row.id, sdk],
          [sdk, row.id],
        ]) {
          if (!aliases.has(from)) aliases.set(from, new Set())
          aliases.get(from).add(to)
        }
      }
    }
    for (const detail of row.detailRows ?? []) visit(detail, reviewed, hidden)
  }
  for (const row of base?.public ?? []) visit(row)
  for (const f of features.values())
    for (const detail of f.detailRows ?? []) visit(detail, f.reviewed === true, f.visibility === "forbidden")
  // Set iteration includes newly added aliases, even when proofs are out of order.
  for (const policy of [forbidden, required])
    for (const id of policy) for (const alias of aliases.get(id) ?? []) policy.add(alias)
  for (const f of features.values()) {
    if (!["direct", "context", "confirm"].includes(f.mode)) continue
    if (forbidden.has(f.action)) throw Error("forbidden action binding: " + f.id)
    if ((f.confirm === "required" || required.has(f.action)) && (f.mode !== "confirm" || f.confirm === "none"))
      throw Error("confirmation required for action: " + f.id)
  }
}

export function analyze(inventory, adapterPath) {
  const adapter = readJSON(adapterPath)
  if (adapter.version !== 1) throw Error("expected adapter version 1")
  const baseConfig = adapter.baseConfig ? resolve(dirname(adapterPath), adapter.baseConfig) : undefined
  const base = baseConfig ? readJSON(baseConfig) : undefined
  if (base) {
    adapter.registry ??= []
    for (const row of base.public) {
      const existing = adapter.registry.find((f) => f.id === row.id)
      if (row.visibility === "forbidden" && existing) throw Error("previously forbidden id")
      if (row.kind !== "Capability" || row.visibility === "forbidden" || row.proof?.reviewed !== true) continue
      if (existing) {
        if (existing.page && row.page && existing.page !== row.page) throw Error("base page mismatch")
        existing.page ??= row.page
      } else
        adapter.registry.push({
          id: row.id,
          label: row.label ?? row.id,
          page: row.page,
          mode: "discover",
          layer: "L1",
          basis: "baseConfig",
          reviewed: true,
          standalone: true,
        })
    }
    adapter.revision = [adapter.revision ?? null, hash(base.public)]
  }
  const snapshot = observeInventory(inventory, adapterPath, adapter)
  const { rows, additional, drift, inventorySha256 } = snapshot
  const all = [...rows, ...additional]
  if (new Set(all.map((r) => r.key)).size !== all.length) throw Error("duplicate observation")
  const features = registry(adapter, snapshot)
  guardActions(features, base)
  guardPrivate(all, features, base)
  const mapping = mapRules(adapter.rules ?? [], all, features)
  for (const row of all) associate(row, mapping.get(row.key), features)
  verify(adapter, features, all, snapshot.resolverHash)
  for (const row of all) complete(row, features.get(row.feature))
  const rawFeatures = [...features.values()].filter((f) => f.keys.some((k) => !k.startsWith("wrapper-")))
  const controls = rows.filter((r) => r.kind === "Control").length
  const summary = {
    ...stats(rows),
    controls,
    routes: rows.length - controls,
    features: stats(rawFeatures),
    additional: stats(additional),
    allFeatures: stats([...features.values()]),
    added: drift.added.length,
    removed: drift.removed.length,
  }
  const report = {
    format: "omniui-audit-v1",
    inventorySha256,
    denominator: hash(rows.map((r) => r.key)),
    summary,
    drift,
    rows,
    additional,
    features: [...features.values()],
  }
  return { report, adapter, snapshot, baseConfig }
}

export function checkCoverage({ report, adapter }) {
  if (report.drift.added.length || report.drift.removed.length)
    throw Error("source drift against frozen inventory")
  if (
    adapter.requireReviewed &&
    [...report.rows, ...report.additional].some((r) => ["pending", "ambiguous"].includes(r.status))
  )
    throw Error("unresolved review")
}

export function audit(inventory, adapterPath, output, check = false) {
  const state = analyze(inventory, adapterPath)
  const { report } = state
  const file = resolve(output)
  if (!/\.json$/i.test(file)) throw Error("private audit requires a .json file")
  let ancestor = dirname(file)
  while (!existsSync(ancestor)) ancestor = dirname(ancestor)
  const folder = resolve(realpathSync(ancestor), relative(ancestor, dirname(file)))
  for (let dir = folder; ; dir = dirname(dir)) {
    if (
      ["public", "dist", "interface", "www", "wwwroot"].includes(basename(dir).toLowerCase()) ||
      checkOutput(resolve(dir, "llms.txt"))
    )
      throw Error("private audit cannot be placed in a public directory")
    if (dir === dirname(dir)) break
  }
  const existing = checkOutput(file)
  const body = JSON.stringify(report, null, 2) + "\n"
  if (existing) {
    const old = readJSON(file)
    if (
      old.format !== report.format ||
      old.denominator !== report.denominator ||
      old.inventorySha256 !== report.inventorySha256
    )
      throw Error("unowned report or frozen denominator drift")
  }
  const changed = !existing || readFileSync(file, "utf8") !== body
  if (check) {
    checkCoverage(state)
    if (changed) throw Error("audit report drift")
  } else if (changed) {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + "." + randomUUID()
    try {
      writeFileSync(tmp, body, { mode: 0o600, flag: "wx" })
      checkOutput(file)
      renameSync(tmp, file)
    } finally {
      if (checkOutput(tmp)) unlinkSync(tmp)
    }
  }
  return {
    changed,
    inventorySha256: report.inventorySha256,
    denominator: report.denominator,
    summary: report.summary,
  }
}
