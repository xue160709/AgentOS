import { useEffect, useRef, useState } from 'react'
import { message, useReaderHost } from '../../host'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import type { Attributes } from '../../ui/client/types'
import { query } from './api'
import { internalLink, localId, useLocalExport, useLocalStore } from './local-store'
import './participation.css'

type Mode = 'question.ask' | 'challenge'
type Version = string | number
export type Participation = {
  event_id: string; reader_id: string; title: string; href: string; type: Mode
  text: string; target_version: Version; at: string; revoked_at?: string
}
type Archive = { version: 1; drafts: Participation[]; records: Participation[] }
type Props = {
  readerId: string; title: string; initialState?: Attributes | null; linkedJudgments?: Attributes[]; href?: string
}
const typeName = (type: Mode) => type === 'challenge' ? '质疑' : '提问'
const privateId = /^(?:innovation|note|quote|line|echo|excerpt|pair|opp|trail|join|day|digest|review|check|record)-/
const validVersion = (v: unknown): v is Version =>
  (typeof v === 'string' && !!v.trim() && v.length <= 250) || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 1)

function isParticipation(v: any): v is Participation {
  return !!v && ['event_id','reader_id','title','href','at','text'].every(k => typeof v[k] === 'string') &&
    v.event_id && v.reader_id && ['question.ask','challenge'].includes(v.type) && validVersion(v.target_version) &&
    (v.revoked_at === undefined || typeof v.revoked_at === 'string')
}

export const participationSchema = {
  prefix: 'reader.participation.v1.',
  parse(raw: unknown): Archive {
    if (raw == null) return { version: 1, drafts: [], records: [] }
    const data = raw as Archive
    if (data.version !== 1 || ![data.records, data.drafts].every(rows => Array.isArray(rows) && rows.every(isParticipation)))
      throw Error('参与记录的格式不完整，已停止写入。')
    return data
  },
}

function sameDraft(a: Participation, b: Participation) {
  return a.reader_id === b.reader_id && a.type === b.type
}

export function editParticipation(data: Archive, entry: Participation, operation: 'draft'|'save'|'revoke'): Archive {
  if (!isParticipation(entry) || entry.text.length > 2000) throw Error('请检查参与记录和版本。')
  if (operation === 'revoke') return {
    ...data, records: data.records.map(row => row.event_id === entry.event_id && !row.revoked_at
      ? { ...row, revoked_at: new Date().toISOString() } : row),
  }
  const drafts = data.drafts.filter(row => !sameDraft(row, entry))
  if (operation === 'draft') {
    if (entry.text.trim()) drafts.unshift(entry)
    return { ...data, drafts }
  }
  if (data.records.some(row => row.event_id === entry.event_id)) return data
  if (!entry.text.trim()) throw Error('请先填写内容。')
  return { ...data, drafts, records: [{ ...entry, text: entry.text.trim() }, ...data.records] }
}

function recordLink(record: Participation) {
  const href = internalLink(record.href)
  if (!href) return ''
  const url = new URL(href, 'https://reader.invalid')
  url.searchParams.set('participation', record.type)
  return url.pathname + url.search + '#participate'
}

