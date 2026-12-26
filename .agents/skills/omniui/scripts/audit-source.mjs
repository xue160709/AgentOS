// Local-only source analysis. Never persist markup, event bodies, form values or link queries.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { dirname, resolve, parse } from "node:path"
import { configuredRoots, scan } from "./scan.mjs"
import { routePath } from "./collect.mjs"

export const digest = (value) => createHash("sha256").update(value).digest("hex")
const normalize = (value) => value.replace(/\r\n/g, "\n")
export const readJSON = (file) => JSON.parse(readFileSync(file, "utf8"))
const short = (value) => digest(JSON.stringify(value)).slice(0, 16)
const meanings = [
  [/删除|移除|delete|remove/i, "删除或移除"],
  [/归档|archive/i, "归档"],
  [/保存|更新|save|update/i, "保存修改"],
  [/提交|发送|submit|send/i, "提交或发送"],
  [/分享|共享|share/i, "分享"],
  [/导出|下载|export|download/i, "导出或下载"],
  [/筛选|过滤|filter/i, "筛选"],
  [/查询|搜索|查找|search|find/i, "检索"],
  [/关闭|取消|close|cancel/i, "关闭或取消"],
  [/复制|copy/i, "复制"],
  [/新建|添加|创建|create|add/i, "新建或添加"],
  [/编辑|修改|edit/i, "编辑"],
  [/切换|toggle|switch/i, "切换状态"],
  [/打开|查看|open|view/i, "打开或查看"],
]

// Matching a path does not prove a download, another browsing context or an
// intercepted click has the same effect. Read attribute names, never handler text.
function linkModifier({ attrs, spread }) {
  if (spread) return "spread"
  for (const [name, value] of attrs) {
    const key = name.toLowerCase()
    if (key === "download" || key === "ping") return key
    if (key === "target" && value?.toLowerCase() !== "_self") return "target"
    if (/^(?:on[a-z:]|@click|v-on:click)/.test(key)) return "handler"
  }
}

