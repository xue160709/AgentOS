import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { buildSync } from 'esbuild'
import ts from 'typescript'

// Only fixtures defined in this file run here. The production VM is QuickJS in
// a dedicated Worker; node:vm is used solely to check the browser bundle ABI.
const bundle = buildSync({
  entryPoints: [fileURLToPath(new URL('./index.js', import.meta.url))],
  bundle: true, format: 'iife', platform: 'browser', write: false, minify: true, target: 'chrome124',
  define: { 'process.env.NODE_ENV': '"production"' },
}).outputFiles[0].text

function compilerOutput(sources) {
  const factories = Object.entries(sources).map(([id, source]) => {
    const { outputText } = ts.transpileModule(source, {
      fileName: id + '.tsx',
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    })
    return JSON.stringify(id) + ':function(require,module,exports){\n' + outputText + '\n}'
  })
  return 'globalThis.startProjectApp({' + factories.join(',\n') + '})'
}

function application(t, source, modules = {}) {
  const messages = []
  const timers = new Set()
  const sandbox = {
    send: data => messages.push(JSON.parse(JSON.stringify(data))),
    setTimeout(fn, ms, ...args) {
      const handle = setTimeout(() => { timers.delete(handle); fn(...args) }, ms)
      timers.add(handle)
      return handle
    },
    clearTimeout(handle) { timers.delete(handle); clearTimeout(handle) },
    queueMicrotask, console, Intl: undefined, performance: undefined,
  }
  t.after(() => { for (const handle of timers) clearTimeout(handle) })
  const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } })
  const app = compilerOutput({ 'client/App': source, ...modules })
  vm.runInContext(bundle + '\n' + app, context, { timeout: 2500 })
  const deliver = message => vm.runInContext('globalThis.deliver(' + JSON.stringify(message) + ')', context, { timeout: 1000 })
  async function wait(predicate) {
    const end = Date.now() + 1600
    do {
      const result = messages.findLast(predicate)
      if (result) return result
      if (messages.some(message => message.failed)) break
      await new Promise(resolve => setTimeout(resolve, 2))
    } while (Date.now() < end)
    assert.fail('No matching message. Recent replies: ' + JSON.stringify(messages.slice(-3)).slice(0, 1200))
  }
  return {
    messages, deliver, wait,
    tree: async (ack = 0) => (await wait(message => message.tree && message.ack === ack)).tree,
    request: method => wait(message => message.method === method),
  }
}
function verifyNodes(nodes, keys = new Set()) {
  assert.ok(Array.isArray(nodes))
  for (const node of nodes) {
    if (typeof node === 'string') continue
    assert.match(node.type, /^[A-Z]/)
    assert.ok(Number.isSafeInteger(node.key) && node.key > 0 && !keys.has(node.key))
    keys.add(node.key)
    assert.ok(node.props && !('children' in node.props))
    for (const [key, value] of Object.entries(node.props)) {
      if (key.startsWith('on')) assert.ok(Number.isSafeInteger(value) && value > 0)
    }
    for (const slot of Object.values(node.slots ?? {})) verifyNodes(slot, keys)
    if (node.type === 'Table') for (const row of node.props.rows) for (const cell of row) verifyNodes(cell, keys)
    verifyNodes(node.children, keys)
  }
}

test('React fragments, nested local modules and hooks stay live across SDK responses and keyed moves', async t => {
  const page = application(t, `
    import React, { useEffect, useState } from 'react'
    import { Button, Page, Stack } from '@agentos/ui'
    import { project } from '@agentos/sdk'
    import { Counter } from './parts/Counter'
    import { Label } from './context'
    export default function App() {
      const [title, setTitle] = useState('loading')
      const [list, setList] = useState(['a','b'])
      useEffect(() => { project.get().then(result => setTitle(result.name)) }, [])
      return <Page title={title} actions={<Button onClick={() => setList(list.slice().reverse())}>reverse</Button>}>
        <Label.Provider value={title}><Stack>
          {list.map(id => <Counter key={id} id={id}/>)}
        </Stack></Label.Provider>
      </Page>
    }`, {
    'client/context': `import { createContext } from 'react'; export const Label = createContext('unknown')`,
    'client/parts/Counter': `
      import React, { useContext, useReducer } from 'react'
      import { Button } from '@agentos/ui'
      import { Label } from '../context'
      export function Counter({id}) {
        const label = useContext(Label)
        const [n, inc] = useReducer(n => n + 1, 0)
        return <React.Fragment><Button label={label} onClick={() => inc()}>{id}{n}</Button></React.Fragment>
      }
    `,
  })
  const [root] = await page.tree()
  verifyNodes([root])
  const [a, b] = root.children[0].children
  const reverse = root.slots.actions[0]
  const req = await page.request('project.get')
  assert.deepEqual(req.args, [])
  assert.equal(root.props.title, 'loading')
  page.deliver({ id: req.id, ok: true, value: { name: 'fixture' } })
  page.deliver({ id: req.id, ok: true, value: { name: 'stale' } })
  await page.wait(m => m.tree?.[0].props.title === 'fixture')
  page.deliver({ event: a.props.onClick, seq: 1 })
  const [updated] = await page.tree(1)
  assert.equal(updated.children[0].children[0].props.label, 'fixture')
  assert.deepEqual(updated.children[0].children[0].children, ['a','1'])
  page.deliver({ event: reverse.props.onClick, seq: 2 })
  const [moved] = await page.tree(2)
  const [second, first] = moved.children[0].children
  assert.deepEqual([second.key, first.key, first.props.onClick], [b.key, a.key, a.props.onClick])
  assert.deepEqual(first.children, ['a','1'])
  assert.equal(moved.key, root.key)
  assert.equal(moved.slots.actions[0].props.onClick, reverse.props.onClick)
})

