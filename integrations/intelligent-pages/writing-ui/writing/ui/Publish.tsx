import { updateShelf, savePublication, useShelfWarning } from '../../agentos/ui/links/store'
import { localDate } from '../../agentos/ui/links/types'
import { useEffect, useState } from 'react'
import { message, type Capabilities, type Account, type Article, type Category } from '../contract'
import { Button, Modal } from './Controls'
import { desktop } from './client'
import { isPageCurrent, pageSession } from '../../bridge'
import { WECHAT_OUTRO } from './wechat-outro'

export default function Publish({
  initial,
  doc,
  name,
  close,
}: {
  initial: 'wechat' | 'website'
  doc: Article
  name: string
  close: () => void
}) {
  const [session] = useState(() => pageSession())
  const api = desktop(session)
  const [step, setStep] = useState<'wechat' | 'website' | 'done'>(initial)
  const [account, setAccount] = useState<Account>()
  const [category, setCategory] = useState<Category>()
  const [receipt, setReceipt] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [capabilities, setCapabilities] = useState<Capabilities>()
  useEffect(() => {
    let live = true
    void api.capabilities().then(options => { if (live) setCapabilities(options) },
      error => { if (live) setError(message(error)) })
    return () => { live = false }
  }, [api])
  const target = capabilities?.accounts.find(item => item.id === account)
  const ref = { id: doc.id, revision: doc.revision }
  const warning = useShelfWarning()
  const record = (state: 'pushed' | 'draft', platform: string, account?: string) => {
    // Receipt only. A local bookkeeping error must never retry an external operation.
    if (!isPageCurrent(session)) return
    void updateShelf(savePublication({
      id: [state, doc.id, doc.revision, account, localDate()].join(':'),
      doc: { id: doc.id, name }, revision: doc.revision, day: localDate(), state, platform, ...(account ? { account } : {}),
    }), session)
  }
  async function draft(outro: boolean) {
    if (busy || !account || !target || doc.readonly) return
    setBusy(true)
    setError('')
    try {
      const { formattedArticle } = await import('./export')
      const { withSnapshot } = await import('./snapshot')
      if (!isPageCurrent(session)) return
      const { html, title, cover } = await withSnapshot(doc, [], (article) =>
        formattedArticle(article, name, true, outro),
      )
      const id = await api.draft({ ...ref, title, account, html, outro, cover })
      if (!id) throw new Error('未收到草稿 ID，请核对公众号草稿箱。')
      record('draft', 'wechat', target.name)
      setReceipt('已导入「' + target.name + '」公众号草稿箱。')
      setStep(capabilities?.website ? 'website' : 'done')
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }
  async function publish() {
    if (!category || !capabilities?.website || busy || doc.readonly) return
    setBusy(true)
    setError('')
    try {
      const result = await api.publish(ref, category)
      record('pushed', 'website')
      setReceipt(
        '已推送 ' + result.fileName + '（' + result.commit.slice(0, 8) + '）。网站更新取决于官网部署进度。',
      )
      setStep('done')
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={step === 'wechat' ? '导入到公众号' : step === 'website' ? '发布到官网' : '操作完成'}
      onClose={close}
      busy={busy}
    >
      {receipt && <p role="status">{receipt}</p>}
      {receipt && warning && <p role="alert">{warning} 请勿重复提交。</p>}
      {doc.readonly && <p role="status">原文只读，请先另存副本，再导入公众号或发布到官网。</p>}
      {step !== 'done' && !capabilities && !error && <p role="status">正在检查发布设置…</p>}
      {step === 'wechat' && capabilities && !capabilities.accounts.length && (
        <p role="status">尚未配置公众号。{capabilities.setup}</p>
      )}
      {!doc.readonly && step === 'wechat' && capabilities && !!capabilities.accounts.length && (
        <>
          <p>将「{name}」导入公众号草稿箱。</p>
          <div className="wr-options">
            {capabilities.accounts.map(({ id, name }) => (
              <Button
                key={id}
                label={name}
                caption={name}
                disabled={busy}
                aria-pressed={account === id}
                onClick={() => {
                  setAccount(id)
                  setError('')
                }}
              />
            ))}
          </div>
          {account && (
            <>
              <strong>要在文末添加引导语吗？</strong>
              <blockquote>{WECHAT_OUTRO}</blockquote>
              <p>引导语只添加到公众号草稿。</p>
              <footer>
                <Button
                  label="不添加，直接导入"
                  caption="不添加，直接导入"
                  disabled={busy}
                  onClick={() => void draft(false)}
                />
                <Button
                  label="添加并导入"
                  caption="添加并导入"
                  className="wr-primary"
                  disabled={busy}
                  onClick={() => void draft(true)}
                />
              </footer>
            </>
          )}
        </>
      )}
      {step === 'website' && capabilities && !capabilities.website && (
        <p role="status">尚未配置官网。{capabilities.setup}</p>
      )}
      {!doc.readonly && step === 'website' && capabilities?.website && (
        <>
          <p>将「{name}」和本地图片提交到 {capabilities.website}。请先选择分类。</p>
          <div className="wr-options">
            {capabilities.categories.map((item) => (
              <Button
                key={item}
                label={item}
                caption={item}
                aria-pressed={item === category}
                disabled={busy}
                onClick={() => {
                  setCategory(item)
                  setError('')
                }}
              />
            ))}
          </div>
          <footer>
            <Button label={receipt ? '稍后同步' : '取消'} disabled={busy} onClick={close}>
              {receipt ? '稍后同步' : '取消'}
            </Button>
            <Button
              label="确认发布并推送"
              className="wr-primary"
              caption="确认发布并推送"
              disabled={busy || !category}
              onClick={() => void publish()}
            />
          </footer>
        </>
      )}
      {step === 'done' && (
        <footer>
          <Button label="完成" className="wr-primary" caption="完成" onClick={close} />
        </footer>
      )}
      {busy && <p role="status">{step === 'website' ? '正在提交并推送…' : '正在导入公众号草稿…'}</p>}
      {error && <p role="alert">{error}</p>}
    </Modal>
  )
}
