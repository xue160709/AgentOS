// Isolated browser checks for SDK contracts the desktop app cannot exercise on live data.
// No preload, real settings, account, external requests, or simulated product feature flags.
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { createSnapshotAnchor } from '@xue160709/omni-ui-core'
import {
  MultimodalGroup, MultimodalPage, MultimodalProvider, OperationLedger, TaskSession,
  useContinuousInteraction, useInteractionActions, useInteractionApi,
  type InteractionApi, type MultimodalProviderProps,
} from '@xue160709/omni-ui-react'
import { useAiBridge, type AiBridgeApi } from '@xue160709/omni-ui-react/ai-bridge'

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 10))

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

async function until(test: () => boolean, message: string) {
  for (let i = 0; i < 250; i++) {
    if (test()) return
    await pause()
  }
  throw new Error(message)
}

const root = createRoot(document.getElementById('app')!)
const render = (view: React.ReactNode) => flushSync(() => root.render(view))

function resolve(api: InteractionApi, turnId: string, actionId: string, targetId: string) {
  return {
    status: 'resolved' as const, utterance: '修改对话', actionId, targetId, confidence: 1,
    provenance: {
      turnId, anchor: createSnapshotAnchor(api.getSnapshot()), resolvedAt: Date.now(),
      source: { modality: 'text' as const, resolverIds: ['local'], modelGenerated: false },
    },
  }
}

async function ready(get: () => InteractionApi, action: string) {
  const registered = () => get().getSnapshot().visibleObjects.find((item) => item.id === 'one')?.actions?.includes(action)
  await until(() => !!registered(), 'missing registered ' + action).catch(error => {
    throw new Error(error.message + ': ' + JSON.stringify(get().getSnapshot().visibleObjects.map((item) => [item.id, item.actions])))
  })
}

const attachTo = { entityType: 'thread' }
function Row({ id = 'one' }: { id?: string }) {
  return <MultimodalGroup id={id} entity={{ type: 'thread', id: 'private-' + id }}
    role="list_item" label={id === 'one' ? '日报' : '周报'} data-testid={id}>{id === 'one' ? '日报' : '周报'}</MultimodalGroup>
}

async function approvals(mode: 'blocked' | 'changed' | 'valid') {
  let bridge!: AiBridgeApi
  let api!: InteractionApi
  let notify = true
  const writes: unknown[] = []
  function Page() {
    api = useInteractionApi()
    bridge = useAiBridge({ confirmationKeys: mode === 'blocked' ? {} : { 'thread.move': ['notify'] } })
    useInteractionActions({
      namespace: 'thread',
      actions: {
        'thread.move': {
          title: '移动对话', executeScope: 'object', attachTo, risk: 'high', modelCallable: true,
          paramsFrom: ({ target }) => ({ threadId: target.entity?.id }),
          paramsSchema: {
            safeParse(input) {
              const params = input as Record<string, unknown>
              return params.list === '待办'
                ? { success: true, data: { threadId: params.threadId, list: params.list, notify } }
                : { success: false, error: 'Unknown list' }
            },
          },
          execute: params => { writes.push(params); return { status: 'changed' } },
        },
      },
    })
    const pending = bridge.pendingConfirmation
    return <>
      <Row />
      {pending && <output>{String(pending.paramsSummary?.list)}
        {pending.paramsSummary?.notify ? '并通知成员' : '不通知成员'}</output>}
    </>
  }
  render(<MultimodalProvider><Page /></MultimodalProvider>)
  await ready(() => api, 'thread.move')
  const turn = bridge.begin({ text: '把日报移到待办' })
  const receipt = await turn.propose({ action: 'thread.move', target: 'one', params: { list: '待办' } })
  check(!writes.length, 'high risk ran without approval')
  if (mode === 'blocked') {
    check(receipt.status === 'rejected' && receipt.code === 'invalid_params' && !bridge.pendingConfirmation, 'unlisted default was accepted: ' + receipt.status)
    return
  }
  await until(() => !!bridge.pendingConfirmation, 'approval missing: ' + JSON.stringify(receipt))
  const shown = bridge.pendingConfirmation!
  check(shown.turnId === turn.turnId && shown.risk === 'high' && shown.paramsSummary?.notify === true,
    'wrong approval scope or hidden consequence')
  check(document.querySelector('output')?.textContent === '待办并通知成员', 'wrong visible consequence')
  check(!JSON.stringify(shown.paramsSummary).includes('private-') && !Object.hasOwn(shown.paramsSummary, 'threadId'),
    'bound identifier exposed')
  if (mode === 'changed') notify = false
  const approved = await bridge.confirm(shown.turnId)
  if (mode === 'changed') {
    check(!approved.ok && writes.length === 0, 'changed default used stale approval')
    return
  }
  check(api.getTurn(shown.turnId)?.status === 'committed' && approved.ok, 'valid approval did not commit')
  const actual = writes[0] as Record<string, unknown>
  check(actual?.threadId === 'private-one' && actual.notify === true && actual.list === '待办', 'not the approved write')
  check(!(await bridge.confirm(shown.turnId)).ok && Number(writes.length) === 1, 'approval replayed')
}