function LocalRecords({ readerId }: { readerId?: string }) {
  const { data, ready, error, reload, busy, update } = useLocalStore(participationSchema)
  const exportFile = useLocalExport()
  const [failure, fail] = useState('')
  const [showRevoked, setRevoked] = useState(false)
  const [needle, search] = useState('')
  const rows = data.records.filter(row => !readerId || row.reader_id === readerId)
  const drafts = readerId ? [] : data.drafts
  const visible = rows.filter(row => (showRevoked || !row.revoked_at) &&
    [row.title, row.text, typeName(row.type), row.reader_id].join(' ').toLowerCase().includes(needle.trim().toLowerCase()))
  const revoke = async (entry: Participation) => {
    fail('')
    try { await update(archive => editParticipation(archive, entry, 'revoke')) }
    catch (e) { fail('撤销失败。' + message(e)) }
  }
  const download = () => {
    const text = visible.map(row => [
      '## ' + typeName(row.type) + ' · ' + row.title, row.text,
      '对照版本 ' + row.target_version + ' · ' + row.at + (row.revoked_at ? ' · 已撤销 ' + row.revoked_at : ''),
      '原文 ' + recordLink(row), '本地记录 ' + row.event_id,
    ].join('\n\n')).join('\n\n')
    void exportFile('我的参与记录', '# 我的参与记录\n\n仅保存在本应用，未发送到来源系统。\n\n' + text)
  }
  return <div>
    <div className="rp-line">
      <h3>{readerId ? '这页的本地记录' : '本地参与记录'} <sup>{visible.length}</sup></h3>
      {visible.length > 0 && <button type="button" onClick={download} data-mm-label="导出参与记录">导出当前记录</button>}
      {rows.some(row => row.revoked_at) && <button type="button" aria-pressed={showRevoked}
        onClick={() => setRevoked(!showRevoked)}>{showRevoked ? '隐藏已撤销' : '查看已撤销'}</button>}
    </div>
    {error && <p role="alert">{error} <button type="button" onClick={() => void reload()}>重试</button></p>}
    {failure && <p role="alert">{failure}</p>}
    {!readerId && !!rows.length && <label className="query">查找记录
      <input type="search" value={needle} onChange={e => search(e.target.value)} placeholder="按标题、提问或质疑查找"/>
    </label>}
    {!readerId && drafts.length > 0 && <details>
      <summary>继续编辑草稿 · {drafts.length}</summary>
      {drafts.map(draft => <div className="rp-card" key={draft.event_id}>
        {recordLink(draft) && <a href={recordLink(draft)}>{draft.title} · {typeName(draft.type)} ↗</a>}
        <p>{draft.text}</p><small>对照版本 {draft.target_version}</small>
      </div>)}
    </details>}
    {ready && !visible.length && <p className="rp-muted">{needle ? '没有符合条件的记录。' : '暂无本地提问或质疑。'}</p>}
    {visible.map(row => <article key={row.event_id} className="rp-card">
      <div className="rp-line">
        <b>{typeName(row.type)} · {row.revoked_at ? '已撤销' : '保存在本应用'}</b>
        <time>{row.at.slice(0, 10)}</time><small>对照版本 {row.target_version}</small>
        {recordLink(row) && <a href={recordLink(row)}>{readerId ? '查看当时页面' : row.title} ↗</a>}
      </div>
      <p>{row.text}</p>
      {!row.revoked_at && <button type="button" disabled={busy} data-mm-label="撤销本地记录" onClick={() => void revoke(row)}>撤销本地记录</button>}
    </article>)}
  </div>
}

export function LocalParticipationHistory() {
  return <section className="rp-archive" aria-label="本地参与记录">
    <p className="rp-muted">提问和质疑保存在本机 AgentOS，不会发送到来源系统。开启共享书桌时，已关联的栏目可查看记录。草稿仅本项目可见。</p>
    <LocalRecords/>
  </section>
}

