export type LibraryCommand =
  | { op: 'list' }
  | { op: 'search'; query: string; groupId?: string }
  | { op: 'info'; id: string }
  | { op: 'read'; id: string; start?: number; end?: number }

const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)
const position = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 9_999_999

// CLI 与宿主动态工具共用白名单，拒绝多余字段。调用方只能指定 ID 和读区间，不能传路径或权限。
export function parseLibraryCommand(value: unknown): LibraryCommand | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const input = value as Record<string, unknown>
  const keys = Object.keys(input)
  const only = (...allowed: string[]) => keys.every(key => key === 'op' || allowed.includes(key))
  const { op, id, start, end, query, groupId } = input
  if (op === 'list' && only()) return { op }
  if (op === 'search' && only('query', 'groupId') &&
    typeof query === 'string' && query.length <= 512 && query.trim() && !/[\x00-\x1f\x7f]/.test(query) &&
    (groupId === undefined || validId(groupId))) {
    return { op, query: query.trim(), ...(groupId ? { groupId } : {}) }
  }
  if (!validId(id)) return
  if (op === 'info' && only('id')) return { op, id }
  if (op === 'read' && only('id', 'start', 'end') &&
    (start === undefined || position(start)) &&
    (end === undefined || (start !== undefined && position(end) && end >= start))) {
    return { op, id, ...(start ? { start } : {}), ...(end ? { end } : {}) }
  }
}