async function pushedSuccess() {
  const ledger = new OperationLedger({ scope: 'user:one:push' })
  let bridge!: AiBridgeApi
  let api!: InteractionApi
  let writes = 0
  let request = ''
  function Page() {
    api = useInteractionApi()
    bridge = useAiBridge()
    useInteractionActions({
      namespace: 'thread',
      actions: {
        'thread.pin': {
          title: '置顶', executeScope: 'object', attachTo, risk: 'low', modelCallable: true,
          paramsSchema: { safeParse: () => ({ success: true, data: {} }) },
          execute: async (_, context) => {
            writes++
            request = context.requestId!
            ledger.receive(request, { version: 7, fieldVersion: 'own-1', effectId: 'pin-1', status: 'succeeded' })
            await pause()
            throw new Error('late transport error')
          },
        },
      },
    })
    return <Row />
  }
  render(<MultimodalProvider operations={ledger}><Page /></MultimodalProvider>)
  await ready(() => api, 'thread.pin')
  const turn = bridge.begin({ text: '置顶日报' })
  const receipt = await turn.propose({ action: 'thread.pin', target: 'one', params: {} })
  check(receipt.status === 'committed' && receipt.requestId === request && writes === 1,
    'late error replaced first result: ' + JSON.stringify(receipt))
  ledger.receive(request, { version: 6, status: 'failed' })
  ledger.receive(request, { version: 7, status: 'succeeded' })
  check(bridge.getReceipt(request)?.status === 'committed' && (await ledger.query(request))?.status === 'succeeded'
    && ledger.get(request)?.fieldVersion === 'own-1', 'out-of-order receipt replaced final state')
  check(!(await turn.propose({ action: 'thread.pin', target: 'one' })).ok && writes === 1, 'repeated operation')
}

