import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { resolve } from "node:path"

// Accept a local route literal only. Hash-router paths win over the preview URL's pathname.
export function routePath(value) {
  if (typeof value !== "string") return
  const path = (value.startsWith("#/") ? value.slice(1) : value).split(/[?#]/, 1)[0]
  if (!/^\/(?:[\w-]+(?:\/[\w-]+)*\/?)?$/.test(path)) return
  if (path === "/home" || path === "/home/") return "/home"
  if (/^\/(?:Users|Volumes|private|home|tmp|var|etc|Applications|opt|usr)(?:\/|$)/.test(path)) return
  return path
}

const controlTags = new Set(["button", "input", "a", "select", "textarea", "MultimodalGroup"])
const unique = (values) => [...new Set(values)].sort()

// A small lexical pass, not an evaluator. Skip strings/comments and balance JSX attribute
// expressions so an arrow or comparison inside a handler cannot terminate the opening tag.
function expressionEnd(code, start) {
  const token =
    /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*|[{}]/g
  token.lastIndex = start
  let depth = 0,
    match
  while ((match = token.exec(code))) {
    if (match[0] === "{") depth++
    if (match[0] === "}" && --depth === 0) return token.lastIndex
  }
  return -1
}

// Only an explicit false is negative source evidence. Dynamic expressions are not evaluated.
const voidTags = new Set("area base br col embed hr img input link meta param source track wbr".split(" "))
function markedSensitive({ attrs, expressions }) {
  const name = "data-mm-sensitive"
  const marker = attrs.get(name) ?? expressions.get(name)
  return (
    attrs.has("data-private") ||
    (attrs.has(name) && !["false", '"false"', "'false'"].includes(marker)) ||
    ["hidden", "none"].includes(attrs.get("data-mm-exposure"))
  )
}

function openingTag(code, start, inspect) {
  const expressions = inspect ? new Map() : undefined
  let key,
    ambiguous = false,
    spread = false
  const attrs = new Map()
  const part = /\s+|\/?>|\{|([^\s"'<>/=+{}]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|(?=\{)|([^\s<>"'{}]+)))?/y
  let cursor = start
  while (cursor < code.length) {
    part.lastIndex = cursor
    const match = part.exec(code)
    if (!match) return
    if (match[0].endsWith(">")) return { end: part.lastIndex, attrs, expressions, spread, ambiguous }
    if (match[1]) {
      if (attrs.has(match[1])) ambiguous = true
      attrs.set(match[1], match[2] ?? match[3] ?? (match[1] === "data-mm-sensitive" ? match[4] : undefined))
      key = match[0].trimEnd().endsWith("=") ? match[1] : undefined
    }
    if (match[0] === "{") {
      const end = expressionEnd(code, cursor)
      if (inspect && end > cursor) {
        const expression = code.slice(cursor + 1, end - 1).trim()
        if (key) expressions.set(key, expression)
        else {
          ambiguous = true
          if (expression.startsWith("...")) spread = true
        }
      }
      key = undefined
      cursor = end
    } else cursor = part.lastIndex
    if (cursor < 0) return
  }
}

// Only a direct defineAction<T>({ ... }) with one literal top-level id is evidence.
// Skip comments and opaque strings. Nested metadata and callback bodies cannot supply an id.
function literalTokens(code) {
  return (
    code.match(
      /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|[\w$]+|=>|\.\.\.|\S/g,
    ) ?? []
  ).filter((t) => !t.startsWith("//") && !t.startsWith("/*"))
}

function actionDefinitions(code) {
  if (!code.includes("defineAction")) return []
  const tokens = literalTokens(code)
  const result = []
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== "defineAction" || [".", "#", "new", "/", "function"].includes(tokens[i - 1])) continue
    let j = i + 1
    if (tokens[j] === "<") {
      let depth = 1
      j++
      while (j < tokens.length && depth) {
        if (tokens[j] === "<") depth++
        if (tokens[j] === ">") depth--
        j++
      }
    }
    if (tokens[j] !== "(" || tokens[j + 1] !== "{") continue
    const id = definitionId(tokens, j + 2)
    if (id) result.push(id)
  }
  return result
}

function definitionId(tokens, start) {
  const closers = new Map([
    ["{", "}"],
    ["[", "]"],
    ["(", ")"],
  ])
  const stack = []
  let id,
    member = true
  for (let i = start; i < tokens.length; i++) {
    const token = tokens[i]
    if (!stack.length) {
      if (token === "}") {
        const end = tokens[i + 1] === "," ? i + 2 : i + 1
        return tokens[end] === ")" ? id : undefined
      }
      if (member) {
        // Spreads, computed keys and accessors could replace an earlier literal.
        if ((id && token === "...") || ["[", "get", "set"].includes(token)) return
        if (["id", "'id'", '"id"'].includes(token)) {
          if (id || tokens[i + 1] !== ":" || ![",", "}"].includes(tokens[i + 3])) return
          id = /^["']([\w-]+(?:\.[\w-]+)*)["']$/.exec(tokens[i + 2])?.[1]
          if (!id) return
        }
      }
      member = token === ","
    }
    if (closers.has(token)) stack.push(closers.get(token))
    else if ([")", "]", "}"].includes(token) && stack.pop() !== token) return
  }
}

// source and scan share the same single stable identity. Only literal attributes count.
export function inspectSource(file, inspect = false, wrappers) {
  const wrapped = [],
    privateAncestors = []
  const code = readFileSync(file, "utf8")
  const html = /\.html$/i.test(file)
  const tokens = html
    ? /<!--[\s\S]*?-->|<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)\s*>|<([a-z][\w.:-]*)(?=[\s/>])|<\/([a-z][\w.:-]*)\s*>/gi
    : /<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|<([A-Za-z][\w.:-]*)(?=[\s/>])|<\/([A-Za-z][\w.:-]*)\s*>/g
  const definitions = html ? [] : actionDefinitions(code)
  const controls = [],
    declarations = [...definitions],
    ids = [],
    routes = []
  let match
  while ((match = tokens.exec(code))) {
    if (match[2]) {
      if (privateAncestors.at(-1) === match[2]) privateAncestors.pop()
      continue
    }
    if (!match[1]) {
      // Preserve SDK actionId literals, quoted action keys and standalone allowlist entries.
      const literal = /^["']([\w.-]+)["']$/.exec(match[0])?.[1]
      if (literal) {
        const before = code.slice(code.lastIndexOf("\n", match.index - 1) + 1, match.index)
        const after = code.slice(tokens.lastIndex).match(/^[ \t]*(.)?/)?.[1]
        const prefix = code.slice(Math.max(0, match.index - 256), match.index)
        const standalone =
          !before.trim() && !/[:=]\s*$/.test(prefix) && (!after || [":", ",", ">"].includes(after))
        if (/\bactionId\s*:\s*$/.test(prefix) || (standalone && !(literal === "id" && after === ":")))
          declarations.push(literal)
      }
      const raw = /^["'`](#?\/[^"'`]*)["'`]$/.exec(match[0])?.[1]
      const path = routePath(raw)
      if (
        path &&
        (raw.startsWith("#/") ||
          /\b(?:path|href|to)\s*[:=]\s*$/.test(code.slice(Math.max(0, match.index - 100), match.index)))
      )
        routes.push(path)
      continue
    }
    const result = openingTag(code, tokens.lastIndex, inspect)
    if (!result) continue
    tokens.lastIndex = result.end
    const { attrs } = result
    const tag = match[1]
    if (inspect) {
      result.protectedSource = privateAncestors.length > 0 || markedSensitive(result)
      if (
        result.protectedSource &&
        !voidTags.has(tag) &&
        code[result.end - 2] !== "/" &&
        (privateAncestors.at(-1) === tag || markedSensitive(result))
      )
        privateAncestors.push(tag)
    }
    for (const key of ["href", "to", "path"]) {
      const path = routePath(attrs.get(key))
      if (path) routes.push(path)
    }
    const stable = (key) => {
      const value = attrs.get(key)
      return value && /^[\w.-]+$/.test(value) ? value : undefined
    }
    const capability = stable("data-capability")
    const id = capability ?? stable("id") ?? stable("name")
    const wrapper = wrappers?.get(tag)
    if (wrapper && !controlTags.has(tag)) {
      const [attr, nested] = (wrapper.id ?? "id").split(".")
      const tokens = nested && literalTokens(result.expressions.get(attr) ?? "")
      const semantic = nested
        ? tokens[0] === "{" && tokens.at(-1) === "}"
          ? definitionId([...tokens, ")"], 1)
          : undefined
        : stable(attr)
      wrapped.push({
        ...result,
        index: match.index,
        wrapper: tag,
        tag: wrapper.tag,
        domId: stable("id"),
        id: semantic ?? id,
      })
    }
    if (capability) declarations.push(capability)
    if (id) ids.push(id)
    if (controlTags.has(tag))
      controls.push({ tag, id, index: match.index, end: result.end, ...(inspect ? result : {}) })
  }
  return {
    code,
    controls,
    definitions,
    wrapped,
    evidence: {
      routes: unique(routes),
      declarations: unique(declarations),
      controlIds: unique(ids),
      controls: unique(controls.map((c) => c.tag)),
    },
  }
}

// Keep evidence local. No form values, free text, HTML or session storage in the report.
export function source(file) {
  return inspectSource(file).evidence
}

export async function capture(url, executablePath) {
  const base = new URL(url)
  if (
    base.username ||
    base.password ||
    base.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)
  )
    throw Error("use a local preview")
  const { chromium } = createRequire(resolve("package.json"))("playwright-core")
  const browser = await chromium.launch({
    executablePath:
      executablePath ||
      process.env.CHROME_PATH ||
      (process.platform === "darwin"
        ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        : "/usr/bin/google-chrome"),
  })
  try {
    const page = await browser.newPage({ serviceWorkers: "block" })
    const context = page.context()
    await context.routeWebSocket("**/*", (socket) => socket.close())
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === base.origin && route.request().method() === "GET"
        ? route.fetch({ maxRedirects: 0 }).then((response) => route.fulfill({ response }))
        : route.abort(),
    )
    await page.goto(url, { waitUntil: "networkidle" })
    const dom = await page
      .locator("[data-capability],a,button,input,select,textarea,[role]")
      .evaluateAll((nodes) =>
        nodes.map((n) => ({
          tag: n.localName,
          id: n.getAttribute("data-capability"),
          role: n.getAttribute("role"),
          visible: n.getClientRects().length > 0,
        })),
      )
    const cdp = await page.context().newCDPSession(page)
    const { nodes } = await cdp.send("Accessibility.getFullAXTree")
    const roles = nodes.filter((n) => !n.ignored).map((n) => n.role.value)
    const final = new URL(page.url())
    if (final.origin !== base.origin) throw Error("preview changed origin")
    const route = routePath(final.hash.startsWith("#/") ? final.hash : final.pathname)
    if (!route) throw Error("unsupported preview route")
    return { route, dom, roles }
  } finally {
    await browser.close()
  }
}