test('slot and table cell elements reconcile their own state and send only JSON data', async t => {
  const page = application(t, `
    import { useState } from 'react'
    import { Button, Section, Split, Stat, Text, ListItem, Table, Badge } from '@agentos/ui'
    function Cell() {
      const [count,setCount] = useState(0)
      return <Button onClick={() => setCount(n => n+1)}>{count}</Button>
    }
    export default function App() {
      return <Section title="items" actions={<><Cell/><Badge>new</Badge></>}>
        <Split left={<Stat label="count" value={0}/>} right={<ListItem title="name" trailing={<Cell/>}>detail</ListItem>}/>
        <Table columns={['one','two']} rows={[[0,<Cell/>],[<><Text>foo</Text>bar</>,null]]}/>
      </Section>
    }`)
  const [section] = await page.tree()
  verifyNodes([section])
  const [split, table] = section.children
  assert.deepEqual(split.slots.left[0].slots.value, ['0'])
  assert.deepEqual(section.props, { title: 'items' })
  assert.deepEqual(table.props.rows[0][0], ['0'])
  assert.deepEqual(table.props.rows[1][1], [])
  assert.equal(table.props.rows[1][0][1], 'bar')
  const button = table.props.rows[0][1][0]
  page.deliver({ event: button.props.onClick, seq: 1 })
  const [updated] = await page.tree(1)
  assert.deepEqual(updated.children[1].props.rows[0][1][0].children, ['1'])
  assert.deepEqual(updated.slots.actions[0].children, ['0'])
  assert.equal(updated.children[1].props.rows[0][1][0].key, button.key)
  page.deliver({ event: split.slots.right[0].slots.trailing[0].props.onClick, seq: 2 })
  const [final] = await page.tree(2)
  assert.deepEqual(final.children[0].slots.right[0].slots.trailing[0].children, ['1'])
  verifyNodes([final])
})

test('controlled inputs acknowledge rejected edits, discard replay and detach old handlers', async t => {
  const app = application(t, `
    import {useState} from 'react'
    import { Input, Button, Modal, Text, Editor } from '@agentos/ui'
    export default function App() {
      const [value, setValue] = useState('')
      const [open, setOpen] = useState(true)
      return <>
        <Input value={value} label="name" onChange={s => { if(s!=='no') setValue(s.trim()) }}/>
        <Button onClick={() => setValue(value+'!')}>more</Button>
        <Button disabled onClick={() => setValue('wrong')}>disabled</Button>
        {open && <Modal title="Edit" onClose={() => setOpen(false)}><Editor label="editor" value={value} onChange={setValue}/></Modal>}
      </>
    }`)
  const [input, more, disabled, modal] = await app.tree()
  app.deliver({ event: input.props.onChange, value: ' a ', seq: 1 })
  app.deliver({ event: input.props.onChange, value: ' abc ', seq: 2 })
  const [edited] = await app.tree(2)
  assert.equal(edited.props.value, 'abc')
  assert.equal(edited.key, input.key)
  assert.equal(edited.props.onChange, input.props.onChange)
  app.deliver({ event: input.props.onChange, value: 'old', seq: 1 })
  app.deliver({ event: input.props.onChange, value: 'no', seq: 3 })
  assert.equal((await app.tree(3))[0].props.value, 'abc')
  app.deliver({ event: more.props.onClick, seq: 4 })
  assert.equal((await app.tree(4))[0].props.value, 'abc!')
  app.deliver({ event: disabled.props.onClick, seq: 5 })
  assert.equal((await app.tree(5))[0].props.value, 'abc!')
  app.deliver({ event: modal.props.onClose, seq: 6 })
  assert.equal((await app.tree(6)).length, 3)
  app.deliver({ event: modal.children[0].props.onChange, value: 'gone', seq: 7 })
  assert.equal((await app.tree(7))[0].props.value, 'abc!')
})

