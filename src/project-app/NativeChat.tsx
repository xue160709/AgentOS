import { ChatPanelView, type PanelAgent } from './ChatPanel'
import type { AppRunInput, AppWidgetProps } from './extensions'
import type { NativeSession } from './NativeTree'

type Data = Record<string, unknown>
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('请检查 ChatPanel 的参数和 agent 权限。')
}
function object(value: unknown, keys: string): asserts value is Data {
  const names = keys.split(' ')
  check(value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).every(key => names.includes(key)))
}

function validateInput(value: unknown): asserts value is AppRunInput {
  object(value, 'key kind text subject botId modelId skill threadId tools candidates targetId budget serviceId method input')
  check(typeof value.key === 'string' && value.key.trim() && typeof value.text === 'string')
  check(typeof value.kind === 'string' && ['model', 'skill', 'bot', 'chat', 'group', 'service', 'server'].includes(value.kind))
  for (const key of ['botId', 'modelId', 'skill', 'threadId', 'targetId', 'serviceId', 'method']) {
    check(value[key] === undefined || typeof value[key] === 'string')
  }
  check(value.tools === undefined || typeof value.tools === 'boolean')
  check(value.budget === undefined || (Number.isSafeInteger(value.budget) && Number(value.budget) > 0))
  check(value.candidates === undefined || (Array.isArray(value.candidates) && value.candidates.every(id => typeof id === 'string')))
  if (value.subject !== undefined) {
    const subject = value.subject
    object(subject, 'id version label')
    check(typeof subject.id === 'string' && subject.id && typeof subject.version === 'string' && subject.version &&
      (subject.label === undefined || typeof subject.label === 'string'))
  }
}

// The guest supplies only serialized options and an event number. None of its
// keys can override the SDK object, inject host callbacks or become DOM props.
export function nativeChat(key: number, props: unknown, session: NativeSession) {
  check(session.permissions.includes('agent'))
  object(props, 'mode input title runId theme width actions onResult')
  const { mode, input, title, runId, theme, width, actions, onResult } = props
  validateInput(input)
  check(mode === 'direct' || mode === 'sidebar' || mode === 'inline' || mode === 'floating' || mode === 'window')
  check(title === undefined || typeof title === 'string')
  check(runId === undefined || (typeof runId === 'string' && runId.trim()))
  check(theme === undefined || theme === 'light' || theme === 'dark' || theme === 'auto')
  check(width === undefined || (typeof width === 'number' && Number.isFinite(width) && width > 0))
  check(actions === undefined || (Array.isArray(actions) && actions.every(action =>
    ['stop', 'retry', 'use', 'open', 'followup'].includes(action))))
  check(onResult === undefined || (typeof onResult === 'number' && Number.isSafeInteger(onResult) && onResult > 0))

  const call = <T,>(name: keyof PanelAgent, ...args: unknown[]) =>
    session.request('agent.' + name, args) as Promise<T>
  const agent: PanelAgent = {
    list: () => call('list'), get: id => call('get', id), run: value => call('run', value),
    open: id => call('open', id), cancel: id => call('cancel', id),
    retry: (id, token, original) => original === undefined ? call('retry', id, token) : call('retry', id, token, original),
    followup: (id, text, token, target) => target === undefined
      ? call('followup', id, text, token) : call('followup', id, text, token, target),
  }
  return <ChatPanelView key={key} agent={agent} locale={session.locale} mode={mode} input={input} title={title} runId={runId}
    theme={theme} width={width} actions={actions as AppWidgetProps['actions']}
    onResult={onResult === undefined ? undefined : text => { session.dispatch(onResult, text) }} />
}
