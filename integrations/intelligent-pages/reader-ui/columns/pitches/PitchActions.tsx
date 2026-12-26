import { useRef, useState } from 'react'
import { Check, Undo2 } from 'lucide-react'
import { message, useReaderHost } from '../../host'
import { href, route } from '../../shared/catalog.js'
import { readQuery } from '../../ui/runtime/client-query'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { decisionLabel, useDecisions } from '../research/decision-controls'
import { localId } from '../research/local-store'
import { Preparation } from './Preparation'
import {
  checkPitch, decisionState, pitchKinds, voteKinds, type Action, type Kind, type Lane, type Pitch,
} from './model'
import './pitches.css'

const prompts: Record<Kind, string> = {
  pitch: '写作选题', interest: '这类内容', headline: '标题', opening: '开头', proof: '论证',
}
const reasons = ['没兴趣', '太普通', '证据不足', '已经写过', '时机未到']
const destinations: Partial<Record<Action, [Lane, string]>> = {
  yes: ['selected', '已选中'], no: ['declined', '不写'], done: ['done', '已写完'], reset: ['pool', '全部待选'],
}
const name = (kind: Kind, value: Action) => kind === 'pitch' && value === 'yes' ? '值得写'
  : kind === 'pitch' && value === 'no' ? '不写' : decisionLabel(kind, value)
type Store = ReturnType<typeof useDecisions>
type Receipt = (action: Action, row: Pitch, event: string) => void

function Choice({ kind, row, store, receipt }: { kind: Kind; row: Pitch; store: Store; receipt?: Receipt }) {
  const { call, notify } = useReaderHost()
  const { refresh } = useReaderNavigation()
  const { records, save, ready, busy } = store
  const { source, current, chosen, older, version } = decisionState(row, records, kind)
  const [failure, fail] = useState('')
  const [working, setWorking] = useState(false)
  const waiting = useRef(false)
  const pending = useRef<{ key: string; event: string } | null>(null)
  const disabled = !ready || busy || working
  const options: Action[] = ['yes','no']
  if (kind === 'headline') options.push('known')
  if (kind === 'proof') options.push('miss')
  if (kind === 'pitch' && chosen?.action === 'yes') options.push('done')
  async function send(action: Action, reason = '') {
    if (waiting.current || disabled) return
    waiting.current = true
    setWorking(true)
    fail('')
    const key = JSON.stringify([kind,row.id,version,action,reason])
    if (pending.current?.key !== key) pending.current = { key, event: localId() }
    try {
      await checkPitch(call, row)
      const result = await save({
        kind, id: row.id, title: row.title || row.id, link: route(row.id), action, reason,
        ...(version !== undefined ? { version } : {}),
      }, pending.current.event)
      pending.current = null
      if (kind === 'pitch' && receipt) receipt(action, row, result.event)
      else notify('已保存到我的判断 · ' + name(kind, action))
    } catch (cause) {
      fail('未保存。' + message(cause) + ' 请重试。')
    } finally {
      setWorking(false)
      waiting.current = false
    }
  }
  return <div className="pitch-choice">
    <div className="pitch-buttons" role="group" aria-label={prompts[kind] + ' · ' + row.title}>
      <strong>{prompts[kind]}</strong>
      {options.map(action =>
        <button key={action} type="button" data-mm-label={name(kind, action)}
          aria-pressed={chosen?.action === action} disabled={disabled || chosen?.action === action}
          onClick={() => void send(action)}>
          {chosen?.action === action && <Check aria-hidden size={14} />}{name(kind, action)}
        </button>)}
      {chosen?.action === 'done' && <strong>已写完</strong>}
      {chosen && <button type="button" data-mm-label={'撤销' + prompts[kind]} disabled={disabled}
        onClick={() => void send('reset')}><Undo2 size={14} aria-hidden />撤销</button>}
      {current && <a data-mm-label="查看本地判断" href={href('/decisions', { event: current.event })}>
        {current.action === 'reset' ? '本地已撤销' : '本地记录'} ↗
      </a>}
      {working && <small role="status">保存中…</small>}
    </div>
    {source && !older && <small>来源记录 · {name(kind, source.action)}{source.reason && ' · ' + source.reason}</small>}
    {older && <small>上一版曾选「{name(kind, older.action)}」，请重新判断本版。</small>}
    {kind === 'pitch' && chosen?.action !== 'done' && <details className="pitch-reasons">
      <summary data-mm-label="选择不写的原因">不写的原因（可选）{chosen?.reason && ' · ' + chosen.reason}</summary>
      <div className="pitch-buttons">
        {reasons.map(reason => <button key={reason} type="button" data-mm-label={'不写 · ' + reason}
          aria-pressed={chosen?.action === 'no' && chosen.reason === reason} disabled={disabled}
          onClick={() => void send('no', chosen?.action === 'no' && chosen.reason === reason ? '' : reason)}>{reason}</button>)}
      </div>
      {chosen?.action !== 'no' && <small>选择原因后，这题会移入「不写」。</small>}
    </details>}
    {failure && <p role="alert">{failure} <button type="button" data-mm-label="重新读取本题" onClick={refresh}>重新读取</button></p>}
  </div>
}