async function fieldOwnership(mode: 'missing' | 'collaborator' | 'owner') {
  const scope = 'user:project:' + mode
  const ledger = new OperationLedger({ scope })
  let api!: InteractionApi
  let control!: ReturnType<typeof useContinuousInteraction>
  let value = false
  let version = 0
  const writes: boolean[] = []
  const settled: boolean[] = []
  function Page() {
    api = useInteractionApi()
    useInteractionActions({
      namespace: 'thread',
      actions: {
        'thread.pin': {
          executeScope: 'object', attachTo, risk: 'low',
          paramsFrom: ({ candidate }) => ({ pinned: candidate?.params?.pinned }),
          execute: ({ pinned }) => {
            writes.push(Boolean(pinned))
            if (writes.length === 1) return { status: 'pending', operationId: 'pin' }
            value = Boolean(pinned)
            version++
            return { status: 'changed' }
          },
        },
      },
    })
    control = useContinuousInteraction({
      scope, operations: ledger, onSettled: (_, recorded) => { settled.push(recorded) },
      read: () => ({ value, version }), validate: () => true,
      interpret: () => ({ kind: 'new', draft: { entityId: 'private-one', field: 'pinned', value: true } }),
      describe: () => '置顶日报', question: () => '选择对话',
      resolve: plan => ({ actionId: 'thread.pin', targetId: 'one', params: { pinned: plan.change.value } }),
    })
    return <Row />
  }
  render(<MultimodalProvider operations={ledger}><Page /></MultimodalProvider>)
  await ready(() => api, 'thread.pin')
  await control.submit('置顶日报')
  const op = ledger.pending()[0]
  check(writes.length === 1 && writes[0] && !!op, 'expected one pending write')
  const apply = (next: boolean) => { value = next; version++ }
  apply(true)
  if (mode !== 'owner') { apply(false); apply(true) }
  ledger.receive(op.requestId, { status: 'succeeded', version: 3, fieldVersion: mode === 'missing' ? undefined : 1 })
  await until(() => settled.length > 0, 'no settlement for ' + mode)
  const own = mode === 'owner'
  check(control.session.canUndo === own && settled[0] === own, 'wrong ownership after ' + mode)
  await control.submit('撤销')
  check((own ? writes.join(',') === 'true,false' : writes.join(',') === 'true') && value !== own,
    'wrong undo behavior after ' + mode)
}

async function recovery() {
  const scope = 'user:workspace:recovery'
  const storage = sessionStorage
  const options = { storage, scope, validate: () => true, read: () => ({ value: false, version: 1 }) }
  const previous = new TaskSession(options)
  const step = previous.step({ kind: 'new', draft: { entityId: 'private-one', field: 'pinned', value: true } })
  check(step.kind === 'dispatch', 'missing recovery plan')
  const ledger = new OperationLedger(options)
  const op = ledger.begin({ actionId: 'thread.pin', commandId: 'command', turnId: step.plan.turnId, resource: 'one' })!
  previous.track(op.requestId, step.plan)
  const other = { ...options, scope: 'user:other' }
  check(!new OperationLedger(other).get(op.requestId) && !new TaskSession(other).pendingPlans.length,
    'another workspace saw an operation')
  const second = new OperationLedger(options)
  check(second.pending().length === 1 && !second.begin({ ...op, commandId: 'again' }), 'pending resource was not locked')
  second.receive(op.requestId, { status: 'failed', version: 1 })
  const reopened = new OperationLedger(options)
  let retries = 0
  const settled: string[] = []
  function Page() {
    useContinuousInteraction({
      ...options, operations: reopened,
      interpret: () => undefined, question: () => '', describe: () => '',
      resolve: () => { retries++; return undefined },
      onSettled: (record) => { settled.push(record.status) },
    })
    return null
  }
  render(<MultimodalProvider operations={reopened}><Page /></MultimodalProvider>)
  await until(() => settled.length > 0, 'no settlement on reopen')
  check(settled.join() === 'failed' && !new TaskSession(options).pendingPlans.length && retries === 0,
    'recovery replayed an operation or lost the final receipt')
  render(null)
  // Corrupt only this isolated fixture's saved records, using the keys written by the public API.
  const keys = Object.keys(storage).filter(key => key.includes(scope))
  check(keys.length >= 2, 'no recovery records to damage')
  for (const key of keys) storage.setItem(key, '{')
  const damaged = new OperationLedger(options)
  check(!(await damaged.recover()).length && !damaged.pending().length && !new TaskSession(options).pendingPlans.length,
    'broken storage generated work')
  check(!!damaged.begin({ actionId: 'thread.pin', resource: 'one', commandId: 'fresh', turnId: 'fresh' }),
    'storage no longer accepts a fresh request')
}

