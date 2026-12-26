import assert from 'node:assert/strict'
import { on } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { build } from 'esbuild'
import ts from 'typescript'

async function bundle(path) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
    platform: 'browser', format: 'iife', bundle: true, target: 'chrome124', minify: true, write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  return result.outputFiles[0].text
}

const folder = await mkdtemp(join(tmpdir(), 'project-app-isolate-'))
after(() => rm(folder, { recursive: true, force: true }))
const runner = join(folder, 'runner.mjs')
// Use a fresh worker per test. Only the browser Worker transport is simulated.
// The actual browser-targeted QuickJS WASM and reconciler bundles run unmodified.
await writeFile(runner, `
  import { parentPort } from 'node:worker_threads'
  globalThis.self = globalThis
  globalThis.location = new URL(import.meta.url)
  globalThis.postMessage = message => parentPort.postMessage(message)
  globalThis.close = () => parentPort.close()
  ;${await bundle('./worker.js')}
  parentPort.on('message', data => self.onmessage({ data }))
`)

function run(t, init) {
  const worker = new Worker(runner)
  const messages = on(worker, 'message', { close: ['exit'] })
  t.after(async () => {
    await messages.return()
    await worker.terminate()
  })
  const post = data => worker.postMessage(data)
  const read = async () => {
    const next = await messages.next()
    assert.ok(!next.done, 'Worker terminated without sending a response')
    return next.value[0]
  }
  post({ init })
  return { post, read, closed: async () => assert.equal((await messages.next()).done, true) }
}

const limit = { timeout: 15000 }
test('QuickJS sees only data, with no browser, Node or network bindings', limit, async t => {
  const { read, post } = run(t, `
    const names = ['global', 'document', 'window', 'self', 'fetch', 'WebSocket', 'XMLHttpRequest',
      'navigator', 'location', 'importScripts', 'postMessage', 'Worker', 'WebAssembly',
      'process', 'require', 'module', 'Buffer', 'Deno', 'Bun']
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'send')
    console.log('guest')
    send({ visible: names.filter(name => name in globalThis), writable: descriptor.writable,
      configurable: descriptor.configurable, date: typeof Date.now() })
    Promise.resolve().then(() => send({ promise: true }))
    queueMicrotask(() => send({ microtask: true }))
    globalThis.deliver = async message => { await Promise.resolve(); send({ echo: message }) }
  `)
  const reply = { id: 1, ok: true, value: { name: '自测 🙂', list: [1, null, true] } }
  const event = { event: 2, seq: 1, value: '一行\n下一行 "test" ' }
  post(reply)
  post(event)
  assert.deepEqual(await read(), { visible: [], writable: false, configurable: false, date: 'number' })
  assert.deepEqual(await read(), { promise: true })
  assert.deepEqual(await read(), { microtask: true })
  assert.deepEqual(await read(), { echo: reply })
  assert.deepEqual(await read(), { echo: event })
})

test('timers keep their callback arguments in QuickJS and can cancel one another', limit, async t => {
  const { read } = run(t, `
    clearTimeout(setTimeout(() => send({ bad: true }), 1))
    let count = 0
    const interval = setInterval((value) => {
      if (++count === 2) {
        clearInterval(interval)
        setTimeout(async (arg) => {
          await Promise.resolve()
          send({ count, arg })
        }, 40, value)
      }
    }, 4, { key: '参数' })
  `)
  assert.deepEqual(await read(), { count: 2, arg: { key: '参数' } })
})

test('a worker accepts only a single initialization', limit, async t => {
  const { post, read } = run(t, 'send({ ready: true })')
  assert.deepEqual(await read(), { ready: true })
  post({ init: 'send({ again: true })' })
  assert.match((await read()).failed, /重复初始化/)
})

test('QuickJS cannot resolve host modules even through dynamic import', limit, async t => {
  const { read } = run(t, 'import("node:path").then(() => send({ loaded: true }), () => send({ loaded: false }))')
  assert.deepEqual(await read(), { loaded: false })
})

for (const [title, source, match] of [
  ['synchronous exception', 'throw new Error("init failure")', /init failure/],
  ['null exception', 'throw null', /执行失败/],
  ['rejected startup', 'Promise.reject(new Error("async failure"))', /async failure/],
  ['failed microtask', 'queueMicrotask(() => {throw new Error("job failure")})', /job failure/],
  ['failed timer', 'setTimeout(() => {throw new Error("timer failure")})', /timer failure/],
  ['guest failure', 'send({failed:"render failure"}); send({invalid:true})', /render failure/],
  ['invalid message', 'send({toJSON: () => null})', /消息/],
  ['large output', 'send({text:"x".repeat(13 * 1024 * 1024)})', /输出超过限制/],
  ['timer limit', 'for (let i=0;i<129;i++) setInterval(()=>{}, 1000)', /定时器/],
  ['job limit', 'function loop(){Promise.resolve().then(loop)} loop()', /异步任务过多|超时/],
  ['heap limit', 'new ArrayBuffer(256 * 1024 * 1024)', /memory|allocation|内存/i],
]) {
  test(title + ' produces a terminal failure', limit, async t => {
    const { read, closed } = run(t, source)
    assert.match((await read()).failed, match)
    await closed()
  })
}

