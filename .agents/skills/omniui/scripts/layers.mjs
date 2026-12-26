// Project a reviewed registry into the existing v1 data format. The audit and
// adapter are never copied, serialized into Markdown or passed into the runtime.
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readdirSync,
  openSync,
  closeSync,
  readSync,
  realpathSync,
} from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import { tmpdir } from "node:os"
import { build } from "./build.mjs"
import { analyze, checkCoverage } from "./audit.mjs"
import { readJSON } from "./audit-source.mjs"
import { checkOutput } from "./scan.mjs"

function projectedRows(base, report) {
  const features = new Map(report.features.map((f) => [f.id, f]))
  const rows = []
  const previous = new Map()
  for (const row of base.public ?? []) {
    if (row.visibility === "forbidden" || row.proof?.reviewed !== true) continue
    if (row.kind !== "Capability") {
      if (features.has(row.id)) throw Error("use a distinct feature id for an existing " + row.kind)
      rows.push(row)
    } else previous.set(row.id, row)
  }
  for (const f of features.values()) {
    if (!f.public) continue
    const old = previous.get(f.id)
    const row = { kind: "Capability", id: f.id, label: f.label, proof: { reviewed: true } }
    for (const field of ["page", "input", "search", "returns"]) {
      const value = f[field] ?? old?.[field]
      if (value !== undefined) row[field] = value
    }
    if (f.layer !== "L0") row.visibility = "demand"
    const details = [...(old?.detailRows ?? []), ...(f.detailRows ?? [])]
    if (f.layer === "L2" && row.page && !details.length) {
      const source = report.rows.concat(report.additional).find((r) => r.feature === f.id && r.kind === "Control")
      if (source)
        details.push({
          kind: "Control",
          id: f.id + ".control",
          component: f.component ?? "Page",
          role: f.role ?? source.tag,
          page: row.page,
          effect: f.effect ?? f.label,
          visibility: "demand",
        })
    }
    if (details.length) row.detailRows = details
    rows.push(row)
  }
  return rows
}

function outside(dir, file) {
  const rel = relative(resolve(dir), resolve(file))
  return rel === ".." || rel.startsWith(".." + sep) || resolve(dir, rel) !== resolve(file)
}

// An audit may have been created before a custom directory became a public stage.
// The fixed first field lets us reject nested reports without loading large assets.
function checkStage(dir) {
  const buffer = Buffer.alloc(96)
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isSymbolicLink()) throw Error("unsafe output link")
    if (entry.isDirectory()) {
      checkStage(path)
      continue
    }
    if (!entry.isFile() || !/\.json(?:\.|$)/i.test(entry.name)) continue
    const fd = openSync(path, "r")
    try {
      const size = readSync(fd, buffer, 0, buffer.length, 0)
      if (/"format"\s*:\s*"omniui-audit-v1"/.test(buffer.toString("utf8", 0, size)))
        throw Error("private audit in public stage")
    } finally {
      closeSync(fd)
    }
  }
}

export function layers(inventory, adapterPath, output, check = false) {
  const state = analyze(inventory, adapterPath)
  checkCoverage(state)
  const { adapter, report, snapshot, baseConfig } = state
  const base = baseConfig ? readJSON(baseConfig) : {}
  const local = (p) => resolve(dirname(baseConfig ?? adapterPath), p)
  const captures = [
    ...(base.captures ?? []).map(local),
    ...(adapter.captures ?? []).map((p) => resolve(dirname(adapterPath), p)),
  ]
  const files = [inventory, adapterPath, ...(baseConfig ? [baseConfig] : []), ...captures]
  const exists = checkOutput(output)
  if (
    files.some((path) => !outside(output, path) || (exists && !outside(realpathSync(output), realpathSync(path))))
  )
    throw Error("keep private inputs outside the public root")
  if (exists) checkStage(output)
  const work = mkdtempSync(join(tmpdir(), "omni-layers-"))
  try {
    if (baseConfig) {
      const verified = build(baseConfig, join(work, "base"))
      if (verified.pending.length) throw Error("pending base proof")
    }
    const absolute = (p) => resolve(snapshot.base, p)
    const cfg = {
      vocabulary: adapter.vocabulary ?? base.vocabulary,
      directoryBytes: adapter.directoryBytes ?? base.directoryBytes,
      entry: adapter.entry ?? base.entry,
      sources: [...new Set([...snapshot.live.sources.map(absolute), ...(base.sources ?? []).map(local)])],
      captures,
      inventory: snapshot.live.inventory
        .filter((i) => i.path.endsWith("index.html"))
        .map((i) => ({ path: absolute(i.path), routes: i.routes })),
      public: projectedRows(base, report),
    }
    const config = join(work, "projection.json")
    writeFileSync(config, JSON.stringify(cfg), { mode: 0o600 })
    const preview = build(config, join(work, "preview"))
    if (preview.pending.length)
      throw Error("unverified public route or source: " + JSON.stringify(preview.pending))
    const { path, catalogPath, revision, changed, removed, pending } = build(config, output, { check })
    if (pending.length) throw Error("source changed during projection")
    return {
      path,
      catalogPath,
      revision,
      changed,
      removed,
      primary: report.features.filter((f) => f.layer === "L0").length,
      searchable: report.features.filter((f) => f.public).length,
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
