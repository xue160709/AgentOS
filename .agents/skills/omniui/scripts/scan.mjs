import { readFileSync, readdirSync, writeFileSync, existsSync, lstatSync, renameSync, unlinkSync } from "node:fs"
import { join, relative, dirname, resolve } from "node:path"
import { createHash, randomUUID } from "node:crypto"
import { inspectSource, routePath } from "./collect.mjs"

export function checkOutput(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat?.isSymbolicLink()) throw Error("unsafe output link")
  return stat
}

const hash = (key) => createHash("sha256").update(key).digest("hex").slice(0, 12)

// A source declaration, not a rendered row, owns its review. Only keep a digest of unnamed
// controls. Repeated indistinguishable declarations must be reviewed again if their count changes.
function identities(code, controls) {
  const counts = new Map()
  const keys = controls.map(({ component, tag, id }) => JSON.stringify([component, tag, id]))
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  const groups = new Map()
  for (const [i, control] of controls.entries()) {
    const { index, end, tag } = control
    delete control.index
    delete control.end
    if (control.id && counts.get(keys[i]) === 1) continue
    const closing = "</" + tag + ">"
    const close = tag === "input" || code.slice(end - 2, end) === "/>" ? -1 : code.indexOf(closing, end)
    const declaration = code.slice(index, close < 0 ? end : close + closing.length)
    control.fingerprint = hash(declaration.replace(/\r\n/g, "\n"))
    const key = JSON.stringify([keys[i], control.fingerprint])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(control)
  }
  for (const group of groups.values())
    if (group.length > 1)
      group.forEach((control, i) => {
        control.occurrence = [i + 1, group.length]
      })
}

export function configuredRoots(config, data) {
  const roots = data.scanRoots ?? (data.scanRoot ? [data.scanRoot] : undefined)
  if (!roots) return
  if (!Array.isArray(roots) || !roots.length || roots.some((x) => typeof x !== "string" || !x.trim()))
    throw Error("invalid source roots")
  return roots.map((root) => resolve(dirname(config), root))
}

// Draft only. Do not publish labels inferred from source or runtime text.
export function scan(root, config, write = true, observe, wrappers) {
  checkOutput(dirname(resolve(config)))
  const previous = !observe && checkOutput(config) ? JSON.parse(readFileSync(config, "utf8")) : { public: [] }
  const roots = [...new Set((Array.isArray(root) ? root : [root]).map((dir) => resolve(dir)))].sort()
  if (!roots.length) throw Error("specify at least one source root")
  const visited = new Set(),
    pages = new Map()
  const sources = [],
    inventory = []
  function visit(dir, base) {
    if (visited.has(dir)) return
    visited.add(dir)
    for (const file of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = join(dir, file.name)
      if (file.name.startsWith(".") || file.isSymbolicLink()) continue
      if (file.isDirectory()) {
        if (
          !/^(?:node_modules|dist(?:-.*)?|build|coverage|vendor|release|out|target|tests?|__tests__|__fixtures__|e2e|specs?|test-results|playwright-report)$/i.test(
            file.name,
          )
        )
          visit(name, base)
        continue
      }
      if (!/\.(?:html|tsx?|jsx?|vue|svelte|mjs)$/.test(name) || /\.(test|spec|min|d)\./.test(file.name)) continue
      const path = relative(dirname(resolve(config)), resolve(name))
      const inspected = inspectSource(name, Boolean(observe), wrappers)
      const {
        code,
        controls: tags,
        evidence: { routes, declarations },
      } = inspected
      if (file.name === "index.html") {
        const page = routePath("/" + relative(base, dir).split("\\").join("/"))
        if (page) {
          routes.push(page)
          pages.set(path, page)
        }
      }
      const controls = []
      for (const { tag, id, index, end } of tags) {
        const component =
          [...code.slice(0, index).matchAll(/(?:function|const)\s+([A-Z]\w*)/g)].at(-1)?.[1] ?? file.name
        const effect =
          tag === "a"
            ? "导航"
            : tag === "button"
              ? "触发操作"
              : tag === "MultimodalGroup"
                ? "业务对象"
                : tag === "select"
                  ? "选择"
                  : "输入"
        controls.push({ component, tag, id, effect, review: "待核", index, end })
      }
      identities(code, controls)
      observe?.(path, inspected)
      if (!routes.length && !controls.length && !declarations.length) continue
      sources.push(path)
      inventory.push({ path, routes: [...new Set(routes)], controls, declarations })
    }
  }
  for (const base of roots) {
    if (!checkOutput(base)?.isDirectory()) throw Error("invalid source root")
    visit(base, base)
  }
  const routes = new Set(inventory.flatMap((i) => i.routes))
  const rows = previous.public.filter((r) => !r.generated || (r.kind === "Capability" && routes.has(r.page)))
  // Index the last local draft once. A large rescan should not repeatedly walk
  // every reviewed control or compare every old row to every new one.
  const existing = new Map()
  for (const row of previous.public)
    if (row.generated && !existing.has(row.id)) existing.set(row.id, row)
  const destinations = new Set(rows.filter(row => row.kind === "Capability").map(row => row.page))
  // Literal destinations describe navigation, not necessarily the page containing a control.
  for (const item of inventory) {
    const page = pages.get(item.path) ?? (item.routes.length === 1 ? item.routes[0] : undefined)
    for (const control of item.controls) {
      const signature = JSON.stringify([item.path, page, control])
      const id = "control-" + hash(signature)
      control.draftId = id
      const old = existing.get(id)
      rows.push(
        old ?? {
          kind: "Control",
          id,
          component: control.component,
          role: control.tag,
          effect: control.effect,
          page,
          generated: true,
          proof: { reviewed: false, ...(control.id ? { sourceId: control.id } : {}) },
        },
      )
    }
  }
  for (const page of routes)
    if (!destinations.has(page))
      rows.push({
        kind: "Capability",
        id: "page-" + hash(page),
        page,
        label: page,
        generated: true,
        proof: { reviewed: false },
      })
  const current = new Set(rows.map(row => row.id))
  const removed = previous.public.filter((x) => x.generated && !current.has(x.id)).map((x) => x.id)
  const relativeRoots = roots.map((base) => relative(dirname(resolve(config)), base) || ".")
  delete previous.scanRoot
  delete previous.scanRoots
  const result = {
    ...previous,
    ...(roots.length === 1 ? { scanRoot: relativeRoots[0] } : { scanRoots: relativeRoots }),
    sources,
    public: rows.sort(
      (a, b) => Number(!!a.generated) - Number(!!b.generated) || (a.generated ? a.id.localeCompare(b.id) : 0),
    ),
    inventory,
    removed,
  }
  if (write) {
    const temp = config + "." + randomUUID()
    writeFileSync(temp, JSON.stringify(result, null, 2) + "\n", { flag: "wx", mode: 0o600 })
    try {
      checkOutput(config)
      renameSync(temp, config)
    } finally {
      if (existsSync(temp)) unlinkSync(temp)
    }
  }
  return result
}
