import { useLayoutEffect, useRef, useState } from 'react'
import {
  channels,
  channelName,
  statusText,
} from '../../agentos/ui/links/feedback'
import {
  savePublication,
  sourcesFor,
  updateShelf,
  useShelf,
  useShelfWarning,
} from '../../agentos/ui/links/store'
import { localDate, missingLabels, pinKey, type Pin, type Publication } from '../../agentos/ui/links/types'
import { useResolved, verifyPin } from '../../agentos/ui/links/client'
import { publicationRecord, publicationProblem, publicationUnchanged } from './publication'
import { verifiedSourcePath } from './sourcePath'
import type { Article } from '../contract'
import { Button, Modal, LocalForm } from './Controls'

export function PublicationLog({
  article,
  name,
  close,
  navigate,
  returnTo,
}: {
  article: Article
  name: string
  close: () => void
  navigate: (path: string, postId: string) => void
  returnTo?: string
}) {
  const shelf = useShelf()
  const warning = useShelfWarning()
  const rows = shelf.posts.filter((p) => p.doc.id === article.id)
  const [editing, setEditing] = useState<Publication>()
  const [basis, setBasis] = useState<Publication>()
  const [day, setDay] = useState(localDate)
  const [platform, select] = useState('wechat')
  const [account, setAccount] = useState('')
  const [views, setViews] = useState('')
  const [interactions, setInteractions] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState<string>()
  const [selected, setFeedback] = useState<string | undefined>(returnTo)
  const feedback = rows.find(p => p.id === selected && p.state === 'published')
  const running = useRef(false)
  const sources = editing?.sources ?? basis?.sources ?? sourcesFor(shelf, article.id)
  function edit(p?: Publication) {
    setConfirming(undefined)
    setEditing(p)
    setBasis(undefined)
    setDay(p?.day || localDate())
    select(p?.platform || 'wechat')
    setAccount(p?.account || '')
    setViews(p?.views?.toString() ?? '')
    setInteractions(p?.interactions?.toString() ?? '')
    setError('')
  }
  async function save() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      const record = publicationRecord({ day, platform, account, views, interactions },
        { id: article.id, name }, article.revision, editing, basis)
      let conflict = ''
      const stored = await updateShelf(s => {
        conflict = publicationProblem(s.posts, record, editing, basis)
        return conflict ? s : savePublication(record, basis)(s)
      })
      if (conflict) setError(conflict)
      else if (stored) edit()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  async function remove(p: Publication) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      let changed = false
      const stored = await updateShelf(s => {
        changed = !publicationUnchanged(s.posts, p)
        if (changed) return s
        return { ...s, posts: s.posts.filter(t => t.id !== p.id) }
      })
      if (stored) {
        if (editing?.id === p.id || basis?.id === p.id) edit()
        setConfirming(undefined)
        if (changed) setError('原记录已变化，未移除。请重新核对。')
      }
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const followers = (p: Publication) => navigate('/followers?post=' + encodeURIComponent(p.id), p.id)
  if (feedback) {
    const rate = feedback.views && feedback.interactions != null
      ? (feedback.interactions / feedback.views).toLocaleString('zh-CN', { style: 'percent', maximumFractionDigits: 2 })
      : '—'
    return <Modal title="发布反馈" onClose={() => setFeedback(undefined)}>
      <strong>{feedback.doc.name}</strong>
      <p>{feedback.day} · {channelName(feedback.platform)} {feedback.account}</p>
      <div className="wr-result-grid">
        <div>阅读或播放<strong>{feedback.views?.toLocaleString('zh-CN') ?? '—'}</strong></div>
        <div>互动量<strong>{feedback.interactions?.toLocaleString('zh-CN') ?? '—'}</strong></div>
        <div>互动占比<strong>{rate}</strong></div>
      </div>
      <p>数据来自本机登记。互动占比按互动量除以阅读或播放量计算。</p>
      {feedback.revision !== article.revision && <p>稿件已有修改，以下来源保留发布时的版本。</p>}
      {!!feedback.sources.length && <FeedbackSources key={feedback.id} pins={feedback.sources}
        navigate={path => navigate(path, feedback.id)} />}
      <footer>
        <Button label="返回发布记录" caption="返回" onClick={() => setFeedback(undefined)} />
        <Button label="到粉丝页看反馈" caption="粉丝看板 →" onClick={() => followers(feedback)} />
        <Button label="更新反馈" className="wr-primary" caption="更新反馈"
          onClick={() => { edit(feedback); setFeedback(undefined) }} />
      </footer>
    </Modal>
  }
  return (
    <Modal title="发布与反馈" onClose={close} busy={busy}>
      <p>
        《{name}》 · 仅在本机登记实际发布，不会向平台发送内容。
        {sources.length ? '记录保留 ' + sources.length + ' 条来源。' : '可在写作素材中关联选题和来源。'}
      </p>
      {basis && (
        <p>
          使用 {basis.day}「{statusText[basis.state]}」时的稿件版本和来源。请填写实际上线日期。
        </p>
      )}
      <LocalForm
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="wr-post-fields">
          <label>
            发布平台
            <select disabled={busy} value={platform} data-mm-label="发布平台" onChange={(e) => select(e.target.value)}>
              {channels.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            发布日期
            <input
              disabled={busy}
              type="date"
              data-mm-label="发布日期"
              required
              max={localDate()}
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
          </label>
          <label>
            账号（可选）
            <input
              disabled={busy}
              data-mm-label="发布账号"
              maxLength={64}
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            />
          </label>
          <label>
            阅读或播放（可选）
            <input
              disabled={busy}
              data-mm-label="阅读或播放"
              inputMode="numeric"
              value={views}
              onChange={(e) => setViews(e.target.value)}
            />
          </label>
          <label>
            互动（可选）
            <input
              disabled={busy}
              data-mm-label="互动量"
              inputMode="numeric"
              value={interactions}
              onChange={(e) => setInteractions(e.target.value)}
            />
          </label>
        </div>
        {(error || warning) && <p role="alert">{error || warning}</p>}
        <footer>
          {(editing || basis) && (
            <Button disabled={busy} label="取消编辑" onClick={() => edit()}>
              取消编辑
            </Button>
          )}
          <Button
            type="submit"
            label={editing ? '保存发布记录' : '登记已发布'}
            className="wr-primary"
            disabled={busy}
            caption={editing ? '保存发布记录' : '登记已发布'}
          />
        </footer>
      </LocalForm>
      {rows.map((p) => (
        <section className="wr-citation" key={p.id}>
          <strong>
            {p.day} · {channelName(p.platform)} {p.account} · {statusText[p.state]}
          </strong>
          {p.state === 'published' ? (
            <p>
              阅读或播放 {p.views ?? '—'}　互动 {p.interactions ?? '—'}
              {p.revision !== article.revision && ' · 本地文章已有修改'}
            </p>
          ) : (
            <p>尚未确认上线，不计入发布反馈。</p>
          )}
          <footer>
            {confirming === p.id ? <>
              <span>只移除本机记录，已发布内容保留。</span>
              <Button disabled={busy} label="取消移除记录" onClick={() => setConfirming(undefined)}>取消</Button>
              <Button label="确认移除记录" disabled={busy} className="wr-danger"
                onClick={() => void remove(p)}>确认移除</Button>
            </> : <Button disabled={busy} label="移除本地发布记录" onClick={() => setConfirming(p.id)}>移除</Button>}
            {p.state === 'published' ? (
              <>
                <Button disabled={busy} label="编辑发布记录" onClick={() => edit(p)}>
                  编辑
                </Button>
                <Button
                  label="查看发布反馈" disabled={busy}
                  onClick={() => setFeedback(p.id)}
                >
                  查看反馈
                </Button>
                <Button disabled={busy} label="在粉丝看板查看这次发布" onClick={() => followers(p)}>
                  粉丝看板 →
                </Button>
              </>
            ) : (
              <Button
                label="填写实际发布日期" disabled={busy}
                onClick={() => {
                  edit()
                  setBasis(p)
                  select(p.platform)
                  setAccount(p.account || '')
                }}
              >
                填写实际发布日期
              </Button>
            )}
          </footer>
        </section>
      ))}
    </Modal>
  )
}

function FeedbackSources({ pins, navigate }: { pins: Pin[]; navigate: (path: string) => void }) {
  const { result, failed, retry } = useResolved(pins)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const sequence = useRef(0)
  useLayoutEffect(() => () => { sequence.current++ }, [])
  async function visit(pin: Pin) {
    const token = ++sequence.current
    setBusy(true)
    setError('')
    try {
      const target = verifiedSourcePath(pin, await verifyPin(pin))
      if (token !== sequence.current) return
      if (!target) throw Error()
      navigate(target)
    } catch {
      if (token === sequence.current) {
        setError('资料发生变化或暂时无法核对，已保留登记时的来源。')
        retry()
      }
    } finally { if (token === sequence.current) setBusy(false) }
  }
  return <section className="wr-citation">
    <strong>发布时的参考资料</strong>
    {error && <p role="alert">{error}</p>}
    {failed && <p role="status">无法核对当前资料。<Button label="重新核对来源" onClick={retry}>重试</Button></p>}
    {pins.map((pin, i) => {
      const r = result?.[i]
      const link = r && verifiedSourcePath(pin, r)
      return <div key={pinKey(pin)}>
        <Button disabled={busy || !link} label={'查看来源 ' + pin.title}
          onClick={() => void visit(pin)}>{pin.title}{link ? ' →' : ''}</Button>
        {!r && !failed && <small>核对中…</small>}
        {r && !link && <small>{missingLabels[r.status as keyof typeof missingLabels] || '资料已变化，请复核'}</small>}
        {r?.status === 'moved' && link && <small>已按相同内容定位到新编号</small>}
      </div>
    })}
  </section>
}
