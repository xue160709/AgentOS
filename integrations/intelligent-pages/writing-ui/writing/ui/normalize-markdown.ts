const label = /^ {0,3}>\s+(?:\*\*[^*\n]+\*\*|__[^_\n]+__)\s*[:：]/

// MD-Reader renders consecutive labelled quotes as separate blocks. These
// extra line breaks belong only to the preview, never to a source edit.
export function normalizeMarkdown(source: string) {
  const insertions: number[] = []
  let fence = ''
  let previousLabel = false
  let text = ''
  for (const line of source.split(/(?<=\n)/)) {
    const marker = /^ {0,3}(\x60{3,}|~{3,})(.*)/.exec(line)
    if (marker && !fence) fence = marker[1]
    else if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = ''
    const currentLabel = !fence && label.test(line)
    if (previousLabel && currentLabel) {
      insertions.push(text.length)
      text += '\n'
    }
    text += line
    previousLabel = currentLabel
  }
  return {
    source,
    text,
    originalOffset(offset: number) {
      let result = offset
      for (const at of insertions) {
        if (at >= offset) break
        result--
      }
      return result
    },
  }
}
