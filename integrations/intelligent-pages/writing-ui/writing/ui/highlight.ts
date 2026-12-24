import type { Element, ElementContent, Root } from 'hast'

// Output-only renderer. Editing highlights is a normal mark transaction in
// the editor. Never rewrite a destination, code sample or formula.
export function annotateText() {
  return (tree: Root) => {
    function walk(parent: Root | Element) {
      if (parent.type === 'element' && ['pre', 'code', 'math', 'svg'].includes(parent.tagName)) return
      parent.children = parent.children.flatMap((node): ElementContent[] => {
        if (node.type === 'element') walk(node)
        if (node.type === 'doctype') return []
        if (node.type !== 'text' || !node.value.includes('==')) return [node]
        const parts: ElementContent[] = []
        let at = 0
        for (const match of node.value.matchAll(/==([^\r\n]+?)==/g)) {
          const offset = match.index!
          if (offset > at) parts.push({ type: 'text', value: node.value.slice(at, offset) })
          parts.push({
            type: 'element',
            tagName: 'mark',
            properties: {},
            children: [{ type: 'text', value: match[1] }],
          })
          at = offset + match[0].length
        }
        if (at < node.value.length) parts.push({ type: 'text', value: node.value.slice(at) })
        return parts
      })
    }
    walk(tree)
  }
}
