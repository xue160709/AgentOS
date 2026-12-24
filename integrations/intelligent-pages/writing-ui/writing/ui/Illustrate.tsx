import { useCallback, useEffect, useRef, useState } from 'react'
import { message, type Article, type Illustration } from '../contract'
import { desktop } from './client'
import { Button, Modal } from './Controls'

const labels: Record<string, string> = {
  submitting: '正在提交',
  running: '正在生成配图',
  waiting_permission: '请在项目对话中确认权限',
  waiting_answer: '请在项目对话中补充信息',
  succeeded: '任务已结束，请核对文章中的配图',
  failed: '配图任务失败',
  cancelled: '任务已取消',
}
function running(job?: Illustration | null) {
  return !!job && !['succeeded', 'failed', 'cancelled'].includes(job.phase)
}

export function IllustrationTool({
  doc,
  open,
  close,
  refresh,
}: {
  doc: Article
  open: boolean
  close: () => void
  refresh: (id: string) => void
}) {
  const [api] = useState(() => desktop())
  const [instructions, setInstructions] = useState('')
  const [job, setJob] = useState<Illustration | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [available, setAvailable] = useState<boolean>()
  const [setupError, setSetupError] = useState('')
  useEffect(() => {
    if (!open || !doc.canIllustrate) return
    let live = true
    setAvailable(undefined)
    setSetupError('')
    void api.capabilities().then(options => {
      if (live) setAvailable(!!options.illustration)
    }, error => {
      if (live) { setAvailable(false); setSetupError(message(error)) }
    })
    return () => { live = false }
  }, [api, open, doc.canIllustrate])
  const last = useRef<Illustration | null>(null)
  const pending = useRef<Promise<Illustration | null> | null>(null)
  const check = useCallback(async () => {
    pending.current ??= api
      .progress(doc.id)
      .finally(() => {
        pending.current = null
      })
    const current = await pending.current
    setJob(current)
    setError('')
  }, [api, doc.id])
  useEffect(() => {
    if (doc.canIllustrate) void check().catch((error) => setError(message(error)))
  }, [check, doc.canIllustrate])
  useEffect(() => {
    const previous = last.current
    last.current = job
    if (job?.phase === 'succeeded' && previous?.requestId === job.requestId && running(previous)) {
      refresh(doc.id)
    }
    if (!running(job)) return
    const timer = window.setTimeout(() => {
      void check().catch((error) => setError(message(error)))
    }, 2000)
    return () => clearTimeout(timer)
  }, [job, check, refresh, doc.id])
  async function start() {
    if (!available || busy || running(job)) return
    setBusy(true)
    setError('')
    try {
      setJob(await api.illustrate({ id: doc.id, revision: doc.revision }, instructions))
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }
  if (!open) return null
  return (
    <Modal title="生成配图" onClose={close} busy={busy}>
      {!doc.canIllustrate ? (
        <p>配图仅支持绑定单个文件夹的项目。请把文章另存为主文件夹写作目录中的 .md 文件，再生成配图。</p>
      ) : (
        <>
          {available === undefined ? <p role="status">正在检查配图功能…</p>
            : !available ? <p role="status">{setupError || '当前项目暂未启用配图。请检查项目的模型和技能设置。'}</p>
            : <p>使用项目对话的 md-infographic 技能生成图片并插回正文。关闭此窗口后，任务会继续运行。</p>}
          <label>
            配图要求（可选）
            <textarea
              data-initial
              rows={3}
              data-mm-label="配图要求"
              maxLength={1000}
              value={instructions}
              disabled={!available || busy || running(job)}
              placeholder="例如，只生成封面和一张流程图"
              onChange={(e) => setInstructions(e.target.value)}
            />
          </label>
          {job && (
            <>
              <strong role="status">{labels[job.phase] ?? job.phase}</strong>
              {job.summary && <div className="wr-summary">{job.summary}</div>}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <footer>
            {job && (
              <Button
                label="打开项目对话"
                caption="打开项目对话"
                onClick={async () => {
                  try { await api.openProjectWindow(job.projectId) }
                  catch (error) { setError(message(error)) }
                }}
              />
            )}
            {running(job) ? (
              <Button
                label="更新进度"
                caption="更新进度"
                onClick={() => {
                  setError('')
                  void check().catch((error) => setError(message(error)))
                }}
              />
            ) : (
              <Button
                label="开始生成"
                caption={job ? '再次生成' : '开始生成'}
                className="wr-primary"
                disabled={!available || busy}
                onClick={() => void start()}
              />
            )}
          </footer>
        </>
      )}
    </Modal>
  )
}
