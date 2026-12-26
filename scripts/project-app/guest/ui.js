import React from 'react'

// Properties never cross by spreading an application object. Only declared data
// is copied. JSX in slots and table cells must be reconciled to run its own hooks.
const fields = Object.fromEntries(Object.entries({
  Page: 'title subtitle', Section: 'title', Row: '', Stack: '', Grid: 'columns', Split: '',
  Stat: 'label note', Text: 'tone strong', Badge: '', Button: 'variant disabled label data-mm-label onClick',
  Input: 'value placeholder label type onChange', Editor: 'value label placeholder onChange',
  Select: 'label value options onChange', Tabs: 'value options onChange',
  ListItem: 'title subtitle selected onClick', Table: 'columns', Modal: 'title onClose',
  Icon: 'name', Notice: 'tone', Empty: '', Loading: '', Markdown: 'text',
  Progress: 'value max label', Calendar: 'month value counts onChange',
  ChatPanel: 'mode input title runId theme width actions onResult',
  Reader: 'page initialUrl', Writing: 'initialUrl',
}).map(([type, names]) => [type, names ? names.split(' ') : []]))
const slots = {
  Page: ['actions'], Section: ['actions'], Split: ['left', 'right'], ListItem: ['trailing'], Stat: ['value'],
}
const internal = new Set([':slot', ':row', ':cell'])
const element = React.createElement

function control(type) {
  const keys = fields[type]
  const names = slots[type] || []
  return props => {
    const data = {}
    for (const key of keys) if (props[key] !== undefined) data[key] = props[key]
    if (type === 'Table') {
      const rows = props.rows.map((row, i) => element(':row', { key: i },
        row.map((cell, j) => element(':cell', { key: j }, cell))))
      return element(type, data, rows)
    }
    if (!names.length) return element(type, data, props.children)
    const children = [props.children]
    for (const name of names) {
      if (props[name] != null) children.push(element(':slot', { key: name, name }, props[name]))
    }
    return element(type, data, children)
  }
}
export const ui = Object.fromEntries(Object.keys(fields).map(type => [type, control(type)]))
export function knownType(type) {
  return internal.has(type) || Object.prototype.hasOwnProperty.call(fields, type)
}

function dataValue(key, value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return value
  // These values are data only. The native projector rechecks the full schema
  // after the worker's JSON boundary, before rendering the shared chat surface.
  if (key === 'input' && value && typeof value === 'object' && !Array.isArray(value)) return value
  if (key === 'actions' && Array.isArray(value) && value.every(item => typeof item === 'string')) return value.slice()
  if (key === 'options' && Array.isArray(value)) return value.map(item => {
    if (typeof item === 'string') return item
    if (typeof item?.value !== 'string' || typeof item.label !== 'string') throw new Error('选项需要 value 和 label')
    return { value: item.value, label: item.label }
  })
  if (key === 'columns' && Array.isArray(value) && value.every(item => typeof item === 'string')) return value.slice()
  if (key === 'counts' && typeof value === 'object' && !Array.isArray(value)) {
    const counts = {}
    for (const [day, count] of Object.entries(value)) {
      if (Number.isFinite(count) && /^\d{4}-\d{2}-\d{2}$/.test(day)) counts[day] = count
    }
    return counts
  }
  throw new Error('组件属性不是可传递的数据 ' + key)
}

// Build a new event map on every commit so removal, disabling and replacement
// invalidate old handlers without losing a mounted control's stable event id.
export function projectTree(root, allocate) {
  const events = new Map()
  function children(node) {
    return node.children.filter(item => !item.hidden).map(render)
  }
  function render(node) {
    if (node.type === '#text') return node.text
    const { type, key } = node
    if (internal.has(type)) throw new Error('无效的组件插槽')
    const props = {}
    for (const name of fields[type]) {
      const value = node.props[name]
      if (value === undefined) continue
      if (name.startsWith('on')) {
        if (typeof value !== 'function') throw new Error(type + '.' + name + ' 需要回调函数')
        if (name === 'onResult') {
          // A result click for the old paragraph must not invoke the new callback
          // during the short interval before the next tree reaches the renderer.
          const { input, runId } = node.props
          const target = JSON.stringify([input?.key, runId, input?.subject?.id, input?.subject?.version])
          if (node.resultTarget !== target) delete node.eventIds[name]
          node.resultTarget = target
        }
        const id = node.eventIds[name] ??= allocate()
        props[name] = id
        if (!node.props.disabled) events.set(id, { change: name === 'onChange' || name === 'onResult', run: value })
      } else props[name] = dataValue(name, value)
    }
    const wire = { type, key, props, children: [] }
    if (type === 'Table') {
      props.rows = node.children.filter(row => !row.hidden).map(row =>
        row.children.filter(cell => !cell.hidden).map(children))
    } else for (const item of node.children) {
      if (item.hidden) continue
      if (item.type === ':slot') {
        if (!slots[type]?.includes(item.props.name)) throw new Error('无效的组件插槽')
        const target = wire.slots ??= {}
        target[item.props.name] = children(item)
      } else wire.children.push(render(item))
    }
    return wire
  }
  return { tree: children(root), events }
}
