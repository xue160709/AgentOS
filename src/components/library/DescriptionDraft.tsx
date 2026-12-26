import { useEffect, useRef, useState } from 'react'
import type { LibraryApi, LibraryDocument } from '../../library-contract'
import { Control, useLanguage } from './common'

// 先让用户看清本次将发出的文件名。模型的建议只写到编辑框，保存仍由用户决定。
export function DescriptionDraft({ api, groupId, documents, apply }: {
  api: LibraryApi
  groupId: string
  documents: LibraryDocument[]
  apply: (description: string) => void
}) {
  const tr = useLanguage()
  const [sample, setSample] = useState<LibraryDocument[]>()
  const [suggestion, setSuggestion] = useState('')
  const [error, setError] = useState(false)
  const [pending, setPending] = useState(false)
  const request = useRef<string | undefined>(undefined)
  useEffect(() => () => {
    if (request.current) void api.cancelDescription(request.current).catch(() => {})
    request.current = undefined
  }, [api])
  if (!documents.length) return null

  function cancel() {
    if (request.current) void api.cancelDescription(request.current).catch(() => {})
    request.current = undefined
    setSample(undefined)
    setPending(false)
    setSuggestion('')
    setError(false)
  }

  async function generate() {
    if (!sample || request.current) return
    const id = request.current = crypto.randomUUID()
    setPending(true)
    setError(false)
    try {
      const text = await api.describe(id, groupId, sample.map(doc => doc.id))
      if (request.current === id) setSuggestion(text)
    } catch {
      if (request.current === id) setError(true)
    } finally {
      if (request.current === id) {
        request.current = undefined
        setPending(false)
      }
    }
  }

  const draft = tr('AI 拟写简介', 'Draft with AI')
  const confirm = tr('发送文件名并生成', 'Send names and draft')
  const accept = tr('填入简介', 'Use draft')
  const dismiss = pending ? tr('停止生成', 'Stop') : tr('取消拟写', 'Dismiss')
  if (!sample) return <Control data-mm-label={draft} variant="plain" data-testid="library-description-start"
    onClick={() => setSample(documents.slice(0, 12))}>{draft}</Control>

  return <div className="lib-description" data-mm-sensitive="true">
    {suggestion ? <p data-testid="library-description-result">{suggestion}</p> : <>
      <p>{tr('仅向默认模型发送下列文件名，可能使用云端服务并产生费用。', 'Only the following file names go to your default model. Cloud usage may incur charges.')}</p>
      <div>{sample.map(doc => <code key={doc.id}>{doc.name}</code>)}</div>
    </>}
    {error && <p role="alert" className="lib-error">{tr('生成失败，请检查默认模型和资料后重试。', 'Check the default model and the sources, then retry.')}</p>}
    <Control data-mm-label={dismiss} variant="plain" onClick={cancel}>{dismiss}</Control>
    {suggestion ? <Control data-mm-label={accept} data-testid="library-description-use" onClick={() => {
      apply(suggestion)
      cancel()
    }}>{accept}</Control> : <Control data-mm-label={confirm} data-testid="library-description-confirm"
      disabled={pending} onClick={generate}>{pending ? tr('正在拟写…','Drafting…') : confirm}</Control>}
  </div>
}