async function batch(mode: 'cancel' | 'navigate' | 'approval') {
  let api!: InteractionApi
  let finish!: () => void
  const writes: string[] = []
  const receipts: string[] = []
  const controlled = new Promise<void>(resolve => { finish = resolve })
  const onBatchReceipt: NonNullable<MultimodalProviderProps['onBatchReceipt']> = result => {
    receipts.push(result.items.map(item => item.status).join(','))
  }
  function Page() {
    api = useInteractionApi()
    useInteractionActions({
      namespace: 'thread',
      actions: {
        'thread.pin': {
          executeScope: 'object', attachTo, risk: 'low',
          execute: async (_, context) => {
            writes.push(context.target.id)
            if (mode !== 'approval') await controlled
            return { status: 'changed' }
          },
        },
        'thread.archive': {
          executeScope: 'object', attachTo, risk: 'medium',
          execute: () => { writes.push('archive'); return { status: 'changed' } },
        },
      },
    })
    return <><Row /><Row id="two" /></>
  }
  const show = (id: string) => render(<MultimodalProvider onBatchReceipt={onBatchReceipt}>
    <MultimodalPage id={id} title={id}><Page /></MultimodalPage>
  </MultimodalProvider>)
  show('home')
  await ready(() => api, 'thread.pin')
  if (mode === 'approval') {
    const item = await api.dispatchResolution(resolve(api, 'single', 'thread.archive', 'two'))
    check(!!item.pendingCommand && !writes.length, 'medium-risk local action skipped confirmation')
    api.cancelTurn('single')
  }
  const pending = api.dispatchBatchResolutions([
    resolve(api, mode, 'thread.pin', 'one'),
    resolve(api, mode, mode === 'approval' ? 'thread.archive' : 'thread.pin', 'two'),
  ])
  if (mode !== 'approval') {
    await until(() => writes.length === 1, 'first batch item did not start')
    if (mode === 'cancel') api.cancelTurn(mode)
    else show('docs')
    finish()
  }
  const result = await pending
  await pause()
  if (mode === 'approval') {
    check(result.batch.status === 'rejected' && !writes.length && result.results.every(item => !item.executed),
      'confirmation in batch was not rejected before execution')
    return
  }
  const expected = mode === 'cancel' ? 'committed,cancelled' : 'committed,rejected'
  check(result.batch.status === 'partial' && writes.join() === 'one' && receipts.length === 1
    && receipts[0] === expected, 'lost partial outcome: ' + mode + ':' + receipts.join('/'))
  if (mode === 'cancel') check(api.getTurn(mode)?.status === 'cancelled', 'cancelled turn overwritten')
  else check(api.getSnapshot().page?.id === 'docs', 'navigation did not complete')
  const row = document.querySelector('[data-testid="one"]')
  check(row && !row.hasAttribute('data-mm-feedback'), 'old feedback leaked into the current row')
}

const checks: [string, () => Promise<void>][] = [
  ['AC-OMNI3-006 bridge rejects an unlisted default', () => approvals('blocked')],
  ['AC-OMNI3-005/006 changed default invalidates the prior approval', () => approvals('changed')],
  ['AC-OMNI3-005/006 high risk exposes only public consequences and commits the approved values once', () => approvals('valid')],
  ['AC-OMNI3-008 pushed success survives an older failure, duplicate and late exception', pushedSuccess],
  ['AC-OMNI3-008 receipt version cannot substitute for a missing field version', () => fieldOwnership('missing')],
  ['AC-OMNI3-008 collaborator changed the value and changed it back', () => fieldOwnership('collaborator')],
  ['AC-OMNI3-008 undo is available with a matching field version', () => fieldOwnership('owner')],
  ['AC-OMNI3-009 prior workspace, off-page settlement, corrupt records, and reopening without a retry', recovery],
  ['AC-OMNI3-005/009 medium local action needs approval, a mixed batch makes no writes', () => batch('approval')],
  ['AC-OMNI3-009 cancellation keeps only the first write and its receipt', () => batch('cancel')],
  ['AC-OMNI3-009 navigation keeps the partial receipt and clears feedback on reused rows', () => batch('navigate')],
]

Object.assign(window, {
  async runOmniSdkChecks() {
    const passed: string[] = []
    const failures: string[] = []
    for (const [name, run] of checks) {
      try {
        await run()
        passed.push(name)
      } catch (error) {
        failures.push(name + ' — ' + String(error))
      } finally {
        render(null)
      }
    }
    return { passed, failures }
  },
})
