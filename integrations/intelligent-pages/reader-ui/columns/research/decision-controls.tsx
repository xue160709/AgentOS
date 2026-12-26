import { useCallback, useRef, useState } from 'react'
import { Check, Undo2 } from 'lucide-react'
import { message, useReaderHost } from '../../host'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { internalLink, localId, useLocalStore } from './local-store'
import './participation.css'

type Action = 'yes' | 'no' | 'done' | 'known' | 'miss' | 'reset'
export type DecisionInput = {
  kind: string; id: string; title: string; link: string; action: Action; reason: string; version?: number | string
}
export type LocalDecision = DecisionInput & { event: string; at: string; op: 'create' | 'override' | 'revoke' }
type DecisionData = { version: 1; updatedAt: string; records: LocalDecision[] }
type Option = { key: Exclude<Action, 'reset'>; label: string }
const labels: Record<string, [string, string, string]> = {
  interest: ['这类内容', '多看这类', '少看这类'],
  research: ['研究安排', '继续追查', '暂时搁置'],
  stance: ['对这一版的判断', '认同', '不认同'],
  future: ['下一轮投入', '重点投入', '暂不投入'],
  follow: ['后续关注', '关注', '不再关注'],
  pitch: ['写作选题', '选为题目', '先不写'],
  try: ['验证机会', '值得一试', '暂不尝试'],
  source: ['采集来源', '保留', '暂停'],
  headline: ['对这个标题', '想点开', '不想点开'],
  opening: ['对这个开头', '想读下去', '不想读了'],
  proof: ['对这段论证', '有说服力', '证据不足'],
}
export function decisionLabel(kind: string, action: string) {
  const label = Object.hasOwn(labels, kind) ? labels[kind] : ['判断', '采纳', '否决']
  switch (action) {
    case 'yes': return label[1]
    case 'no': return label[2]
    case 'known': return '认得'
    case 'miss': return '答非所问'
    case 'reset': return '已撤销'
    case 'done': return kind === 'pitch' ? '已写完' : '已完成'
    default: return action
  }
}

export function decisionKey({ kind, id, version }: {kind: string; id: string; version?: string | number}) {
  return JSON.stringify([kind, id, version == null ? '' : String(version)])
}

function isDecision(row: any): row is LocalDecision {
  return !!row && ['kind', 'id', 'title', 'reason', 'at', 'event'].every(key => typeof row[key] === 'string') &&
    row.id.trim() && row.kind.trim() && row.event.trim() && ['yes','no','done','known','miss','reset'].includes(row.action) &&
    (row.version === undefined || typeof row.version === 'string' || Number.isSafeInteger(row.version))
}

export const decisionSchema = {
  prefix: 'reader.decisions.v1.',
  parse(raw: unknown): DecisionData {
    const envelope = raw as Partial<DecisionData> | null
    const data = Array.isArray(raw) ? raw : raw == null ? [] : envelope?.records
    if ((envelope?.version != null && envelope.version !== 1) || !Array.isArray(data) || !data.every(isDecision))
      throw Error('本地判断记录格式异常，已暂停写入以保护原有内容。')
    const records: LocalDecision[] = data.map(row => ({
      ...row, link: internalLink(row.link),
      op: row.op || (row.action === 'reset' ? 'revoke' : 'override'),
    })).sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
    return { version: 1, updatedAt: envelope?.updatedAt || '', records }
  },
}

export function appendDecision(data: DecisionData, input: DecisionInput, event = localId()): DecisionData {
  if (data.records.some(row => row.event === event)) return data
  const keyword = (id: string) => !/^entity-[a-f0-9]{24}$/i.test(id)
  if (input.kind === 'follow' && input.action === 'yes' && keyword(input.id)) {
    const latest = new Map<string, Action>()
    for (const row of data.records) {
      if (row.kind === 'follow' && keyword(row.id) && !latest.has(row.id)) latest.set(row.id, row.action)
    }
    if (latest.get(input.id) !== 'yes' && [...latest.values()].filter(action => action === 'yes').length >= 6)
      throw Error('最多固定 6 个轮换词，请先取消一个。')
  }
  const current = data.records.find(row => decisionKey(row) === decisionKey(input))
  const record: LocalDecision = {
    event, at: new Date().toISOString(), id: input.id, kind: input.kind, title: input.title,
    action: input.action, reason: input.reason.trim(), link: internalLink(input.link),
    op: input.action === 'reset' ? 'revoke' : current ? 'override' : 'create',
    ...(input.version != null ? { version: input.version } : {}),
  }
  if (!isDecision(record) || !record.title.trim()) throw Error('缺少有效的判断对象或操作。')
  return { version: 1, updatedAt: record.at, records: [record, ...data.records] }
}

export function useDecisions() {
  const { data, update, ...state } = useLocalStore(decisionSchema)
  const save = useCallback(async (input: DecisionInput, event = localId()) => {
    const next = await update(value => appendDecision(value, input, event))
    return next.records.find(row => row.event === event)!
  }, [update])
  return { ...state, records: data.records, save }
}

