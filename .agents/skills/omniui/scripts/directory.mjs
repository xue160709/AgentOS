// Public navigation is a projection of validated rows, never a second registry.
const width = 16
// Encode case and underscores so distinct routes stay distinct on case-insensitive disks.
const segment = value => value.replace(/[A-Z_]/g, c => "_" + c.toLowerCase())
const title = s => Array.from(s.replace(/[\[\]()\\\u0000-\u001f\u007f\u2028\u2029]/gu, " ")).slice(0, 48).join("")
const link = ({ label, href }) => "- [" + title(label) + "](" + href + ")"
const short = value => {
  const chars = Array.from(value)
  return chars.length <= 21 ? value : chars.slice(0, 13).join("") + "…" + chars.slice(-7).join("")
}
const range = (first,last) => short(first) + " … " + short(last)

export function directory(rows, base, revision, serialize, available, write) {
  // Measure the exact rendered group, including dependency rows and detail links.
  function pack(items, render) {
    const groups = []
    let group = []
    for (const item of items) {
      const next = [...group,item]
      if (next.length <= width && Buffer.byteLength(render(next)) <= available) group = next
      else {
        if (!group.length || Buffer.byteLength(render([item])) > available)
          throw Error("declaration exceeds directory budget: " + (item.id ?? item.href))
        groups.push(group)
        group = [item]
      }
    }
    if (group.length) groups.push(group)
    return groups
  }
  const pages = new Map()
  const registry = new Map(rows.map(r => [r.id, r]))
  for (const row of rows) {
    const page = (row.kind === "Action" ? registry.get(row.ref)?.page : row.page) || ""
    if (!pages.has(page)) pages.set(page, [])
    pages.get(page).push(row)
  }
  const tree = base + "browse-" + revision + "/"
  // The range pages form a bounded tree even for a very wide site.
  function menu(entries, folder) {
    const render = group => group.map(link).join("\n")
    for (let depth = 0; ; depth++) {
      const seen = new Set()
      entries = entries.map(({label,href},i) => {
        let value = title(label)
        if (!value.trim() || seen.has(value)) {
          const suffix = short(href.split("/").slice(-2).join("/"))
          value = short(value) + " · " + suffix
          if (seen.has(value)) value = short(value) + " #" + (i+1)
          while (seen.has(value)) value = "#" + value
        }
        seen.add(value)
        return {label:value,href}
      })
      const groups = pack(entries,render)
      if (groups.length <= 1) return render(entries)
      if (groups.length === entries.length) throw Error("directory links exceed budget")
      entries = groups.map((group,i) => {
        const href = folder + "range-" + depth + "-" + i + ".md"
        write(href,render(group))
        return {label:range(group[0].label,group.at(-1).label),href}
      })
    }
  }
  const branches = new Map(), extra = []
  for (const [page, items] of [...pages].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const primary = items.filter(r => !r.visibility || r.visibility === "default")
    const name = primary.find(r => r.kind === "Capability")?.label
    const label = page ? (name ? name + " · " + page : page) : "全局能力"
    const domain = page.split("/")[1] || ""
    const path = page === "/" ? "home" : !page ? "global" :
      "pages" + segment(page.replace(/\/$/, "")) + (page.endsWith("/") ? "/_0" : "")
    const folder = tree + path + "/"
    const href = folder + "index.md"
    if (!primary.length) extra.push({ label, href })
    else {
      if (!branches.has(domain)) branches.set(domain, [])
      branches.get(domain).push({ label, href, page })
    }
    // Keep SDK order intact. Only wide navigation lists need sorted ranges.
    const key = row => row.label || row.id
    const parts = pack(items.length <= width && Buffer.byteLength(leaf(items)) <= available ? items :
      [...items].sort((a,b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0), leaf)
    function leaf(group) {
      const ids = new Set(group.map(r => r.id))
      const refs = new Set(group.filter(r => r.kind === "Action" && !ids.has(r.ref)).map(r => r.ref))
      const lines = [...refs].map(id => serialize(registry.get(id)))
      for (const row of group) {
        if (!row.detail) lines.push(serialize(row))
        else {
          const {detail, ...summary} = row
          lines.push(serialize(summary), link({label: row.id + " 详情", href: base + detail.slice(2)}))
        }
      }
      return lines.join("\n")
    }
    if (parts.length === 1) write(href, leaf(items))
    else {
      const links = parts.map((group, i) => {
        const href = folder + "part-" + i + ".md"
        write(href, leaf(group))
        return { href, label: range(key(group[0]), key(group.at(-1))) }
      })
      write(href, menu(links, folder))
    }
  }
  const top = []
  for (const [domain, group] of branches) {
    if (!domain || group.length === 1) top.push(...group)
    else {
      const folder = tree + "sections/" + segment(domain) + "/"
      const href = folder + "index.md"
      write(href, menu(group, folder))
      top.push({label: group.find(x => x.page === "/" + domain)?.label || "/" + domain, href})
    }
  }
  if (extra.length) {
    const folder = tree + "more/"
    write(folder + "index.md", menu(extra, folder))
    top.push({label: "按需与条件入口", href: folder + "index.md"})
  }
  return menu(top, tree)
}
