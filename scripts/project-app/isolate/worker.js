// One dedicated Web Worker and one QuickJS heap per mounted project. Neither
// the app nor its reconciler is run by the browser's JavaScript evaluator.
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import release from '@jitl/quickjs-singlefile-browser-release-sync'

const MiB = 1024 * 1024
const heapBytes = 64 * MiB
const maxMessageBytes = 12 * MiB
const maxTimers = 128
const maxJobs = 8192
const maxMessages = 256
// A succession of fast timers must not bypass the per-callback output limit.
const burstMessages = maxMessages * 2
const burstBytes = heapBytes
const timeoutMessage = '项目界面执行超时，已停止。'
const encoder = new TextEncoder()
const size = text => text.length > maxMessageBytes ? text.length : encoder.encode(text).length

// All callback references, user objects, Promise chains and JSON serialization
// stay inside QuickJS. The four native functions are captured, never exported.
const bootstrap = String.raw`
(function(emit, schedule, cancel, crash) {
  'use strict'
  const parse = JSON.parse, stringify = JSON.stringify
  const resolve = Promise.resolve.bind(Promise)
  const then = Function.call.bind(Promise.prototype.then)
  const timers = new Map()
  const put = timers.set.bind(timers)
  const take = timers.get.bind(timers)
  const remove = timers.delete.bind(timers)
  const noop = () => {}
  function report(error) {
    try { crash(String(error && error.message || error)) }
    catch { crash('项目界面异步执行失败。') }
  }
  function observe(result) {
    if (result && typeof result.then === 'function') then(resolve(result), noop, report)
  }
  function send(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('send expects an object')
    emit(stringify(value))
  }
  function timer(repeat, fn, delay, ...args) {
    if (typeof fn !== 'function') throw new TypeError('timer expects a function')
    const id = schedule(Number(delay) || 0, repeat ? 1 : 0)
    put(id, {fn, args, repeat})
    return id
  }
  function clear(id) {
    if (remove(id)) cancel(id)
  }
  function microtask(fn) {
    if (typeof fn !== 'function') throw new TypeError('queueMicrotask expects a function')
    then(then(resolve(), fn), noop, report)
  }
  const console = Object.freeze({
    log:noop, info:noop, warn:noop, error:noop, debug:noop, trace:noop, assert:noop,
    group:noop, groupCollapsed:noop, groupEnd:noop, table:noop, dir:noop, clear:noop, time:noop, timeEnd:noop,
  })
  Object.defineProperties(globalThis, {
    send:{value:send}, console:{value:console}, queueMicrotask:{value:microtask},
    setTimeout:{value:timer.bind(null, false)}, clearTimeout:{value:clear},
    setInterval:{value:timer.bind(null, true)}, clearInterval:{value:clear},
  })
  return function dispatch(id, value) {
    if (id < 0) return observe(value)
    if (id === 0) return observe(globalThis.deliver(parse(value)))
    const task = take(id)
    if (task) {
      if (!task.repeat) remove(id)
      const fn = task.fn
      observe(fn(...task.args))
    }
  }
})
`

let started = false, stopped = false, ready = false
let runtime, vm, dispatch
let deadline = 0, fatal = '', timerSerial = 0, count = 0, bytes = 0
let windowEnd = 0, windowCount = 0, windowBytes = 0
const timers = new Map()
const queue = []
let queuedBytes = 0

function fail(error) {
  if (stopped) return
  stopped = true
  for (const handle of timers.values()) clearTimeout(handle)
  timers.clear()
  queue.length = 0
  const message = fatal || error?.message || '项目界面未能启动。'
  self.postMessage({ failed: String(message).slice(0, 500) })
  // A terminal error can leave pending jobs and handles in the WASM heap.
  // Closing this dedicated worker discards the entire instance.
  self.close()
}

function interrupted() {
  if (!fatal && performance.now() >= deadline) fatal = timeoutMessage
  return !!fatal
}

function unwrap(result) {
  if (!result.error) return result.value
  const error = result.error
  let message = '项目界面执行失败。'
  try {
    if (vm.typeof(error) === 'string') message = vm.getString(error)
    else if (vm.typeof(error) === 'object' && !vm.eq(error, vm.null)) {
      const detail = vm.getProp(error, 'message')
      try { if (vm.typeof(detail) === 'string') message = vm.getString(detail) }
      finally { detail.dispose() }
    }
  } finally { error.dispose() }
  throw new Error(message)
}

