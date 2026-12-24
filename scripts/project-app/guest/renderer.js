import React from 'react'
import Reconciler from 'react-reconciler'
import { ConcurrentRoot, DefaultEventPriority, NoEventPriority } from 'react-reconciler/constants'
import { knownType, projectTree } from './ui.js'

const noop = () => {}
const no = () => false
const nothing = () => null
const hostContext = {}

// React moves mounted children using append/insert as well as creating them.
// Preserve object identity through a move so input focus and event ids survive.
function remove(parent, child) {
  const index = parent.children.indexOf(child)
  if (index !== -1) parent.children.splice(index, 1)
}
function append(parent, child) {
  remove(parent, child)
  parent.children.push(child)
}
function insert(parent, child, before) {
  if (child === before) return
  remove(parent, child)
  const index = parent.children.indexOf(before)
  if (index < 0) throw new Error('组件顺序异常')
  parent.children.splice(index, 0, child)
}
function hide(node) { node.hidden = true }
function show(node) { node.hidden = false }

export function mount(App, publish, fail) {
  let priority = NoEventPriority
  let serial = 0
  const allocate = () => ++serial
  const root = { children: [] }
  let tree
  let handlers = new Map()
  let ack = 0
  let scheduled = false
  function emit() {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      if (tree) publish({ tree, ack })
    })
  }
  function commit() {
    try {
      const next = projectTree(root, allocate)
      tree = next.tree
      handlers = next.events
      emit()
    } catch (error) { fail(error) }
  }

  const renderer = Reconciler({
    rendererVersion: React.version,
    rendererPackageName: 'agentos-project-app',
    isPrimaryRenderer: true,
    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: false,
    supportsMicrotasks: true,
    scheduleMicrotask: queueMicrotask,
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,
    noTimeout: -1,
    getRootHostContext: () => hostContext,
    getChildHostContext: () => hostContext,
    getPublicInstance: nothing,
    getInstanceFromNode: nothing,
    shouldSetTextContent: no,
    createInstance(type, props) {
      if (!knownType(type)) throw new Error('不支持的项目组件 ' + type)
      return { type, key: allocate(), props, eventIds: {}, children: [] }
    },
    createTextInstance: text => ({ type: '#text', text }),
    prepareForCommit: nothing,
    resetAfterCommit: commit,
    finalizeInitialChildren: no,
    appendInitialChild: (parent, child) => { parent.children.push(child) },
    appendChild: append,
    appendChildToContainer: append,
    insertBefore: insert,
    insertInContainerBefore: insert,
    removeChild: remove,
    removeChildFromContainer: remove,
    clearContainer: container => { container.children.length = 0 },
    commitUpdate: (node, _type, _before, after) => { node.props = after },
    commitTextUpdate: (node, _before, after) => { node.text = after },
    commitMount: noop,
    resetTextContent: noop,
    detachDeletedInstance: noop,
    hideInstance: hide,
    hideTextInstance: hide,
    unhideInstance: show,
    unhideTextInstance: show,
    preparePortalMount: noop,
    getCurrentUpdatePriority: () => priority,
    setCurrentUpdatePriority: value => { priority = value },
    resolveUpdatePriority: () => priority || DefaultEventPriority,
    resolveEventType: nothing,
    resolveEventTimeStamp: () => -1,
    trackSchedulerEvent: noop,
    shouldAttemptEagerTransition: no,
    maySuspendCommit: no,
    maySuspendCommitOnUpdate: no,
    maySuspendCommitInSyncRender: no,
    preloadInstance: () => true,
    startSuspendingCommit: noop,
    suspendInstance: noop,
    waitForCommitToBeReady: nothing,
    getSuspendedCommitReason: nothing,
    NotPendingTransition: null,
    HostTransitionContext: React.createContext(null),
    resetFormInstance: noop,
  })
  const container = renderer.createContainer(root, ConcurrentRoot, null, false, null, 'app-', fail, noop, noop, null)
  renderer.updateContainerSync(React.createElement(App), container, null, null)
  renderer.flushSyncWork()

  return ({ event, value, seq }) => {
    if (seq !== undefined) {
      if (!Number.isSafeInteger(seq) || seq <= ack) return
      ack = seq
    }
    const handler = handlers.get(event)
    if (handler && (!handler.change || typeof value === 'string')) {
      const { run, change } = handler
      renderer.flushSyncFromReconciler(() => {
        const result = change ? run(value) : run()
        if (result && typeof result.then === 'function') Promise.resolve(result).catch(fail)
      })
    }
    // A controlled input may intentionally reject or normalize a change.
    // Acknowledge that input even if React bailed out of the state update.
    if (seq !== undefined) emit()
  }
}