test('SDK resolves replies by id and hides the trusted native page methods', async t => {
  const app = application(t, `
    import { useEffect, useState } from 'react'
    import { Text, Notice, Loading, Button } from '@agentos/ui'
    import * as sdk from '@agentos/sdk'
    export default function App() {
      const [out, setOut] = useState('')
      const [error, setError] = useState('')
      useEffect(() => {
        Promise.all([sdk.files.readText('folder','a.md'),sdk.storage.get('b')]).then(values => setOut(values.join('/')))
      }, [])
      const save = async () => {
        try { await sdk.storage.set('b',{out}) }
        catch (error) { setError(error.message) }
      }
      return <>
        <Text>{Object.keys(sdk).filter(key => key !== 'default').sort().join(' ')}</Text>
        {out ? <Button onClick={save}>{out}</Button> : <Loading/>}
        {error && <Notice tone="danger">{error}</Notice>}
      </>
    }`)
  const [services] = await app.tree()
  assert.deepEqual(services.children, ['agent database files project server storage tasks'])
  const a = await app.request('files.readText')
  const b = await app.request('storage.get')
  assert.notEqual(a.id, b.id)
  assert.deepEqual(a.args, ['folder','a.md'])
  app.deliver({ id: b.id, ok: true, value: 'B' })
  app.deliver({ id: 999, ok: true, value: 'ignored' })
  app.deliver({ id: a.id, ok: true, value: 'A' })
  const result = await app.wait(m => m.tree?.[1]?.type === 'Button')
  assert.deepEqual(result.tree[1].children, ['A/B'])
  app.deliver({ event: result.tree[1].props.onClick, seq: 1 })
  const save = await app.request('storage.set')
  assert.deepEqual(save.args, ['b', { out: 'A/B' }])
  app.deliver({ id: save.id, ok: false, message: 'permission denied' })
  const error = await app.wait(m => m.tree?.[2]?.type === 'Notice')
  assert.deepEqual(error.tree[2].children, ['permission denied'])
  assert.equal(error.ack, 1)
})

test('every catalog control has a guest implementation, including the two native page roots', async t => {
  const source = readFileSync(new URL('../../../src/project-app/catalog.ts', import.meta.url), 'utf8')
  const expected = [...source.matchAll(/export const (\w+): ComponentType/g)].map(match => match[1]).sort()
  const page = application(t, `
    import * as kit from '@agentos/ui'
    export default function App() {
      return <>
        <kit.Text>{Object.keys(kit).filter(k => k!=='default').sort().join(' ')}</kit.Text>
        <kit.Reader page="reports" initialUrl="inside"/>
        <kit.Writing/>
        <kit.Calendar month="2026-12" counts={{'2026-12-21':3}} value="" onChange={() => {}}/>
        <kit.Select label="Type" options={['alpha',{label:'beta',value:'b'}]} value="b" onChange={() => {}}/>
      </>
    }`)
  const nodes = await page.tree()
  verifyNodes(nodes)
  assert.deepEqual(nodes[0].children, [expected.join(' ')])
  assert.deepEqual(nodes[1].props, { page:'reports', initialUrl:'inside' })
  assert.equal(nodes[2].type, 'Writing')
  assert.deepEqual(nodes[3].props.counts, { '2026-12-21': 3 })
  assert.deepEqual(nodes[4].props.options, ['alpha',{label:'beta',value:'b'}])
})

test('invalid modules and unhandled render, event and effect errors produce one bounded failure', async t => {
  for (const source of [
    `import {X} from '../../elsewhere'; export default function App() {return <X/>}`,
    `import {X} from 'unavailable'; export default function App() {return <X/>}`,
    `export default function App() {throw Error('x'.repeat(2000))}`,
    `import {useEffect} from 'react'; export default function App() {useEffect(() => {throw Error('effect')}, []);return null}`,
  ]) {
    const app = application(t, source)
    const error = await app.wait(m => m.failed)
    assert.ok(error.failed.length > 0 && error.failed.length <= 500)
    assert.equal(app.messages.filter(m => m.failed).length, 1)
  }
  const app = application(t, `
    import {Button} from '@agentos/ui'
    export default function App() {return <Button onClick={async () => {throw Error('click')}}>try</Button>}
  `)
  app.deliver({ event: (await app.tree())[0].props.onClick, seq: 1 })
  assert.match((await app.wait(m => m.failed)).failed, /click/)
})