function run(action, budget = 1000) {
  if (stopped) return
  count = bytes = 0
  const now = performance.now()
  deadline = now + budget
  if (now >= windowEnd) {
    windowEnd = now + 1000
    windowCount = windowBytes = 0
  }
  try {
    action()
    let jobs = 0
    while (!interrupted() && runtime.hasPendingJob()) {
      const processed = unwrap(runtime.executePendingJobs(64))
      jobs += processed
      if (!processed || jobs > maxJobs) throw new Error('项目界面异步任务过多，已停止。')
    }
    if (interrupted()) fail()
  } catch (error) { fail(error) }
}

function fire(id, value) {
  const key = vm.newNumber(id)
  try { unwrap(vm.callFunction(dispatch, vm.undefined, key, value)).dispose() }
  finally { key.dispose() }
}

function receive(text) {
  run(() => {
    const value = vm.newString(text)
    try { fire(0, value) } finally { value.dispose() }
  })
}

function emit(wire) {
  if (interrupted()) return
  if (vm.typeof(wire) !== 'string') { fatal = '无效的界面消息。'; return }
  const json = vm.getString(wire)
  const length = size(json)
  bytes += length
  windowBytes += length
  if (++count > maxMessages || bytes > maxMessageBytes || ++windowCount > burstMessages || windowBytes > burstBytes) {
    fatal = '项目界面输出超过限制。'
    return
  }
  try {
    const value = JSON.parse(json)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    if (typeof value.failed === 'string') { fatal = value.failed.slice(0, 500) || '项目界面运行失败。'; return }
    self.postMessage(value)
  } catch { fatal = '无法处理界面消息。' }
}

function schedule(delay, repeat) {
  if (timers.size >= maxTimers) { fatal = '项目界面定时器过多。'; return }
  const id = ++timerSerial
  const interval = vm.getNumber(repeat) === 1
  const ms = Math.min(2147483647, Math.max(interval ? 16 : 1, vm.getNumber(delay)))
  const tick = () => {
    if (!timers.has(id)) return
    if (!interval) timers.delete(id)
    run(() => fire(id, vm.undefined))
  }
  timers.set(id, interval ? setInterval(tick, ms) : setTimeout(tick, ms))
  return vm.newNumber(id)
}

function cancel(value) {
  const id = vm.getNumber(value)
  if (timers.has(id)) {
    clearTimeout(timers.get(id))
    timers.delete(id)
  }
}

async function initialize(source) {
  const module = await newQuickJSWASMModuleFromVariant(release)
  if (stopped) return
  runtime = module.newRuntime()
  runtime.setMemoryLimit(heapBytes)
  runtime.setMaxStackSize(512 * 1024)
  runtime.removeModuleLoader()
  vm = runtime.newContext()
  runtime.setInterruptHandler(interrupted)
  run(() => {
    const factory = unwrap(vm.evalCode(bootstrap, 'agentos.js'))
    const bindings = [
      vm.newFunction('emit', emit), vm.newFunction('schedule', schedule), vm.newFunction('cancel', cancel),
      vm.newFunction('crash', reason => { fatal = vm.getString(reason).slice(0, 500) || '异步执行失败。' }),
    ]
    try { dispatch = unwrap(vm.callFunction(factory, vm.undefined, ...bindings)) }
    finally {
      for (const fn of bindings) fn.dispose()
      factory.dispose()
    }
    const value = unwrap(vm.evalCode(source, 'project-app.js', { type: 'global' }))
    try { fire(-1, value) } finally { value.dispose() }
  }, 3000)
  ready = true
  for (const text of queue.splice(0)) receive(text)
}

self.onmessage = ({ data }) => {
  if (stopped) return
  try {
    if (!started) {
      if (!data || typeof data.init !== 'string' || !data.init || size(data.init) > maxMessageBytes) {
        throw new Error('项目界面启动代码无效或过大。')
      }
      started = true
      void initialize(data.init).catch(fail)
      return
    }
    if (!data || typeof data !== 'object' || 'init' in data) throw new Error('项目界面不能重复初始化。')
    const event = Number.isSafeInteger(data.event) && Number.isSafeInteger(data.seq)
    const reply = Number.isSafeInteger(data.id) && typeof data.ok === 'boolean'
    if (!event && !reply) throw new Error('无效的界面事件。')
    const text = JSON.stringify(data)
    const length = size(text)
    if (length > maxMessageBytes) throw new Error('界面事件超过大小限制。')
    if (ready) return receive(text)
    queuedBytes += length
    if (queue.length >= maxMessages || queuedBytes > maxMessageBytes) throw new Error('界面启动时待处理事件过多。')
    queue.push(text)
  } catch (error) { fail(error) }
}
self.onmessageerror = () => fail(new Error('无法读取界面消息。'))
