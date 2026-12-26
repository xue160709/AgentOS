// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import { posix } from 'node:path'
import { iso } from './library.mjs'
// Only open a dated issue discovered under the fixed root. Never open a path
// supplied by the renderer, or follow links to other parts of the library.
export function localReports(root, series = '', issue = '', day = '') {
  const base = 'daily-reports'
  const files = new Map()
  let incomplete = false
  function scan(dir, prefix, depth) {
    let entries
    try {
      entries = root.entries(dir, true)
    } catch {
      incomplete = true
      return
    }
    for (const entry of entries) {
      const name = entry.name
      if (name.startsWith('.') || name.toUpperCase() === 'EN') continue
      if (entry.isDirectory() && depth < 6) scan(posix.join(dir, name), prefix + name + '/', depth + 1)
      if (entry.isFile() && /^\d{4}-(?:W\d{2}|\d{2}).*\.md$/i.test(name) && root.inspect(posix.join(dir,name)))
        files.set(prefix + name, posix.join(dir, name))
    }
  }
  if (root.inspect(base, true)) scan(base, '', 0)
  const groups = new Map(), days = new Set()
  const filterDay = iso(day) ? day : ''
  for (const key of [...files.keys()].sort().reverse()) {
    const date = posix.basename(key).replace(/\.md$/i,'')
    if (iso(date)) days.add(date)
    if (filterDay && date !== filterDay) continue
    const group = posix.dirname(key)
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(key)
  }
  const current = issue ? posix.dirname(issue) : series || (groups.has('今日主线') ? '今日主线' : groups.keys().next().value)
  const issues = groups.get(current) || []
  const selected = issue || issues[0]
  const result = { groups: [...groups.keys()].sort(), current, issues, selected, incomplete, count: filterDay ? [...groups.values()].reduce((n,items) => n + items.length,0) : files.size, days:[...days].sort().reverse() }
  if (filterDay && !issues.includes(selected)) return { ...result, error: '这一天未找到匹配的本地原稿。' }
  const path = files.get(selected)
  if (!path) return { ...result, error: files.size ? '未找到这份原稿。' : '未找到本地日报，请检查 daily-reports 目录。' }
  try {
    const bytes = root.bytes(path)
    if (!bytes) return { ...result, error: '原稿不是普通文件或超过 4 MB。' }
    const md = bytes.toString('utf8')
    const links = Object.create(null)
    for (const match of md.matchAll(/\]\(([^)\n]+\.md)(?:#[^)]*)?\)/gi)) {
      try {
        const target = posix.join(current, decodeURIComponent(match[1]))
        if (files.has(target)) {
          links[match[1]] = target
          links[encodeURI(decodeURIComponent(match[1]))] = target
        }
      } catch { /* Malformed URL in a report. */ }
    }
    return { ...result, md, links }
  } catch {
    return { ...result, error: '暂时无法读取这份原稿，请重新读取本栏数据。' }
  }
}