function InnovationVote({ row, store, inline }: { row: Pitch; store: Store; inline: boolean }) {
  const count = voteKinds.filter(kind => decisionState(row,store.records,kind).chosen).length
  const body = <>
    {voteKinds.map(kind => <Choice key={kind} kind={kind} row={row} store={store} />)}
    <small>评价只保存在本机，不作为事实依据。</small>
  </>
  const label = '这题值得讲吗？ · ' + count + ' / 3'
  return inline ? <section aria-label="选题反馈" className="pitch-vote"><h3>{label}</h3>{body}</section>
    : <details className="pitch-vote"><summary data-mm-label="创新选题反馈">{label}</summary>{body}</details>
}

export function PitchPanel({ row, mode, lane, receipt }: {
  row: Pitch; mode: 'compact' | 'article' | 'list'; lane?: Lane; receipt?: Receipt
}) {
  const store = useDecisions()
  return <section className="pitch-panel" aria-label={'选题操作 · ' + row.title}>
    <Choice kind="pitch" row={row} store={store} receipt={receipt} />
    {mode === 'article' && <Choice kind="interest" row={row} store={store} />}
    {row.kind === 'innovation' && <InnovationVote row={row} store={store} inline={mode === 'article'} />}
    {mode !== 'list' && store.error && <p role="alert">{store.error}
      <button data-mm-label="重新读取判断" type="button" onClick={() => void store.reload()}>重新读取判断</button>
    </p>}
    {mode !== 'compact' && <Preparation row={row} expanded={lane === 'prep'} lazy={mode === 'list'} />}
    {mode !== 'list' && <a data-mm-label="查看全部选题" href="/pitches">查看全部选题 ↗</a>}
  </section>
}

type Item = { id: string; kind: string; title: string }
export function PitchActions({ item, compact = false }: { item: Item; compact?: boolean }) {
  if (!pitchKinds.includes(item.kind) || !item.id) return null
  return <BoundActions item={item} compact={compact} />
}

function BoundActions({ item, compact }: { item: Item; compact: boolean }) {
  const { sourceId } = useReaderHost()
  const row = readQuery<Pitch | null>('columnPitches.item', [item.id])
  if (!row || row.kind !== item.kind || row.id !== item.id || row.title !== item.title) {
    return <small>本题已更新，请重新打开后再判断。</small>
  }
  return <PitchPanel key={sourceId + ':' + row.fingerprint} mode={compact ? 'compact' : 'article'} row={row} />
}

export function PitchReceipt({ saved, close }: {
  saved: { action: Action; row: Pitch; event: string }; close: () => void
}) {
  const where = destinations[saved.action]
  return <div className="pitch-receipt pitch-buttons" role="status">
    <span>已保存 · {name('pitch', saved.action)} · {saved.row.title}</span>
    {where && <a href={href('/pitches', { state: where[0], q: saved.row.title.slice(0, 60) })} data-mm-label={'查看' + where[1]}>
      查看「{where[1]}」↗
    </a>}
    <a data-mm-label="查看选题记录" href={href('/decisions', { event: saved.event })}>查看记录 ↗</a>
    <button type="button" data-mm-label="关闭选题提示" onClick={close}>关闭</button>
  </div>
}