function SourceResponses({ readerId, items }: { readerId: string; items?: Attributes[] }) {
  const list = items ?? query<Attributes[]>('participation', [readerId])
  if (!Array.isArray(list) || !list.length) return null
  return <section>
    <h3>来源系统的提问与回应 <sup>{list.length}</sup></h3>
    {list.map(row => {
      const actual = row.actual_change
      const result = actual?.kind === 'judgment_version'
        ? '判断从第 ' + (actual.from_version || '?') + ' 版到第 ' + actual.to_version + ' 版，' + (actual.outcome_zh || '结果待核')
        : actual?.pending_id ? '待核实清单 · ' + actual.pending_id : ''
      return <article className="rp-card" key={row.event_id}>
        <div className="rp-line"><b>{typeName(row.type)}</b><time>{row.received?.at?.slice(0,10)}</time>
          <small>对照版本 {row.received?.target_version ?? '未知'}</small></div>
        <p>{row.text}</p>
        <div className="rp-grid">
          <div><b>收下情况</b><p>{row.received?.detail || row.received?.status_zh || '待核对'}</p></div>
          <div><b>后续回应</b><p>{row.reply ? [row.reply.status_zh, row.reply.detail].filter(Boolean).join(' · ') : '未读到回应。'}</p></div>
          {row.not_adopted?.reason && <div><b>未采纳说明</b><p>{row.not_adopted.reason}</p></div>}
          {result && <div><b>实际改变</b><p>{result}</p></div>}
        </div>
        <small>来源记录号 {row.event_id}</small>
      </article>
    })}
  </section>
}

function DraftEditor({ readerId, title, href, type, version }: {
  readerId: string; title: string; href: string; type: Mode; version: Version
}) {
  const { data, ready, error, update, reload } = useLocalStore(participationSchema)
  const { notify } = useReaderHost()
  const saved = data.drafts.find(row => row.reader_id === readerId && row.type === type)
  const [editing, setEditing] = useState<Participation | null>(null)
  const [saving, setSaving] = useState(false)
  const [failure, fail] = useState('')
  const [info, feedback] = useState('')
  const pending = useRef<Participation | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const locking = useRef(false)
  const sequence = useRef(0)
  const draft = editing ?? saved
  const body = draft?.text ?? ''
  const stale = !!body.trim() && draft?.target_version !== version
  function persist(next: Participation) {
    const seq = ++sequence.current
    pending.current = null
    return update(archive => editParticipation(archive, next, 'draft')).then(() => {
      if (seq === sequence.current) {
        fail('')
        feedback(next.text.trim() ? '草稿已保存在本项目。' : '草稿已清空。')
      }
    }).catch(e => {
      if (seq !== sequence.current) return
      const warning = '草稿未能保存。' + message(e)
      fail(warning)
      notify(warning)
    })
  }
  useEffect(() => () => {
    clearTimeout(timer.current)
    if (pending.current) void persist(pending.current)
  }, [update])

  function change(text: string, rebind = false) {
    clearTimeout(timer.current)
    const keepPrevious = !!body.trim() && !!draft && !rebind
    const next: Participation = {
      reader_id: readerId, type, text, event_id: localId(), at: new Date().toISOString(),
      target_version: keepPrevious ? draft.target_version : version,
      title: keepPrevious ? draft.title : title, href: keepPrevious ? draft.href : href,
    }
    sequence.current++
    fail('')
    feedback('')
    setEditing(next)
    pending.current = next
    timer.current = setTimeout(() => void persist(next), 240)
  }
  async function save() {
    if (!draft || !ready || !body.trim() || stale || locking.current) return
    locking.current = true
    clearTimeout(timer.current)
    sequence.current++
    pending.current = null
    fail('')
    setSaving(true)
    feedback('')
    try {
      await update(archive => editParticipation(archive, { ...draft, at: new Date().toISOString() }, 'save'))
      setEditing(null)
      feedback('已记在本应用，未向来源系统发送。')
    } catch (e) {
      fail('记录未能保存。' + message(e) + ' 请重试。')
      pending.current = draft
    } finally {
      locking.current = false
      setSaving(false)
    }
  }
  const caption = type === 'challenge' ? '记下这条质疑' : '记下这个问题'
  const placeholder = type === 'challenge' ? '写下你的质疑和反例' : '写下你想追查的问题'
  return <div>
    {stale && <div role="alert">
      草稿对照的是版本 {draft?.target_version}，当前页面为 {version}。请先核对当前内容。
      <div className="rp-line">
        <button type="button" onClick={() => change(body, true)}>已核对，改按当前版本记录</button>
        <button type="button" onClick={() => change('')}>放弃旧草稿</button>
      </div>
    </div>}
    <textarea aria-label={placeholder} data-mm-label={placeholder} placeholder={placeholder + '…'}
      rows={4} maxLength={2000} value={body} disabled={!ready || saving} onChange={e => change(e.target.value)} />
    <div className="rp-line">
      <button className="solid" type="button" data-mm-label={caption} disabled={!ready || saving || !body.trim() || stale}
        onClick={() => void save()}>{saving ? '保存中…' : caption}</button>
      {body && <button type="button" disabled={saving} onClick={() => change('')}>清空草稿</button>}
      <small>{body.length}/2000 · 对照版本 {version}</small>
      {info && <small role="status">{info}</small>}
    </div>
    {failure && <p role="alert">{failure} {editing && <button type="button" onClick={() => void persist(editing)}>重试保存草稿</button>}</p>}
    {error && <p role="alert">{error} <button type="button" onClick={() => void reload()}>重新读取</button></p>}
  </div>
}