// This bundle is the trusted host projection only. It receives deserialized data,
// never module factories. No browser, actual page component or local project runs.
function loadProjector() {
  const host = buildSync({
    entryPoints: [fileURLToPath(new URL('../../../src/project-app/NativeTree.tsx', import.meta.url))],
    bundle: true, format: 'cjs', platform: 'node', write: false, jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'dompurify', 'marked', '../../integrations/intelligent-pages/kit'],
    loader: { '.css': 'empty' },
  }).outputFiles[0].text
  const module = { exports: {} }
  Function('module', 'exports', 'require', host)(module, module.exports, createRequire(import.meta.url))
  return module.exports.renderProject
}

test('production native projector consumes guest trees and sends only event ids and text back', async t => {
  const renderProject = loadProjector()
  const app = application(t, `
    import {useState} from 'react'
    import {Page, Button, Icon, Table, Input, Badge} from '@agentos/ui'
    export default function App() {
      const [name, setName] = useState('original')
      return <Page title={name} actions={<Button data-mm-label="reset" onClick={() => setName('reset')}><Icon name="check"/></Button>}>
        <Table columns={['Name','Result']} rows={[[<Input label="name" value={name} onChange={setName}/>,<Badge>{name}</Badge>]]}/>
      </Page>
    }`)
  let seq = 0
  const sent = []
  const session = {
    permissions: [], request: () => assert.fail('unexpected request'),
    dispatch(event, value) {
      sent.push({ event, value })
      app.deliver({ event, value, seq: ++seq })
      return seq
    },
  }
  const host = renderProject(await app.tree(), 0, session)
  assert.equal(host.kind, 'controls')
  const { actions, children } = host.content.props
  assert.equal(actions.props['data-mm-label'], 'reset')
  assert.equal(actions.props.children.props.name, 'check')
  assert.equal(children.props.rows[0][0].props.onChange('立刻更新'), 1)
  const edited = renderProject(await app.tree(1), 1, session)
  assert.equal(edited.content.props.title, '立刻更新')
  assert.equal(edited.content.props.children.props.rows[0][0].props.ack, 1)
  edited.content.props.actions.props.onClick({ synthetic: true })
  const reset = renderProject(await app.tree(2), 2, session)
  assert.equal(reset.content.props.title, 'reset')
  assert.equal(sent[1].value, undefined)
  assert.ok(sent.every(item => Number.isSafeInteger(item.event)))
  for (const [component, permission, kind] of [['<Writing/>','writing','writing'], ['<Reader page="calendar"/>','reading','calendar']]) {
    const native = application(t, `import { Reader, Writing } from '@agentos/ui';export default function App(){return ${component}}`)
    const tree = await native.tree()
    assert.throws(() => renderProject(tree, 0, session))
    assert.equal(renderProject(tree, 0, { ...session, permissions: [permission] }).kind, kind)
  }
})

test('optional SDK arguments remain omitted in JSON and explicit database null is preserved', async t => {
  const app = application(t, `
    import { useEffect } from 'react'
    import { files, database, tasks, server } from '@agentos/sdk'
    export default function App() {
      useEffect(() => {
        files.list('f', undefined)
        files.writeText('f','article.md','text',undefined)
        tasks.run('test', undefined)
        server.call('test', undefined)
        database.updateCell('f','x.db','items',5,'note',null,null)
      }, [])
      return null
    }`)
  assert.deepEqual((await app.request('files.list')).args, ['f'])
  assert.deepEqual((await app.request('files.writeText')).args, ['f', 'article.md', 'text'])
  assert.deepEqual((await app.request('tasks.run')).args, ['test'])
  assert.deepEqual((await app.request('server.call')).args, ['test'])
  assert.deepEqual((await app.request('database.updateCell')).args, ['f', 'x.db', 'items', 5, 'note', null, null])
})

