// Only an unambiguous, dated task-list marker can be an action destination.
// Markdown line numbers are local to each rendering, never persisted as links.
export function deskActionLines(md, day) {
  const found = new Map()
  if (!day || !md) return found
  const unique = new Map()
  let fence = ''
  for (const [i, line] of md.split('\n').entries()) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (delimiter) {
      if (!fence) fence = delimiter
      else if (delimiter.startsWith(fence)) fence = ''
      continue
    }
    if (fence) continue
    const id = /^ {0,3}[-+*]\s+\[[ xX]\]\s+〔(P-\d{4}-\d\d-\d\d-\d+)〕/.exec(line)?.[1]
    if (id?.slice(2, 12) === day) unique.set(id, unique.has(id) ? 0 : i + 1)
  }
  for (const [id, line] of unique) if (line) found.set(line, id)
  return found
}