test('multiple timers cannot bypass the output budget', limit, async t => {
  const { read, closed } = run(t, 'setInterval(() => { for(let n=0;n<200;n++) send({n}) }, 1)')
  let sent = 0
  while (true) {
    const message = await read()
    if (message.failed) {
      assert.match(message.failed, /输出超过限制/)
      break
    }
    assert.ok(++sent <= 512)
  }
  await closed()
})

test('an asynchronous exception in deliver is reported and stops the worker', limit, async t => {
  const { post, read, closed } = run(t, 'globalThis.deliver = async () => { throw new Error("event failure") }')
  post({ event: 1, seq: 1 })
  assert.match((await read()).failed, /event failure/)
  await closed()
})

test('an infinite event handler is interrupted', limit, async t => {
  const { post, read } = run(t, 'globalThis.deliver = () => { while (true) {} }')
  post({ event: 3, seq: 1 })
  assert.match((await read()).failed, /超时/)
})

test('production TSX renders, calls the SDK and handles a click inside QuickJS', limit, async t => {
  const guest = await bundle('../guest/index.js')
  const { outputText } = ts.transpileModule(`
    import { useState, useEffect } from 'react'
    import { Page, Button } from '@agentos/ui'
    import { project } from '@agentos/sdk'
    export default function App() {
      const [name, setName] = useState<string>('载入中')
      const [count, setCount] = useState<number>(0)
      useEffect(() => { project.get().then(info => setName(info.name)) }, [])
      return <Page title={name}>
        <Button onClick={() => setCount(n => n + 1)}>{count}</Button>
      </Page>
    }
  `, {
    fileName: 'client/App.tsx',
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  })
  const { post, read } = run(t, guest + `
    ;globalThis.startProjectApp({ 'client/App': function(require, module, exports) {
      ${outputText}
    } })
  `)
  let tree, request
  while (!tree || !request) {
    const msg = await read()
    assert.equal(msg.failed, undefined)
    if (msg.tree) tree = msg.tree
    else request = msg
  }
  assert.equal(tree[0].props.title, '载入中')
  assert.equal(request.method, 'project.get')
  post({ id: request.id, ok: true, value: { name: '隔离样例' } })
  const loaded = await read()
  assert.equal(loaded.failed, undefined)
  assert.equal(loaded.tree[0].props.title, '隔离样例')
  const button = loaded.tree[0].children[0]
  assert.deepEqual(button.children, ['0'])
  post({ event: button.props.onClick, seq: 1 })
  const clicked = await read()
  assert.equal(clicked.failed, undefined)
  assert.equal(clicked.ack, 1)
  assert.deepEqual(clicked.tree[0].children[0].children, ['1'])
})

test('production QuickJS projects a ChatPanel and receives only the adopted string', limit, async t => {
  const guest = await bundle('../guest/index.js')
  const { post, read } = run(t, guest + `
    ;globalThis.startProjectApp({ 'client/App': function(require, module, exports) {
      const { ChatPanel, Page } = require('@agentos/ui')
      const { createElement, useState } = require('react')
      exports.default = () => {
        const [title, setTitle] = useState('待核查')
        return createElement(Page, {title}, createElement(ChatPanel, {
          mode:'inline', actions:['use','open'],
          input:{kind:'model',key:'check',text:'核查数字',subject:{id:'paragraph',version:'v1'}},
          onResult:text=>setTitle(text),
        }))
      }
    } })
  `)
  const first = await read()
  assert.equal(first.failed, undefined)
  const panel = first.tree[0].children[0]
  assert.equal(panel.type, 'ChatPanel')
  assert.deepEqual(panel.props.input.subject, {id:'paragraph',version:'v1'})
  assert.deepEqual(panel.props.actions, ['use','open'])
  assert.ok(Number.isSafeInteger(panel.props.onResult))
  post({ event: panel.props.onResult, seq: 1, value: { text:'拒绝对象' } })
  assert.equal((await read()).tree[0].props.title, '待核查')
  post({ event: panel.props.onResult, seq: 2, value: '降幅为 32%。' })
  const click = await read()
  assert.equal(click.ack, 2)
  assert.equal(click.tree[0].props.title, '降幅为 32%。')
})