export function ParticipationPanel(props: Props) {
  const { sourceId } = useReaderHost()
  const { initialState: state, readerId } = props
  if (!readerId || state?.is_private_reading || state?.participation_allowed === false || privateId.test(readerId))
    return <section className="rp-panel" id="participate"><h3>私人阅读 · 只读</h3>
      <p>{state?.readonly_reason || '此页包含私人记录，暂不支持提问或质疑。'}</p></section>
  return <PublicPanel key={JSON.stringify([sourceId, readerId])} {...props}/>
}

function PublicPanel({ readerId, title, initialState: state, linkedJudgments = [], href }: Props) {
  const nav = useReaderNavigation()
  const { reload } = useLocalStore(participationSchema)
  const target = state?.challenge_target?.version
  const canChallenge = Number.isSafeInteger(target) && target > 0
  const selected = new URLSearchParams(nav.search).get('participation')
  const [mode, select] = useState<Mode>(canChallenge && selected !== 'question.ask' ? 'challenge' : 'question.ask')
  const type = canChallenge ? mode : 'question.ask'
  const version = type === 'challenge' ? target : validVersion(state?.target_version) ? state.target_version : '未标版'
  const location = internalLink(href || nav.pathname + nav.search).split('#')[0]
  return <section className="rp-panel" id="participate" aria-label="提问与质疑">
    <div className="rp-line">
      <h2>提问与质疑</h2>
      <a href="/desk?view=participation">参与进度 ↗</a>
      <button type="button" onClick={() => { void reload(); nav.refresh() }}>检查最新回应</button>
    </div>
    <p className="rp-muted">草稿仅本项目可见。确认后的记录保存在本机 AgentOS，开启共享书桌后可在已关联的栏目查看。不会自动发起研究。</p>
    {canChallenge && <div className="rp-line" role="group" aria-label="选择方式">
      <button type="button" aria-pressed={type === 'question.ask'} onClick={() => select('question.ask')}>提一个问题</button>
      <button type="button" aria-pressed={type === 'challenge'} onClick={() => select('challenge')}>对第 {target} 版判断提出质疑</button>
    </div>}
    {!canChallenge && linkedJudgments.length > 0 && <div className="rp-line">质疑关联判断
      {linkedJudgments.filter(j => /^[a-z0-9][a-z0-9_-]{0,119}$/.test(j.id) && Number.isSafeInteger(j.version) && j.version > 0).slice(0,4)
        .map(j => <a key={j.id + ':' + j.version} href={'/research/judgment-' + j.id + '?v=' + j.version + '#participate'}>
          {j.headline || j.title || j.id} · 第 {j.version} 版 ↗</a>)}
    </div>}
    <DraftEditor key={type} readerId={readerId} title={title} href={location} type={type} version={version}/>
    <LocalRecords readerId={readerId}/>
    <SourceResponses readerId={readerId} items={state?.items}/>
  </section>
}

