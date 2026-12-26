import { useState } from 'react'
import { Send } from 'lucide-react'
import { checkedCall, message, useReaderHost, type HostCall } from '../../host'
import { route } from '../../shared/catalog.js'
import { isPageCurrent } from '../../../writing-ui/bridge'
import { verifyPin } from '../../../writing-ui/agentos/ui/links/client'
import type { Pin } from '../../../writing-ui/agentos/ui/links/types'

// An excerpt crosses project boundaries only via the host's confirmation dialog.
// Never copy a stored preview, relation note or personal comment into this request.
export async function sendMaterial(call: HostCall, saved: Pin) {
  if (!isPageCurrent(call) || saved.space !== 'read' || !saved.hash) throw Error('请重新打开资料并选择摘录。')
  const current = await verifyPin(saved)
  const pin = current.pin
  if (!pin || pin.hash !== saved.hash || pin.space !== 'read' || !isPageCurrent(call)) {
    throw Error('资料版本发生变化，请先核对原文。')
  }
  const quote = current.passages?.find(p => p.label === '书中原文')
  const text = (pin.kind === 'note' ? quote?.text : pin.excerpt)?.trim()
  if (!text) throw Error('该条目没有可用摘录，请打开原文选中段落再加入待引用。')
  const source = [pin.group, pin.day, pin.kind === 'note' ? '书中原文' : '资料摘要'].filter(Boolean).join(' · ')
  const accepted = await checkedCall(call, 'cite', { id: pin.id, title: pin.title, url: route(pin.id), text, source, sourceHash: pin.hash })
  if (accepted === false) throw Error('已取消加入待引用')
}

export function SendToWriting({ pin }: { pin: Pin }) {
  const { call, writingAvailable, notify } = useReaderHost()
  const [busy, setBusy] = useState(false)
  if (writingAvailable || pin.space !== 'read' || !pin.hash) return null
  async function send() {
    if (busy) return
    setBusy(true)
    try {
      await sendMaterial(call, pin)
      notify('已加入写作待引用。打开稿件的「写作素材与引用」即可查看。')
    } catch (error) {
      notify(message(error))
    } finally {
      setBusy(false)
    }
  }
  return <button type="button" data-mm-label="送到写作" aria-label={'送到写作 · ' + pin.title}
    title="先核对摘录，确认后写作项目才能读取。" disabled={busy} onClick={() => void send()}>
    <Send aria-hidden size={14} />{busy ? '正在核对…' : '送到写作'}
  </button>
}