type Props = {
  kind: string; id: string; title: string; href: string; version?: number | string
  actions?: ReadonlyArray<Option>; prompt?: string
}

export function DecisionControls(props: Props) {
  const { sourceId } = useReaderHost()
  return <DecisionButtons key={sourceId + decisionKey(props)} {...props} />
}

function DecisionButtons({ kind, id, title, href, version, actions, prompt }: Props) {
  const { ready, error, busy, records, reload, save } = useDecisions()
  const [reason, note] = useState('')
  const [feedback, reply] = useState('')
  const [failure, fail] = useState('')
  const waiting = useRef(false)
  const pending = useRef<{ key: string; event: string } | null>(null)
  const key = decisionKey({ kind, id, version })
  const current = records.find(row => decisionKey(row) === key)
  const older = !current && version != null && records.find(row => row.kind === kind && row.id === id && row.action !== 'reset')
  const choice = current && current.action !== 'reset' ? current : null
  const options: Option[] = actions ? [...actions] : [
    { key: 'yes', label: decisionLabel(kind, 'yes') }, { key: 'no', label: decisionLabel(kind, 'no') },
  ]
  if (!actions && kind === 'headline') options.push({ key: 'known', label: '认得' })
  if (!actions && kind === 'proof') options.push({ key: 'miss', label: '答非所问' })
  if (['pitch','try'].includes(kind) && choice?.action === 'yes' && !options.some(x => x.key === 'done'))
    options.push({ key: 'done', label: kind === 'try' ? '完成验证' : '已写完' })
  const label = prompt ?? (Object.hasOwn(labels, kind) ? labels[kind][0] : '我的判断')
  const send = async (action: Action, why = reason) => {
    if (waiting.current || !ready || busy) return
    waiting.current = true
    fail('')
    reply('')
    const operation = JSON.stringify([key, action, why])
    if (pending.current?.key !== operation) pending.current = { key: operation, event: localId() }
    try {
      await save({ kind, id, title, link: href, version, action, reason: why }, pending.current.event)
      pending.current = null
      note('')
      reply(action === 'reset' ? '已在本应用撤销。' : '已保存到本应用。')
    } catch (e) { fail('未保存。' + message(e) + ' 请重试。') }
    finally { waiting.current = false }
  }
  return <div className="rp-controls">
    {older && <small>另一个版本有过选择，请对照本版重新判断。</small>}
    <div className="rp-line" role="group" aria-label={label + ' · ' + title}>
      {label && <strong>{label}</strong>}
      {options.map(option => <button key={option.key} type="button" data-mm-label={option.label}
        aria-pressed={choice?.action === option.key}
        disabled={!ready || busy || (choice?.action === option.key && !reason.trim())}
        onClick={() => void send(option.key)}>
        {choice?.action === option.key && <Check size={14} />}{option.label}
      </button>)}
      {choice?.action === 'done' && <b>已完成</b>}
      {choice && <button type="button" data-mm-label="撤销判断" disabled={!ready || busy}
        onClick={() => void send('reset')}><Undo2 size={14}/>撤销</button>}
      {current && <a href={'/decisions?event=' + encodeURIComponent(current.event)}>查看记录 ↗</a>}
    </div>
    <details className="rp-reason">
      <summary data-mm-label="补充判断理由">理由可选{choice?.reason ? ' · ' + choice.reason : ''}</summary>
      <textarea placeholder="先填写理由，再选择上方操作" aria-label="判断理由" rows={2} maxLength={2000}
        value={reason} onChange={e => note(e.target.value)} disabled={busy} />
      {kind === 'pitch' && choice?.action === 'no' && <div className="rp-line">
        {['没兴趣','太普通','证据不足','已经写过','时机未到'].map(text => <button key={text} type="button"
          disabled={busy} onClick={() => void send('no', text)}>{text}</button>)}
      </div>}
    </details>
    {error && <p role="alert">{error} <button type="button" onClick={() => void reload()}>重新读取</button></p>}
    {failure && <p role="alert">{failure}</p>}
    {feedback && <small role="status">{feedback}</small>}
  </div>
}

export function ArticleChoice({ item, href }: { item: { id: string; title: string; kind: string; version?: number | string }; href?: string }) {
  const nav = useReaderNavigation()
  const { kind, id, title, version } = item
  if (!id || !title || ['note','quote','digest','check','archive'].includes(kind)) return null
  const link = href || nav.pathname + nav.search
  const render = (choice: string, target = id) =>
    <DecisionControls kind={choice} id={target} href={link} title={title} version={version}/>
  if (kind === 'future') return render('future', id.replace(/^future-/, 'F-'))
  if (kind === 'judgment') return render('stance', id.replace(/^judgment-/, ''))
  if (kind === 'opportunity') return render('try')
  if (['topic','innovation','story','new','fresh','angle','old'].includes(kind)) return <>{render('pitch')}{render('interest')}</>
  return render('interest')
}

