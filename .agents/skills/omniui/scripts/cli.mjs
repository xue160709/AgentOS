import { readFileSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { scan, configuredRoots } from "./scan.mjs"
import { suggest } from "./suggest.mjs"
import { build } from "./build.mjs"
import { source, capture } from "./collect.mjs"
import { audit } from "./audit.mjs"
import { layers } from "./layers.mjs"
import { parse, discover } from "./interface.mjs"
const brief = process.argv[2] === "--brief"
const [mode, a, b, ...roots] = process.argv.slice(brief ? 3 : 2)

// Avoid echoing private source evidence or the full draft into the agent history.
// Keep the existing structured output for local build scripts.
function counts(result) {
  if (mode === "scan") {
    const rows = result.public
    const hidden = rows.filter(r => r.visibility === "forbidden").length
    const reviewed = rows.filter(r => r.visibility !== "forbidden" && r.proof?.reviewed === true).length
    return { files: result.sources.length, rows: rows.length, reviewed, hidden,
      pendingReview: rows.length - reviewed - hidden, removed: result.removed.length }
  }
  return {
    revision: result.revision, changed: result.changed.length,
    removed: (result.removedFiles ?? result.removed).length,
    removedDrafts: result.removedDraftIds?.length, pending: result.pending?.length,
    primary: result.primary, searchable: result.searchable,
  }
}
async function main() {
  if (brief && !["scan", "generate", "update", "check", "layers"].includes(mode))
    throw Error("--brief expects scan, generate, update, check or layers")
  switch (mode) {
    case "suggest":
      if (!a || b) throw Error("suggest PAIRS.json")
      return suggest(JSON.parse(readFileSync(a,"utf8")))
    case "audit":
    case "layers": {
      const [output, flag] = roots
      if (!a || !b || !output || output.startsWith("--") || roots.length > 2 || (flag && flag !== "--check"))
        throw Error(mode + " INVENTORY ADAPTER OUTPUT [--check]")
      return (mode === "audit" ? audit : layers)(a, b, output, flag === "--check")
    }
    case "scan":
      if (a === "--config" && b && roots.length)
        return scan(
          roots.map((root) => resolve(dirname(b), root)),
          b,
        )
      if (!a || !b || a === "--config" || roots.length)
        throw Error("scan ROOT CONFIG or scan --config CONFIG ROOT [ROOT...]")
      return scan(a, b)
    case "update": {
      const configured = configuredRoots(a, JSON.parse(readFileSync(a, "utf8")))
      const removedDraftIds = configured ? scan(configured, a).removed : []
      const { removed: removedFiles, ...result } = build(a, b)
      return { ...result, removedDraftIds, removedFiles }
    }
    case "generate":
    case "check":
      return build(a, b, { check: mode === "check" })
    case "source":
      return source(a)
    case "capture":
      return capture(a, b)
    case "parse":
      return parse(readFileSync(a, "utf8"), b === "live")
    case "overview":
    case "summary":
    case "read": {
      if (mode === "overview" && (!a || roots.length)) throw Error("overview ROOT [KEYWORD]")
      const index = await discover((path) => readFileSync(resolve(a, "." + path), "utf8"))
      if (mode === "overview") return index.overview(b)
      if (mode === "summary") return index.summary()
      return b ? index.find(b) : index.rows
    }
    default:
      throw Error("expected scan, suggest, source, capture, generate, update, check, parse, read, summary, overview, audit or layers")
  }
}
try {
  const result = await main()
  if (mode === "overview") process.stdout.write(result)
  else if (brief) console.log(JSON.stringify(counts(result)))
  else console.log(JSON.stringify(result, null, 2))
} catch (error) {
  if (!brief) throw error
  // Diagnostics may contain the entire pending list, a source path or a JSON fragment.
  const message = error instanceof Error ? error.message.split(":")[0] : ""
  const reason = /^(?:--brief expects |[a-z])[a-z , -]{1,72}$/i.test(message) && !(error instanceof SyntaxError)
    ? message : "check the local inputs"
  console.error("Interface command failed: " + reason)
  process.exitCode = 1
}
