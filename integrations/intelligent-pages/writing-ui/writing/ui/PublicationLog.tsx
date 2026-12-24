import { useState } from 'react'
import {
  channels,
  channelName,
  metric,
  statusText,
  validPublicationDay,
} from '../../agentos/ui/links/feedback'
import {
  savePublication,
  sourcesFor,
  updateShelf,
  useShelf,
  useShelfWarning,
} from '../../agentos/ui/links/store'
import { localDate, pathOf, type Publication } from '../../agentos/ui/links/types'
import type { Article } from '../contract'
import { Button, Modal, LocalForm } from './Controls'

export function PublicationLog({
  article,
  name,
  close,
  navigate,
}: {
  article: Article
  name: string
  close: () => void
  navigate: (path: string) => void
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
  const [feedback, setFeedback] = useState<Publication>()
  const sources = editing?.sources ?? basis?.sources ?? sourcesFor(shelf, article.id)
  function edit(p?: Publication) {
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
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (!validPublicationDay(day)) throw Error('请填写不晚于今天的实际发布日期。')
      if (
        rows.some(
          (r) =>
            r.state === 'published' &&
            r.id !== editing?.id &&
            r.day === day &&
            r.platform === platform &&
            (r.account || '') === account.trim(),
        )
      )
        throw Error('这篇文章已有同平台、同账号、同日的记录，请编辑原记录。')
      const record = {
        id: editing?.id ?? crypto.randomUUID(),
        doc: editing?.doc ?? basis?.doc ?? { id: article.id, name },
        revision: editing?.revision || basis?.revision || article.revision,
        platform,
        day,
        account: account.trim(),
        views: metric(views),
        interactions: metric(interactions),
        state: 'published' as const,
      }
      if (await updateShelf(savePublication(record, basis))) edit()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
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
      {!!feedback.sources.length && <strong>发布时的参考资料</strong>}
      {feedback.sources.map(pin => <Button key={pin.id + pin.hash}
        label={'查看来源 ' + pin.title} onClick={() => { close(); navigate(pathOf(pin)) }}>
        {pin.title} →
      </Button>)}
      <footer>
        <Button label="返回发布记录" caption="返回" onClick={() => setFeedback(undefined)} />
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
            <select value={platform} data-mm-label="发布平台" onChange={(e) => select(e.target.value)}>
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
              data-mm-label="发布账号"
              maxLength={64}
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            />
          </label>
          <label>
            阅读或播放（可选）
            <input
              data-mm-label="阅读或播放"
              inputMode="numeric"
              value={views}
              onChange={(e) => setViews(e.target.value)}
            />
          </label>
          <label>
            互动（可选）
            <input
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
            <Button label="取消编辑" onClick={() => edit()}>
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
              <Button label="取消移除记录" onClick={() => setConfirming(undefined)}>取消</Button>
              <Button label="确认移除记录" disabled={busy} className="wr-danger" onClick={async () => {
                setBusy(true)
                try {
                  if (await updateShelf(s => ({ ...s, posts: s.posts.filter(t => t.id !== p.id) }))) {
                    if (editing?.id === p.id || basis?.id === p.id) edit()
                    setConfirming(undefined)
                  }
                } finally { setBusy(false) }
              }}>确认移除</Button>
            </> : <Button label="移除本地发布记录" onClick={() => setConfirming(p.id)}>移除</Button>}
            {p.state === 'published' ? (
              <>
                <Button label="编辑发布记录" onClick={() => edit(p)}>
                  编辑
                </Button>
                <Button
                  label="查看发布反馈"
                  onClick={() => setFeedback(p)}
                >
                  查看反馈 →
                </Button>
              </>
            ) : (
              <Button
                label="填写实际发布日期"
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
