import { useEffect, useRef, useState } from 'react'
import type { BotSuggestion } from '../../bot-draft'
import { BotDraftCard } from './BotDraftCard'

export function BotDraftEntry({ draft, projectId, apply, tr }: {
  draft:BotSuggestion; projectId?:string; apply:(value:BotSuggestion)=>void; tr:(zh:string,en:string)=>string
}) {
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [pending, setPending] = useState(false)
  const [preview, setPreview] = useState<BotSuggestion>()
  const active = useRef('')
  const latest = useRef(draft)
  latest.current = draft
  const stop = () => {
    const id = active.current
    active.current = ''
    if (id) window.botProfiles?.stopDraft(id)
  }
  useEffect(() => stop, [])
  const filled = !!(draft.name || draft.role || draft.instructions)
  const label = pending ? tr('停止','Stop') : filled ? tr('帮我修改','Revise') : tr('帮我起草','Draft')
  async function generate() {
    if (active.current) { stop(); setPending(false); return }
    if (!text.trim()) return
    const id = active.current = crypto.randomUUID()
    setPending(true)
    setPreview(undefined)
    setNote('')
    const { name, role, instructions } = draft
    try {
      const result = await window.botProfiles?.draft(id, text, {name,role,instructions}, projectId)
      if (id !== active.current) return
      if (!result) throw Error()
      if ('question' in result) { setNote(result.question); return }
      if (filled || latest.current !== draft) setPreview(result)
      else { apply(result); setText('') }
    } catch {
      if (id === active.current) setNote(tr('未能生成草稿，请检查模型设置后重试，或手动填写。','Check model settings and retry, or fill in the fields manually.'))
    } finally {
      if (active.current === id) { active.current = ''; setPending(false) }
    }
  }
  const title = filled ? tr('想调整哪些细节？','What should change?') : tr('希望这位助手帮你做什么？','What should this assistant do?')
  return <section className="bot-draft-entry">
    <label htmlFor="bot-request">{title}</label>
    <div>
      <input id="bot-request" data-testid="bot-request" data-mm-sensitive="true" data-mm-label={title}
        placeholder={filled ? tr('例如，只列最重要的三点','For example, list only the top three points') : tr('例如，检查周报里的数据和结论','For example, check my weekly report for unsupported claims')}
        value={text} maxLength={8000} disabled={pending} onChange={e=>setText(e.target.value)}
        onKeyDown={e=>{ if(e.key==='Enter' && !e.nativeEvent.isComposing){ e.preventDefault(); void generate() } }}/>
      <button type="button" className="btn btn-ghost" disabled={!text.trim()} data-mm-label={label}
        data-testid="bot-generate" onClick={()=>void generate()}>{label}</button>
    </div>
    {pending && <span role="status">{tr('正在起草…','Drafting…')}</span>}
    {note && <span role="status">{note}</span>}
    {preview && <BotDraftCard draft={preview} action={tr('采用并替换表单内容','Replace fields with draft')}
      apply={()=>{ apply(preview); setPreview(undefined); setText('') }}/>}
  </section>
}