// Admit only a module-leading const after static imports/directives. Unknown
// references anywhere in the file may bind or shadow the name, so fail closed.
function moduleBase(code, name, controls) {
  if (code.includes("\\u")) return
  const header =
    /\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|import\s+(?:[\w$,*{}\s]+?\bfrom\s*)?(?:"[^"\\\r\n]+"|'[^'\\\r\n]+')\s*;?|(["'])use (?:client|strict)\1\s*;?/y
  let start = 0
  while (header.exec(code)) start = header.lastIndex
  const declaration =
    /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:(["'])(\/[\w/-]*)\2|[A-Za-z_$][\w$]*\s*\(\s*(["'])([\w-]{1,80})\4\s*\))/.exec(
      code.slice(start),
    )
  if (!declaration || declaration[1] !== name) return
  const end = start + declaration[0].length
  // A newline can continue an expression (e.g. .replace(), + suffix, || fallback).
  if (
    !/^(?:[ \t]*;|[ \t]*(?:\/\/[^\r\n]*)?\r?\n\s*(?:export|const|let|var|function|class|interface|type|async|import)\b)/.test(
      code.slice(end),
    )
  )
    return
  for (const ref of code.matchAll(/[A-Za-z_$][\w$]*/g)) {
    if (ref[0] !== name || (ref.index >= start && ref.index < end)) continue
    const before = code.slice(Math.max(0, ref.index - 160), ref.index)
    const after = code.slice(ref.index + name.length)
    if (/[\w$:-]+\s*=\s*\{\s*$/.test(before) && /^\s*\}(?!\s*=)/.test(after)) continue
    if (!/^\s*,\s*\{/.test(after)) return
    if (/(?:=>|\breturn)[ \t]*[A-Za-z_$][\w$]*\s*\(\s*$/.test(before)) continue
    if (
      /\bhref\s*=\s*\{\s*[A-Za-z_$][\w$]*\s*\(\s*$/.test(before) &&
      controls.some((n) => n.tag === "a" && n.index < ref.index && ref.index < n.end)
    )
      continue
    return
  }
  const path = declaration[3]
  if (path && routePath(path) !== path) return
  return { literal: !!path, hash: digest(path ?? declaration[5]) }
}

// In-memory review aids only. Never send the query, helper, or argument to a
// report or evaluate an expression. A helper alone cannot establish a destination.
export const fixedCandidate = Symbol("fixed link")
function fixedLink(node, path, resolveBase) {
  const { attrs, expressions } = node
  if (node.tag !== "a" || node.ambiguous || node.protectedSource || linkModifier(node)) return
  for (const name of attrs.keys())
    if (
      !/^(?:href|id|name|class|className|target|rel|title|role|tab[Ii]ndex|aria-[\w-]+|data-(?:mm-label|mm-sensitive|testid|capability))$/.test(
        name,
      )
    )
      return
  const literal = attrs.get("href")
  if (literal) {
    const m = /^(\/[^?]+)\?([A-Za-z][\w-]{0,63})=([\w-]{1,80})$/.exec(literal)
    if (
      !m ||
      routePath(m[1]) !== m[1] ||
      /password|credential|token|secret|api[-_]?key|auth|session/i.test(m[2])
    )
      return
    return { page: m[1], destinationHash: digest(literal), keyHash: digest(m[2]), valueHash: digest(m[3]) }
  }
  if (!/\.(?:[jt]sx?|mjs)$/i.test(path)) return
  const helper = /^[A-Za-z_$][\w$]*\s*\(\s*(["'])([\w-]{1,80})\1\s*\)$/.exec(expressions.get("href"))
  if (helper) return { valueHash: digest(helper[2]) }
  const alias =
    /^[A-Za-z_$][\w$]*\s*\(\s*([A-Za-z_$][\w$]*)\s*,\s*\{\s*([A-Za-z]\w{0,63})\s*:\s*(["'])([\w-]{1,80})\3\s*\}\s*\)$/.exec(
      expressions.get("href"),
    )
  if (!alias) return
  const base = resolveBase(alias[1])
  if (base) return { base, keyHash: digest(alias[2]), valueHash: digest(alias[4]) }
}

function hints(code, node, ordinal) {
  const { tag, index, end, attrs, expressions } = node
  const raw = code.slice(index, end)
  const type = attrs.get("type")?.toLowerCase()
  const dataId = attrs.get("data-capability")
  const event = [...expressions].find(([key]) => /^on(Click|Change|Submit|Press|Select|Input)$/i.test(key))
  const handler = event?.[1].match(
    /^(?:(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>\s*\{?\s*(?:return\s+)?(?:await\s+)?)?([\w$]+(?:\.[\w$]+)*)(?:\s*\(|$)/,
  )?.[1]
  const link = attrs.get("href") ?? attrs.get("to")
  const parameterized =
    link?.includes("?") || link?.slice(1).includes("#") || expressions.has("href") || expressions.has("to")
  const href = parameterized || event ? undefined : routePath(link)
  const linkEffect = tag === "a" && !parameterized && routePath(link) ? linkModifier(node) : undefined
  // Keep a digest of the effect for disambiguation, never the literal argument.
  const callHash = event && event[1] !== handler ? short(normalize(event[1])) : undefined
  const targetHash = parameterized
    ? short(normalize(link ?? expressions.get("href") ?? expressions.get("to")))
    : linkEffect
      ? short(normalize(raw))
      : undefined
  const label = [
    attrs.get("aria-label"),
    attrs.get("data-mm-label"),
    attrs.get("title"),
    node.id,
    handler,
    ["a", "button"].includes(tag) ? code.slice(end, end + 100).match(/^\s*([^<>{}]{1,64})<\//)?.[1] : "",
  ].join(" ")
  const action = meanings.find(([pattern]) => pattern.test(label))?.[1]
  const repeated = /\.map\s*\([^;]{0,320}=>[^;]{0,320}$/.test(code.slice(Math.max(0, index - 320), index))
  let category = "control",
    semantic = action,
    reason
  if (
    node.protectedSource ||
    ["password", "file"].includes(type) ||
    /password|credential|token|secret|api[-_]?key|密码|密钥|验证码|口令/i.test(
      label + " " + (attrs.get("autocomplete") ?? ""),
    )
  ) {
    category = "sensitive"
    semantic = "受保护输入或操作"
    reason = "含敏感字段，禁止公开和自动执行"
  } else if (type === "hidden" || (attrs.has("hidden") && !expressions.has("hidden"))) {
    category = "non-user"
    semantic = "隐藏元素"
    reason = "静态隐藏，非用户操作"
  } else if (linkEffect) {
    category = "modified-link"
    semantic = linkEffect === "download" ? "下载资源" : linkEffect === "target" ? "指定窗口导航" : "核对链接行为"
    reason = "链接存在额外行为，不能仅凭路径判断效果"
  } else if (tag === "a" && !event) {
    if (href) {
      category = "link"
      semantic = "导航到 " + href
    } else if (link?.includes("?") || expressions.has("href") || expressions.has("to") || raw.includes("{...")) {
      category = "dynamic"
      semantic = "按目标导航"
      reason = "动态目标需宿主解析和校验"
    } else if (link?.startsWith("#")) {
      category = "anchor"
      semantic = "页内定位"
      reason = "普通锚点不是跨页路由"
    } else if (link) {
      category = "external"
      semantic = "打开资源"
      reason = "目标不在已核实的本地路由中"
    } else {
      category = "passive"
      semantic = "无静态目标的锚点"
      reason = "未发现目标或处理器，需核对事件委托"
    }
  } else if (tag === "MultimodalGroup") {
    category = "group"
    semantic = "业务对象分组"
    reason = "分组本身没有独立动作"
  } else if (tag === "select" || ["radio", "checkbox"].includes(type)) {
    category = "choice"
    semantic = action ?? "选择或切换选项"
  } else if (tag === "textarea" || (tag === "input" && !["button", "submit", "reset"].includes(type))) {
    category = "input"
    semantic = action ?? "输入或编辑内容"
    reason = "需要明确输入值和目标"
  }
  return {
    ordinal,
    ...(node.protectedSource ? { protectedSource: true } : {}),
    ...(attrs.get("id") && attrs.get("id") !== node.id && /^[\w.-]+$/.test(attrs.get("id"))
      ? { domId: attrs.get("id") }
      : {}),
    line: code.slice(0, index).split("\n").length,
    category,
    semantic: semantic ?? (event ? "触发事件处理器" : "触发操作"),
    reason,
    handler,
    callHash,
    targetHash,
    linkEffect,
    href,
    capability: dataId && dataId === node.id ? dataId : undefined,
    repeated,
    sourceHash: short(normalize(raw)),
    basis: [tag, event?.[0], handler, href, action && "静态语义词", repeated && "列表模板"].filter(Boolean),
  }
}

// One frozen key per source declaration, one per distinct route, irrespective of its number of links.
function flatten(data, observed = new Map()) {
  if (!Array.isArray(data.inventory) || !Array.isArray(data.public)) throw Error("expected an original scan")
  const raw = new Map(),
    routes = new Map(),
    result = new Map(),
    paths = new Set()
  for (const row of data.public) {
    if (!row.id || raw.has(row.id)) throw Error("duplicate or missing original id")
    raw.set(row.id, row)
    if (row.kind === "Capability") {
      if (!row.page || routePath(row.page) !== row.page || routes.has(row.page))
        throw Error("duplicate or invalid route")
      routes.set(row.page, row)
    }
  }
  const put = (key, row) => {
    if (!raw.has(key) || result.has(key)) throw Error("orphan or duplicate inventory key: " + key)
    result.set(key, { key, ...row, forbidden: raw.get(key).visibility === "forbidden" })
  }
  const sources = new Map()
  for (const item of data.inventory) {
    if (!item.path || paths.has(item.path)) throw Error("duplicate inventory source")
    paths.add(item.path)
    for (const page of new Set(item.routes)) {
      if (!sources.has(page)) sources.set(page, [])
      sources.get(page).push(item.path)
    }
    for (const [i, c] of item.controls.entries()) {
      let key = c.draftId
      if (!key) {
        const candidates = data.public.filter(
          (r) =>
            r.kind === "Control" && r.component === c.component && r.role === c.tag && r.proof?.sourceId === c.id,
        )
        if (candidates.length !== 1) throw Error("ambiguous legacy control, restore draftId")
        key = candidates[0].id
      }
      const original = raw.get(key)
      if (original?.kind !== "Control") throw Error("missing original Control: " + key)
      put(key, {
        kind: "Control",
        path: item.path,
        component: c.component,
        tag: c.tag,
        id: c.id,
        ordinal: i + 1,
        fingerprint: c.fingerprint,
        ...observed.get(item.path)?.[i],
      })
    }
  }
  for (const [page, files] of sources) {
    const legacyId = routes.get(page)?.id
    put(legacyId, {
      kind: "Capability",
      legacyId,
      routeKey: "route:" + page,
      page,
      path: files[0],
      paths: files,
      category: "route",
      semantic: "导航到 " + page,
      basis: ["静态路由", page],
    })
  }
  if (result.size !== raw.size) throw Error("orphan original rows: scan inventory and public disagree")
  return result
}

export function observeInventory(file, adapterPath, adapter) {
  const data = readFileSync(file)
  const inventorySha256 = digest(data)
  if (adapter.inventorySha256 && adapter.inventorySha256 !== inventorySha256)
    throw Error("frozen inventory checksum mismatch")
  const original = JSON.parse(data)
  const frozen = flatten(original)
  const base =
    adapter.sourceBase === undefined ? dirname(resolve(file)) : resolve(dirname(adapterPath), adapter.sourceBase)
  const config = resolve(base, "inventory.json")
  const roots = configuredRoots(config, original)
  if (!roots || roots.some((r) => r === parse(r).root)) throw Error("explicit trusted source roots required")
  const hintsByFile = new Map(),
    definitions = new Map(),
    wrappers = new Map(),
    groups = new Map()
  // An imported URL builder can change without changing its call site. Only
  // opt-in fixed links bind to this snapshot; legacy evidence stays unchanged.
  const resolverSources = adapter.registry?.some((f) => f.fixedLinks !== undefined) ? [] : undefined
  for (const w of adapter.wrappers ?? []) {
    if (
      !/^[A-Z][\w.]*$/.test(w.name) ||
      w.name === "MultimodalGroup" ||
      wrappers.has(w.name) ||
      !["a", "button", "input", "select", "textarea"].includes(w.tag) ||
      !/^[\w-]+(?:\.id)?$/.test(w.id ?? "id")
    )
      throw Error("invalid or duplicate wrapper")
    wrappers.set(w.name, w)
  }
  const live = scan(
    roots,
    config,
    false,
    (path, { code, controls, wrapped, definitions: actions }) => {
      if (resolverSources) resolverSources.push([path, digest(normalize(code))])
      const bases = new Map()
      const resolveBase = (name) => {
        if (!bases.has(name)) bases.set(name, moduleBase(code, name, controls))
        return bases.get(name)
      }
      for (const [i, node] of wrapped.entries()) {
        const { wrapper, tag, domId, id, index } = node
        const component =
          [...code.slice(0, index).matchAll(/(?:function|const)\s+([A-Z]\w*)/g)].at(-1)?.[1] ?? wrapper
        const info = hints(code, node, i + 1)
        const group = short([path, wrapper, tag, component, id ?? info.sourceHash])
        if (!groups.has(group)) groups.set(group, [])
        groups.get(group).push({ kind: "Control", path, wrapper, component, tag, domId, id, ...info, group })
      }
      hintsByFile.set(
        path,
        controls.map((node, i) => {
          const row = hints(code, node, i + 1)
          if (resolverSources && row.category === "dynamic") row[fixedCandidate] = fixedLink(node, path, resolveBase)
          return row
        }),
      )
      if (actions.length) {
        const hash = short(normalize(code))
        for (const action of new Set(actions)) {
          if (!definitions.has(action)) definitions.set(action, [])
          definitions.get(action).push({ path, hash })
        }
      }
    },
    wrappers,
  )
  const additional = []
  for (const group of groups.values()) {
    const seen = new Map()
    for (const row of group) {
      const variant = group.length === 1 ? row.group : short([row.group, row.sourceHash, group.length])
      const n = seen.get(variant) ?? 0
      seen.set(variant, n + 1)
      additional.push({ ...row, key: "wrapper-" + variant + (n ? "-" + n : "") })
    }
  }
  const current = flatten(live, hintsByFile)
  const added = [...current.keys()].filter((key) => !frozen.has(key)).sort()
  const removed = [...frozen.keys()].filter((key) => !current.has(key)).sort()
  const rows = []
  for (const [key, raw] of frozen) {
    const present = current.get(key)
    if (
      present &&
      (present.kind !== raw.kind ||
        present.component !== raw.component ||
        present.id !== raw.id ||
        present.page !== raw.page ||
        (raw.kind === "Control" &&
          (present.path !== raw.path || present.tag !== raw.tag || present.fingerprint !== raw.fingerprint)))
    )
      throw Error("original key does not match source: " + key)
    const merged = { ...raw, ...present, forbidden: raw.forbidden, missing: !present }
    rows.push({
      ...merged,
      originalPaths: raw.paths,
      group: short([
        merged.path,
        merged.component,
        merged.tag,
        merged.callHash,
        merged.targetHash,
        merged.handler ?? merged.href ?? merged.id ?? merged.fingerprint ?? merged.page,
      ]),
    })
  }
  rows.sort((a, b) => a.key.localeCompare(b.key))
  const resolverHash = resolverSources && digest(JSON.stringify(resolverSources))
  return {
    rows,
    additional,
    definitions,
    inventorySha256,
    drift: { added, removed },
    live,
    base,
    resolverHash,
  }
}
