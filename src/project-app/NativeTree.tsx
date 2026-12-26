import { createElement, lazy, type ComponentType, type ReactNode } from 'react'
import { nativeChat } from './NativeChat'
import { controls } from './NativeControls'
import type { AppCapability } from './contract'

const IntelligentPage = lazy(() => import('../../integrations/intelligent-pages/kit'))
type Dict = Record<string, unknown>
type Control = keyof typeof controls
export type ProjectRender = { content: ReactNode; kind: 'controls' | 'calendar' | 'reports' | 'writing' }
export type NativeSession = {
  permissions: AppCapability[]
  locale?: 'zh' | 'en'
  entryUrl?: string
  openPeer?: (url: string) => Promise<boolean>
  dispatch: (event: number, value?: string) => number
  request: (method: string, args: unknown[]) => Promise<unknown>
}
const properties: Record<Control, string> = {
  Page: 'title subtitle', Section: 'title', Row: '', Stack: '', Grid: 'columns', Split: '',
  Stat: 'label note', Text: 'tone strong', Badge: '', Button: 'onClick variant disabled label data-mm-label',
  Input: 'value label placeholder type onChange', Editor: 'value label placeholder onChange',
  Select: 'label value options onChange', Tabs: 'value options onChange',
  ListItem: 'title subtitle selected onClick', Table: 'columns rows', Modal: 'title onClose',
  Icon: 'name', Notice: 'tone', Empty: '', Loading: '', Markdown: 'text',
  Progress: 'value max label', Calendar: 'month value counts onChange',
}
const slots: Partial<Record<Control, string[]>> = {
  Page: ['actions'], Section: ['actions'], Split: ['left','right'], Stat: ['value'], ListItem: ['trailing'],
}
const own = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key)
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('项目界面包含不支持的组件或参数，请检查 agentos.d.ts。')
}
function map(v: unknown): v is Dict {
  return !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
}
const validId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
const string = (v: unknown): v is string => typeof v === 'string'

// This is the only conversion from the guest's JSON into host components. Do not
// spread guest objects into React or pass SyntheticEvents back to the worker.
export function renderProject(tree: unknown, ack: number, session: NativeSession): ProjectRender {
  check(Array.isArray(tree) && Number.isSafeInteger(ack) && ack >= 0)
  const root = tree[0]
  if (tree.length === 1 && map(root) && (root.type === 'Reader' || root.type === 'Writing')) {
    const { props, key, type } = root
    check(validId(key) && map(props) && Array.isArray(root.children) && !root.children.length)
    check(!root.slots || (map(root.slots) && !Object.keys(root.slots).length))
    const writing = type === 'Writing'
    check(session.permissions.includes(writing ? 'writing' : 'reading'))
    check(Object.keys(props).every(k => k === 'initialUrl' || (!writing && k === 'page')))
    const { initialUrl } = props
    check(initialUrl === undefined || (string(initialUrl) && /^\/(?!\/)[^\0\\\r\n]{0,4096}$/.test(initialUrl)))
    const page = writing ? 'writing' : props.page
    check(page === 'calendar' || page === 'reports' || (writing && page === 'writing'))
    return { kind: page, content: <IntelligentPage key={key} page={page} request={session.request} openPeer={session.openPeer}
      initialUrl={writing && session.entryUrl ? session.entryUrl : initialUrl} entryUrl={writing ? undefined : session.entryUrl} /> }
  }

  const ids = new Set<number>()
  let budget = 16000
  function list(items: unknown, depth: number): ReactNode {
    check(Array.isArray(items) && depth < 64 && items.length <= budget)
    const nodes = items.map((item): ReactNode => {
      check(--budget >= 0)
      if (string(item)) return item
      check(map(item) && string(item.type) && validId(item.key) && !ids.has(item.key))
      ids.add(item.key)
      if (item.type === 'ChatPanel') {
        check(Array.isArray(item.children) && !item.children.length && !item.slots)
        return nativeChat(item.key, item.props, session)
      }
      check(own(properties, item.type))
      const kind = item.type as Control
      const props: Dict = { key: item.key }
      const allowed = properties[kind].split(' ')
      check(map(item.props))
      for (const [key, value] of Object.entries(item.props)) {
        check(!!key && allowed.includes(key))
        if (value == null) continue
        if (key === 'onClick' || key === 'onChange' || key === 'onClose') {
          check(validId(value))
          props[key] = key === 'onChange' ? (text: string) => session.dispatch(value, text) : () => session.dispatch(value)
        } else if (key === 'rows') {
          check(Array.isArray(value) && value.length <= budget)
          props.rows = value.map(row => {
            check(Array.isArray(row) && row.length <= 256 && (budget -= row.length) >= 0)
            return row.map(cell => list(cell, depth + 1))
          })
        } else if (key === 'columns' && kind === 'Table') {
          check(Array.isArray(value) && value.length <= 256 && value.every(string))
          props.columns = value
        } else if (key === 'options') {
          check(Array.isArray(value) && value.length <= budget && (budget -= value.length) >= 0)
          props.options = value.map(option => {
            if (string(option)) return option
            check(map(option) && string(option.value) && string(option.label))
            return { label: option.label, value: option.value }
          })
        } else if (key === 'counts') {
          check(map(value) && Object.entries(value).every(([date, n]) => /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(n)))
          props.counts = value
        } else if (key === 'disabled' || key === 'strong' || key === 'selected') {
          check(typeof value === 'boolean')
          props[key] = value
        } else if (key === 'columns' || (kind === 'Progress' && key !== 'label')) {
          check(Number.isFinite(value))
          props[key] = value
        } else {
          check(string(value))
          if (kind === 'Icon') check(['add','search','back','next','check','refresh','edit'].includes(value))
          props[key] = value
        }
      }
      if (kind === 'Input' || kind === 'Editor' || kind === 'Select') props.ack = ack
      if (item.slots !== undefined) {
        check(map(item.slots))
        for (const [key, value] of Object.entries(item.slots)) {
          check(slots[kind]?.includes(key))
          props[key] = list(value, depth + 1)
        }
      }
      const children = list(item.children, depth + 1)
      return createElement(controls[kind] as ComponentType<Dict>, props, children)
    })
    return nodes.length === 0 ? null : nodes.length === 1 ? nodes[0] : nodes
  }
  return { content: list(tree, 0), kind: 'controls' }
}
