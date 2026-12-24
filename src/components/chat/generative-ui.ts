/** One complete JSON line = one host-owned element. No generated code runs. */
export type Expr = number | string | [string, Expr, Expr]
type Node =
  | { type: 'title' | 'text'; text: string }
  | { type: 'slider' | 'number'; id: string; label: string; min: number; max: number; step: number; value: number }
  | { type: 'select'; id: string; label: string; options: string[]; value: number }
  | { type: 'toggle'; id: string; label: string; value: number }
  | { type: 'metric'; label: string; value: Expr; unit: string; digits: number }
  | { type: 'bars' | 'line'; label: string; labels: string[]; values: Expr[]; unit: string }
  | { type: 'table'; columns: string[]; rows: string[][] }

export type GenerativeUiSegment =
  | { type: 'text'; content: string }
  | { type: 'widget'; nodes: Node[]; source: string; pending: boolean; fallback?: { html: string; title: string; height: number }; error?: 'legacy' | 'invalid' }

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid UI declaration')
}
function label(x: unknown): string {
  check(typeof x === 'string' && x.length <= 512 && x.trim())
  return x
}
function num(x: unknown): number {
  check(typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e15)
  return x
}
function labels(x: unknown, max: number): string[] {
  check(Array.isArray(x) && x.length && x.length <= max)
  return x.map(label)
}
function expr(x: unknown, ids: Set<string>, depth = 0): Expr {
  check(depth <= 10)
  if (typeof x === 'string' && ids.has(x)) return x
  if (!Array.isArray(x)) return num(x)
  check(x.length === 3 && ['+', '-', '*', '/', 'min', 'max', 'pow'].includes(x[0]))
  return [x[0], expr(x[1], ids, depth + 1), expr(x[2], ids, depth + 1)]
}
export function evaluate(x: Expr, state: ReadonlyMap<string, number>): number {
  if (typeof x === 'number') return x
  if (typeof x === 'string') return state.get(x) ?? NaN
  const a = evaluate(x[1], state)
  const b = evaluate(x[2], state)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN
  switch (x[0]) {
    case '+': return a + b
    case '-': return a - b
    case '*': return a * b
    case '/': return b === 0 ? NaN : a / b
    case 'min': return Math.min(a, b)
    case 'max': return Math.max(a, b)
    case 'pow': return a ** b
    default: return NaN
  }
}

function parseNode(raw: unknown, ids: Set<string>): Node {
  check(raw && typeof raw === 'object' && !Array.isArray(raw))
  const data = raw as Record<string, unknown>
  const { type } = data
  function fields(names: string) {
    const allowed = names.split(' ')
    check(Object.keys(data).every(key => key === 'type' || allowed.includes(key)))
  }
  if (type === 'title' || type === 'text') {
    fields('text')
    return { type, text: label(data.text) }
  }
  if (type === 'table') {
    fields('columns rows')
    const columns = labels(data.columns, 8)
    check(Array.isArray(data.rows) && data.rows.length && data.rows.length <= 40)
    const rows = data.rows.map(row => {
      check(Array.isArray(row) && row.length === columns.length)
      return row.map(cell => typeof cell === 'number' ? String(num(cell)) : label(cell))
    })
    return { type, columns, rows }
  }
  const name = label(data.label)
  const unit = data.unit === undefined || data.unit === '' ? '' : label(data.unit)
  if (type === 'metric') {
    fields('label value unit digits')
    const digits = num(data.digits ?? 2)
    check(Number.isInteger(digits) && digits >= 0 && digits <= 6)
    return { type, label: name, value: expr(data.value, ids), unit, digits }
  }
  if (type === 'bars' || type === 'line') {
    fields('label labels values unit')
    const keys = labels(data.labels, 40)
    check(Array.isArray(data.values) && data.values.length === keys.length)
    return { type, label: name, labels: keys, values: data.values.map(v => expr(v, ids)), unit }
  }
  const id = label(data.id)
  check(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(id) && !ids.has(id))
  ids.add(id)
  if (type === 'toggle') {
    fields('id label value')
    const value = num(data.value ?? 0)
    check(value === 0 || value === 1)
    return { type, id, label: name, value }
  }
  if (type === 'select') {
    fields('id label value options')
    const options = labels(data.options, 30)
    const value = num(data.value ?? 0)
    check(Number.isInteger(value) && value >= 0 && value < options.length)
    return { type, id, label: name, options, value }
  }
  check(type === 'slider' || type === 'number')
  fields('id label min max value step')
  const min = num(data.min), max = num(data.max), step = num(data.step ?? 1), value = num(data.value)
  check(min < max && step > 0 && step <= max - min && value >= min && value <= max)
  const ticks = (value - min) / step
  check(Number.isFinite(ticks) && Math.abs(ticks - Math.round(ticks)) < 1e-6)
  return { type, id, label: name, min, max, step, value }
}

