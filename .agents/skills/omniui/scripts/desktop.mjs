// Parent/child IPC. Only the trusted parent can grant or revoke an authenticated session.
import { discover, search } from "./interface.mjs"
import { readFileSync, realpathSync, readdirSync, statSync, lstatSync } from "node:fs"
import { join, resolve, sep, isAbsolute } from "node:path"
import { timingSafeEqual } from "node:crypto"

export function files(root, { from, to, cursor = 0, limit = 20 }) {
  const a = Date.parse(from),
    b = Date.parse(to)
  if (
    !(a < b) ||
    ![from, to].every((t) => /(?:Z|[+-]\d\d:\d\d)$/.test(t)) ||
    !Number.isSafeInteger(cursor) ||
    cursor < 0 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw Error("bad filter")
  const matches = []
  for (const name of readdirSync(root).sort()) {
    const file = join(root, name)
    if (name.startsWith(".") || !lstatSync(file).isFile() || !realpathSync(file).startsWith(root + sep)) continue
    const stat = statSync(file)
    if (stat.mtimeMs >= a && stat.mtimeMs < b)
      matches.push({ id: name, title: name, modifiedAt: stat.mtime.toISOString() })
  }
  return {
    items: matches.slice(cursor, cursor + limit),
    next: cursor + limit < matches.length ? cursor + limit : null,
  }
}

if (process.send) {
  const bundle = realpathSync(process.argv[2])
  const index = await discover((path) => {
    const file = realpathSync(resolve(bundle, "." + path))
    if (!file.startsWith(bundle + sep)) throw Error("outside bundle")
    return readFileSync(file, "utf8")
  })
  let grant
  const nonempty = (value) => typeof value === "string" && value.trim().length > 0 && value.length <= 512
  const policies = {
    files: { filters: ["from", "to", "timeZone", "cursor", "limit"], returns: ["title", "modifiedAt"] },
  }
  process.on("message", async (msg) => {
    const reply = (result) => process.send({ id: msg?.id ?? null, result })
    try {
      if (!msg || typeof msg !== "object" || Array.isArray(msg)) throw Error()
      if (msg.control === "revoke") {
        grant = undefined
        return reply("revoked")
      }
      if (msg.control === "grant") {
        grant = undefined
        if (
          !nonempty(msg.token) ||
          msg.token.length < 16 ||
          !nonempty(msg.account) ||
          !nonempty(msg.window) ||
          !Number.isSafeInteger(msg.expires) ||
          typeof msg.root !== "string" ||
          !isAbsolute(msg.root) ||
          !lstatSync(msg.root).isDirectory() ||
          msg.revision !== index.revision ||
          !(msg.expires > Date.now())
        )
          throw Error()
        const root = realpathSync(msg.root)
        if (root === sep) throw Error()
        const { dev, ino } = statSync(root)
        grant = { ...msg, root, dev, ino }
        return reply("granted")
      }
      const request = msg.request
      if (
        !grant ||
        !nonempty(request?.token) ||
        grant.expires <= Date.now() ||
        request.account !== grant.account ||
        request.window !== grant.window ||
        request.revision !== grant.revision ||
        !timingSafeEqual(Buffer.from(request.token), Buffer.from(grant.token))
      )
        throw Error()
      const session = grant
      const canRead = () => {
        const stat = lstatSync(session.root)
        return (
          session === grant &&
          session.expires > Date.now() &&
          stat.isDirectory() &&
          stat.dev === session.dev &&
          stat.ino === session.ino
        )
      }
      if (request.method === "describe" && canRead())
        return reply(index.find("files").filter((c) => c.id === "files"))
      if (request.method === "files") {
        const result = await search(index, "files", request.filters, {
          policies,
          scope: () => grant,
          canRead,
          query: (_, input) => files(session.root, input),
        })
        if (!canRead()) throw Error()
        return reply(result)
      }
      throw Error()
    } catch {
      reply({ status: "denied" })
    }
  })
}
