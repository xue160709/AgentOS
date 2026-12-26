import {
  readdirSync,
  readFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  writeFileSync,
  lstatSync,
  unlinkSync,
  rmdirSync,
} from "node:fs"
import { dirname, resolve, relative, sep } from "node:path"
import { createHash, randomUUID } from "node:crypto"
import { parseVocabulary, assembleCatalog, checkDetailOwner, parse, entry, safePath } from "./interface.mjs"
import { createNavigationCorrector } from "./vocabulary.mjs"
import { directory } from "./directory.mjs"
import { scan, checkOutput, configuredRoots } from "./scan.mjs"
import { source, routePath } from "./collect.mjs"

const start = "<!-- interface:start -->",
  end = "<!-- interface:end -->"
const read = (p) => readFileSync(p, "utf8")
const digest = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16)
function serialize(row) {
  const { kind, ...props } = row
  if (!["Control", "Template", "Collection", "Capability", "Action", "Lookup"].includes(kind))
    throw Error("private or unknown kind")
  const attrs = Object.keys(props)
    .sort()
    .map((key) => {
      if (!/^[a-zA-Z]+$/.test(key) || typeof props[key] !== "string" || /["<>\r\n]/.test(props[key]))
        throw Error("invalid public field")
      return key + '="' + props[key] + '"'
    })
  return "<" + kind + " " + attrs.join(" ") + " />"
}

export function build(config, output, { check = false, beforeSwitch } = {}) {
  const root = resolve(output),
    cfg = JSON.parse(read(config)),
    local = (p) => resolve(dirname(config), p)
  checkOutput(root)
  const roots = configuredRoots(config, cfg)
  if (roots) {
    const fresh = scan(roots, config, false)
    if (JSON.stringify(fresh.inventory) !== JSON.stringify(cfg.inventory))
      throw Error("source drift: rescan and review")
  }
  const evidence = (cfg.sources ?? []).map((p) => source(local(p)))
  const pages = (cfg.captures ?? []).map((p) => {
    const page = JSON.parse(read(local(p)))
    const route = routePath(page.route)
    if (!route) throw Error("unsupported capture route")
    return { ...page, route }
  })
  const pending = [],
    rows = [],
    details = new Map()
  function target(path) {
    const full = resolve(root, "." + safePath(path))
    for (let file = full; file !== root; file = dirname(file)) {
      if (!relative(root, file) || relative(root, file).startsWith(".." + sep)) throw Error("unsafe output")
      checkOutput(file)
    }
    return full
  }
  const llms = resolve(root, "llms.txt")
  checkOutput(llms)
  const original = existsSync(llms)
    ? read(llms)
    : "# Application interface\n\n> 公开功能与页面索引。个人数据只在授权会话内查询。\n\n## Discovery\n"
  const blocks = original.split(start)
  if (
    blocks.length > 2 ||
    original.split(end).length !== blocks.length ||
    (blocks.length === 2 && !blocks[1].includes(end))
  )
    throw Error("invalid managed block")
  const manual = blocks.length === 2 ? blocks[0] + blocks[1].split(end)[1] : original
  const existing = entry(manual)
  const path = safePath(existing ?? cfg.entry ?? "/interface/index.md")
  if (!path.endsWith(".md") || (existing && cfg.entry && existing !== cfg.entry)) throw Error("entry conflict")
  const index = target(path)
  const mark = "<!-- generated interface v1 -->"
  if (existsSync(index) && !read(index).startsWith(mark + "\n")) throw Error("preserve unmanaged file")
  for (const { proof = {}, detailRows, generated, ...row } of cfg.public) {
    if (row.visibility === "forbidden") continue
    const page = pages.find((p) => p.route === row.page)
    const missing = []
    if (row.kind === "Control" && !row.page) missing.push("page")
    if (proof.sourceId && !evidence.some((e) => e.controlIds.includes(proof.sourceId))) missing.push("control")
    if (
      row.page &&
      !evidence.some((e) => e.routes.includes(row.page)) &&
      !page &&
      !cfg.inventory?.some(
        (i) => i.path.endsWith("index.html") && i.routes.includes(row.page) && existsSync(local(i.path)),
      )
    )
      missing.push("route")
    if (proof.sdk && !evidence.some((e) => e.declarations.includes(proof.sdk))) missing.push("sdk")
    if (proof.dom && !page?.dom.some((n) => n.visible && n.id === proof.dom)) missing.push("DOM")
    if (proof.role && !page?.roles.includes(proof.role)) missing.push("AX")
    if (proof.reviewed !== true || missing.length) {
      pending.push({ id: row.id, missing: missing.length ? missing : ["review"] })
      continue
    }
    if (row.purpose !== undefined) throw Error("purpose requires a detail")
    if (detailRows) {
      if (!/^[\w-]+(?:\.[\w-]+)*$/.test(row.id) || details.has(row.id)) throw Error("bad detail id")
      details.set(row.id, detailRows.filter((r) => r.visibility !== "forbidden").map(serialize))
    }
    rows.push(row)
  }
  const budget = cfg.directoryBytes ?? 2400
  if (!Number.isSafeInteger(budget) || budget < 1024 || budget > 64000) throw Error("invalid directory budget")
  const vocabulary = cfg.vocabulary ?? []
  if (!Array.isArray(vocabulary)) throw Error("invalid vocabulary")
  const rules = []
  for (const rule of vocabulary) {
    if (rule.reviewed !== true) {
      pending.push({id:rule.target,missing:["vocabulary review"]})
      continue
    }
    const {from,to,target} = rule
    rules.push({from,to,target})
  }
  createNavigationCorrector(rules)
  const corrections = [...new Set(rules.map(({from,to,target}) =>
    '<Correction from="' + from + '" to="' + to + '" target="' + target + '" />'))].sort()
  const inputs = ["directory-v2", budget, path, rows.map(serialize), [...details]]
  if (corrections.length) inputs.push(corrections)
  const revision = digest(JSON.stringify(inputs))
  const head = mark + '\n# Interface\n<Interface version="1" revision="' + revision + '" />\n'
  const files = new Map()
  for (const row of rows) {
    if (row.detail) throw Error("use managed detailRows")
    if (!details.has(row.id)) continue
    // Stable filename encoding keeps dot-separated semantic IDs out of filesystem paths.
    const name = ((row.id.includes(".") || row.id === "catalog") ? "detail-" + digest(row.id) : row.id) + "-" + revision + ".md"
    row.detail = "./" + name + "#" + row.id
    const file = target(path.slice(0, path.lastIndexOf("/") + 1) + name)
    if (files.has(file) || file === index) throw Error("detail name collision")
    files.set(
      file,
      head.replace(mark, mark + "\n<!-- owner " + path + " -->") +
        "## " +
        row.id +
        "\n" +
        details.get(row.id).join("\n") +
        "\n",
    )
  }
  const base = path.slice(0, path.lastIndexOf("/") + 1)
  const owned = head.replace(mark, mark + "\n<!-- owner " + path + " -->")
  const catalogPath = base + "catalog-" + revision + ".md"
  // Cut only between declarations. The reader validates cross-part references
  // and duplicate IDs once, after joining the parts in their original order.
  const fragments = [head.slice(mark.length + 1)]
  for (const row of rows) {
    const line = serialize(row) + "\n"
    if (fragments.at(-1).length + line.length > 250000) fragments.push("")
    fragments[fragments.length - 1] += line
  }
  const prefix = owned.slice(0, owned.indexOf("# Interface"))
  const parts = fragments.map((chunk, i) => {
    if (fragments.length === 1) return prefix + chunk
    const tag = (i+1) + "/" + fragments.length + " " + revision + "\n"
    return prefix + "# Catalog " + tag + chunk + "# End " + tag
  })
  const declarations = assembleCatalog(parts, revision)
  const catalogFiles = new Set()
  for (const [i,body] of parts.entries()) {
    const file = target(i ? catalogPath.slice(0,-3) + "-" + (i+1) + ".md" : catalogPath)
    if (files.has(file) || file === index) throw Error("catalog collision")
    catalogFiles.add(file)
    files.set(file, body)
  }
  const registry = new Map(cfg.public.map(row => [row.id, row]))
  const published = new Set(rows.map(row => row.id))
  for (const row of cfg.public) {
    if (row.visibility !== "forbidden") continue
    if (published.has(row.id)) throw Error("forbidden ID reused")
    registry.set(row.id, row)
  }
  for (const [file, body] of files) {
    if (!catalogFiles.has(file)) {
      if (Buffer.byteLength(body) > budget) throw Error("detail exceeds directory budget: " + relative(root, file))
      const parsed = parse(body)
      const owner = body.match(/^## (.+)$/m)?.[1]
      checkDetailOwner(owner, parsed, registry)
    }
    if (existsSync(file) && read(file) !== body) throw Error("detail collision or drift")
  }
  const vocabFile = target(base + "vocabulary.md")
  const vocabOwner = prefix + "# Vocabulary\n"
  const managed = existsSync(vocabFile) && read(vocabFile).startsWith(vocabOwner)
  if (corrections.length) {
    if (vocabFile === index || (existsSync(vocabFile) && !managed)) throw Error("preserve unmanaged vocabulary")
    const body = vocabOwner + '<Vocabulary revision="' + revision + '" />\n' + corrections.join("\n") + "\n"
    parseVocabulary(body,declarations)
    files.set(vocabFile, body)
  }
  const pointer = ' catalog="./catalog-' + revision + '.md"' +
    (corrections.length ? ' vocabulary="./vocabulary.md"' : '') +
    (parts.length > 1 ? ' parts="' + parts.length + '"' : '')
  const intro = head.replace(" />", pointer + " />") + "\n按任务选择页面，完整索引供本地检索。\n\n"
  const available = budget - Math.max(Buffer.byteLength(intro), Buffer.byteLength(owned)) - 1
  const navigation = directory(rows, base, revision, serialize, available, (url, content) => {
    const file = target(url)
    const body = owned + content + "\n"
    if (Buffer.byteLength(body) > budget) throw Error("page exceeds directory budget")
    parse(body)
    if (file === index || files.has(file) || (existsSync(file) && read(file) !== body))
      throw Error("directory collision or drift")
    files.set(file, body)
  })
  const rootBody = intro + navigation + "\n"
  if (Buffer.byteLength(rootBody) > budget) throw Error("root exceeds directory budget")
  parse(rootBody)
  files.set(index, rootBody)
  const block = start + "\n- [界面能力](" + path + ")\n" + end
  files.set(
    llms,
    existing
      ? manual
      : blocks.length === 2
        ? blocks[0] + block + blocks[1].split(end)[1]
        : original + (original && !original.endsWith("\n") ? "\n" : "") + block + "\n",
  )
  // Only collect owned revision files of this exact index, after the pointer switch.
  const stale = managed && !corrections.length ? [vocabFile] : [], empty = []
  function collect(dir, nested = false) {
    const before = stale.length
    for (const item of readdirSync(dir, {withFileTypes:true})) {
      const file = resolve(dir, item.name)
      if (item.isDirectory() && (nested || /^browse-[a-f0-9]{16}$/.test(item.name))) {
        collect(file, true)
        continue
      }
      if (!item.isFile() || files.has(file) ||
          !(nested ? item.name.endsWith(".md") : /^[\w-]+-[a-f0-9]{16}(?:-[1-9]\d*)?\.md$/.test(item.name))) continue
      if (read(file).startsWith(mark + "\n<!-- owner " + path + " -->\n")) stale.push(file)
    }
    if (nested && stale.length > before) empty.push(dir)
  }
  if (existsSync(dirname(index))) collect(dirname(index))
  const changed = [...files].filter(([file, body]) => !existsSync(file) || read(file) !== body)
  if (check && (changed.length || pending.length || stale.length))
    throw Error(
      "drift or pending review: " + JSON.stringify({ pending, files: changed.map(([f]) => relative(root, f)) }),
    )
  for (const [file, body] of changed) {
    if (file === index) beforeSwitch?.()
    mkdirSync(dirname(file), { recursive: true })
    const temp = file + "." + randomUUID()
    try {
      writeFileSync(temp, body, { flag: "wx" })
      checkOutput(file)
      renameSync(temp, file)
    } finally {
      if (existsSync(temp)) unlinkSync(temp)
    }
  }
  for (const file of stale) unlinkSync(file)
  for (const dir of empty) if (!readdirSync(dir).length) rmdirSync(dir)
  return {
    path,
    catalogPath,
    catalogParts: parts.length,
    revision,
    removed: stale.map((f) => relative(root, f)),
    changed: changed.map(([f]) => relative(root, f)),
    pending,
    evidence,
  }
}