function widget(source: string, closed: boolean, streaming: boolean, kind: string): GenerativeUiSegment {
  const nodes: Node[] = []
  const pending = streaming && !closed
  const legacy = kind === 'show-widget'
  if (legacy || source.length > 32768) return { type: 'widget', nodes, source, pending, error: legacy ? 'legacy' : 'invalid' }
  const ids = new Set<string>()
  try {
    if (kind === 'chat-html') {
      if (pending) return { type: 'widget', nodes, source, pending }
      check(closed)
      const data = JSON.parse(source)
      check(data && ['geometry', 'diagram', 'animation'].includes(data.missing))
      check(Object.keys(data).every(k => ['missing', 'title', 'html', 'height'].includes(k)))
      check(typeof data.html === 'string' && data.html.trim())
      // A claimed gap alone must not opt a normal table or form into HTML.
      const illustration = data.html.replace(/<!--[\s\S]*?-->/g, '')
      check(!/<(?:table|input|form|select|button|textarea|script|iframe)\b/i.test(illustration))
      if (data.missing === 'geometry') check(/<svg\b/i.test(illustration))
      if (data.missing === 'animation') check(/@keyframes\s/i.test(illustration))
      if (data.missing === 'diagram') check(/<(?:svg|details)\b|display\s*:\s*(?:grid|flex)/i.test(illustration))
      const height = Math.max(120, Math.min(720, num(data.height ?? 320)))
      return { type: 'widget', nodes, source, pending, fallback: { title: label(data.title), html: data.html, height } }
    }
    const lines = source.split('\n')
    if (pending) lines.pop() // don't parse a partially streamed instruction
    for (const line of lines) {
      if (!line.trim()) continue
      check(nodes.length < 64)
      nodes.push(parseNode(JSON.parse(line), ids))
    }
    check(pending || (closed && nodes.length))
    return { type: 'widget', nodes, source, pending }
  } catch {
    return { type: 'widget', nodes: [], source, pending, error: 'invalid' }
  }
}

export function containsGenerativeWidget(text: string): boolean {
  return text.includes('agent-ui') || text.includes('show-widget') || text.includes('chat-html')
}

/** Honor surrounding Markdown fences, including longer fences used for examples. */
export function parseGenerativeUiSegments(text: string, streaming: boolean): GenerativeUiSegment[] {
  const result: GenerativeUiSegment[] = []
  let cursor = 0
  let open: { fence: string; start: number; body: number; kind: string } | undefined
  const markers = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/gm
  for (const match of text.matchAll(markers)) {
    const [line, fence, info] = match
    const at = match.index!
    if (!open) {
      open = { fence, start: at, body: at + line.length + 1, kind: info.trim() }
      continue
    }
    if (!fence.startsWith(open.fence) || info.trim()) continue
    if (open.kind === 'agent-ui' || open.kind === 'show-widget' || open.kind === 'chat-html') {
      if (cursor < open.start) result.push({ type: 'text', content: text.slice(cursor, open.start) })
      result.push(widget(text.slice(open.body, at), true, streaming, open.kind))
      cursor = at + line.length
    }
    open = undefined
  }
  if (open && (open.kind === 'agent-ui' || open.kind === 'show-widget' || open.kind === 'chat-html')) {
    if (cursor < open.start) result.push({ type: 'text', content: text.slice(cursor, open.start) })
    result.push(widget(text.slice(open.body), false, streaming, open.kind))
    cursor = text.length
  }
  if (result.length && cursor < text.length) result.push({ type: 'text', content: text.slice(cursor) })
  return result
}