test('async effects, layout state, transitions and cleanup use the mounted React lifecycle', async t => {
  const app = application(t, `
    import { useId, useEffect, useLayoutEffect, useState, useTransition } from 'react'
    import { Button, Text } from '@agentos/ui'
    import { storage } from '@agentos/sdk'
    function Part(){
      const id = useId()
      const [label, setLabel] = useState('')
      useLayoutEffect(() => setLabel('mounted'), [])
      useEffect(() => () => { storage.set('cleaned', id) }, [id])
      return <Text>{label}{id}</Text>
    }
    export default function App() {
      const [visible, setVisible] = useState(true)
      const [pending, start] = useTransition()
      return <>
        <Button onClick={() => start(() => setVisible(false))}>{pending ? 'pending' : 'idle'}</Button>
        {visible && <Part/>}
      </>
    }`)
  const view = await app.wait(m => m.tree?.[1]?.children[0] === 'mounted')
  const id = view.tree[1].children[1]
  app.deliver({ event: view.tree[0].props.onClick, seq: 1 })
  const final = await app.wait(m => m.tree?.length === 1 && m.tree[0].children[0] === 'idle')
  assert.equal(final.ack, 1)
  assert.deepEqual((await app.request('storage.set')).args, ['cleaned', id])
})

test('ChatPanel roundtrips a typed request and explicit result only, with separate agent permission', async t => {
  const app = application(t, `
    import {useState} from 'react'
    import {ChatPanel, Page} from '@agentos/ui'
    export default function App() {
      const [title, setTitle] = useState('new')
      return <Page title={title}><ChatPanel mode="inline" title="核查" width={380} theme="dark" actions={['open','use']}
        input={{kind:'bot',key:'check',text:'Verify',subject:{id:'row-1',version:'v1'}}} onResult={setTitle} /></Page>
    }`)
  const tree = await app.tree()
  const render = loadProjector()
  const calls = []
  const session = { permissions: ['agent'], locale: 'en', dispatch: (event, value) => app.deliver({event, value, seq:1}),
    request: async (...args) => { calls.push(args); return [] } }
  assert.throws(() => render(tree, 0, {...session, permissions: []}))
  const panel = render(tree, 0, session).content.props.children
  assert.deepEqual(panel.props.input.subject, {id:'row-1',version:'v1'})
  assert.deepEqual(panel.props.actions, ['open','use'])
  assert.equal(panel.props.locale,'en')
  assert.equal(panel.props.mode, 'inline')
  assert.equal(panel.props.width, 380)
  assert.equal(panel.props.theme, 'dark')
  assert.equal(calls.length, 0)
  await panel.props.agent.list()
  assert.deepEqual(calls, [['agent.list', []]])
  await panel.props.agent.retry('failed','attempt',panel.props.input)
  await panel.props.agent.retry('followup','attempt2')
  assert.deepEqual(calls.slice(1), [
    ['agent.retry',['failed','attempt',panel.props.input]], ['agent.retry',['followup','attempt2']],
  ])
  panel.props.onResult('only the selected reply')
  assert.equal((await app.tree(1))[0].props.title, 'only the selected reply')
  const wire = tree[0].children[0]
  for (const patch of [{style:'position:fixed'}, {mode:'unknown'}, {width:-30}, {actions:['desktop']},
    {onResult:'1'}, {input:{...wire.props.input, subject:{id:'x'}}}, {input:{...wire.props.input,projectId:'other'}},
    {input:{...wire.props.input,tools:'yes'}}, {input:{...wire.props.input,candidates:[{}]}}]) {
    assert.throws(() => render([{...wire, props:{...wire.props, ...patch}}], 0, session))
  }
  assert.throws(() => render([{ ...wire, children:['bad'] }], 0, session))
})

test('a queued result cannot be applied to a newly selected item in the QuickJS guest', async t => {
  const app = application(t, `
    import {useState} from 'react'
    import {ChatPanel, Button, Page} from '@agentos/ui'
    export default function App() {
      const [title, setTitle] = useState('unchanged')
      const [id, setId] = useState('one')
      return <Page title={title}>
        <ChatPanel mode="inline" input={{kind:'model', key:'check', text:'Verify', subject:{id,version:'v1'}}}
          onResult={text=>setTitle(id + ':' + text)}/>
        <Button onClick={()=>setId('two')}>Next</Button>
      </Page>
    }`)
  const [panel, button] = (await app.tree())[0].children
  app.deliver({event:button.props.onClick,seq:1})
  const current = (await app.tree(1))[0].children[0]
  assert.notEqual(current.props.onResult,panel.props.onResult)
  app.deliver({event:panel.props.onResult,value:'late result',seq:2})
  assert.equal((await app.tree(2))[0].props.title,'unchanged')
  app.deliver({event:current.props.onResult,value:'current result',seq:3})
  assert.equal((await app.tree(3))[0].props.title,'two:current result')
})
