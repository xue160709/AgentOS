import { useEffect, useRef, useState } from 'react'
import { Copy, Download, Send } from 'lucide-react'
import { LocalForm } from '../../../writing-ui/writing/ui/Controls'
import { checkedCall, message, useReaderHost } from '../../host'
import { localId, useLocalStore } from '../research/local-store'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import {
  checkPitch, fields, hasContent, notesFor, prepMarkdown, prepSchema, replacePrep, sendExcerpt,
  type Notes, type Pitch,
} from './model'

type Editing = { draft: Notes; stamp?: string }

// 未保存的文本仅随当前阅读会话保留。核对原件、换栏后返回，继续上次输入。
export function readDraft(selection: Map<string, string> | undefined, key: string): Editing | undefined {
  const value = selection?.get(key)
  if (!value) return
  try {
    const editor = JSON.parse(value)
    if (editor?.draft && fields.every(([name]) => typeof editor.draft[name] === 'string') &&
      Array.isArray(editor.draft.selected) && editor.draft.selected.every((v: unknown) => typeof v === 'string')) {
      return editor
    }
  } catch { /* 内存中的无效草稿不影响已保存的本地备料。 */ }
}

function Summary({ values }: { values: Partial<Notes> }) {
  return <dl className="pitch-facts">{fields.map(([key, label]) =>
    values[key] && <div key={key}><dt>{label}</dt><dd>{values[key]}</dd></div>)}</dl>
}

export function Preparation({ row, expanded = false, lazy }: { row: Pitch; expanded?: boolean; lazy: boolean }) {
  const { call, notify, sourceId } = useReaderHost()
  const { selection, refresh } = useReaderNavigation()
  const { ready, busy, error, data, update, reload } = useLocalStore(prepSchema)
  const note = data.notes.find(n => n.id === row.id)
  const draftKey = 'pitch-draft:' + sourceId + ':' + row.fingerprint
  const [editor, setEditor] = useState(() => readDraft(selection, draftKey))
  const [shown, setShown] = useState(expanded || !!editor)
  useEffect(() => { if (expanded) setShown(true) }, [expanded])
  function edit(next?: Editing) {
    if (next) selection?.set(draftKey, JSON.stringify(next))
    else selection?.delete(draftKey)
    setEditor(next)
  }
  const [confirm, ask] = useState<string>()
  const [failure, fail] = useState('')
  const [pending, setPending] = useState(false)
  const waiting = useRef(false)
  const choices = editor?.draft || notesFor(row, note)
  const stale = note && (note.fingerprint !== row.fingerprint || notesFor(row, note).selected.length !== note.selected.length)
  const disabled = busy || pending || !ready
  const count = row.originals.length + row.leads.length
  async function perform(task: () => Promise<void>) {
    if (waiting.current) return
    waiting.current = true
    setPending(true)
    fail('')
    try { await task() }
    catch (cause) { fail(message(cause)) }
    finally { waiting.current = false; setPending(false) }
  }
  const save = () => perform(async () => {
    if (!editor || !hasContent(editor.draft)) throw Error('请勾选材料，或至少填写一项备料。')
    await checkPitch(call, row)
    const next = {
      ...editor.draft, id: row.id, stamp: localId(),
      at: new Date().toISOString(), fingerprint: row.fingerprint,
    }
    await update(current => replacePrep(current, row.id, editor.stamp, next))
    edit(undefined)
    notify('已保存到选题的「素材准备」')
  })
  const remove = () => perform(async () => {
    if (!confirm) return
    await update(current => replacePrep(current, row.id, confirm))
    ask(undefined)
    notify('已移除我的备料，来源记录保持不变。')
  })
  const output = (copy: boolean) => perform(async () => {
    const text = prepMarkdown(row, note)
    if (copy) {
      await checkedCall(call, 'copy', { text })
      notify('已复制这份备料')
    } else {
      const result = await checkedCall(call, 'exportMarkdown', { title: '选题备料 · ' + row.title.slice(0, 80), text })
      if (result === true) notify('已导出这份备料')
    }
  })
  const select = (key: string, title: string) => {
    const picked = choices.selected.includes(key)
    return editor ? <input type="checkbox" data-mm-label={'选用' + title} aria-label={'选用' + title}
      disabled={disabled} checked={picked} onChange={() => edit({
        ...editor, draft: { ...choices, selected: picked
          ? choices.selected.filter(entry => entry !== key) : [...choices.selected, key] },
      })} /> : picked ? <small className="pitch-chosen">已选</small> : null
  }
  return <details className="pitch-prep" open={shown} onToggle={event => setShown(event.currentTarget.open)}>
    <summary data-mm-label="整理备料">
      {editor ? '正在编辑备料 · 尚未保存' : note ? '我的备料' : '整理备料'}{row.packet && ' · 来源已有备料'}
      {count > 0 && <span>　{row.originals.length} 份原件　{row.leads.length} 条补查线索</span>}
    </summary>
    {(!lazy || shown) && <div className="pitch-prep-body">
      {row.packet && <section>
        <h4>来源已有备料{row.packetDay && ' · ' + row.packetDay}</h4>
        <Summary values={row.packet} />
      </section>}
      {error && <p role="alert">{error} <button type="button" onClick={() => void reload()}>重新读取</button></p>}
      {stale && <p role="alert">原文或原件已更新。请重新核对选材，失效的勾选不会带入导出。</p>}
      {note && !editor && <section>
        <h4>我的备料 · {new Date(note.at).toLocaleDateString('zh-CN')}</h4>
        <Summary values={note} />
      </section>}
      {editor && editor.stamp !== note?.stamp && ready && <p role="alert">
        其他页面已改过这份备料。请先保留需要的文字，再载入新版本。
        <button type="button" disabled={disabled} data-mm-label="载入新版备料"
          onClick={() => { edit({ draft: notesFor(row, note), stamp: note?.stamp }); fail('') }}>放弃本次编辑并载入新版</button>
      </p>}
      {editor ? <LocalForm className="pitch-edit" onSubmit={() => void save()}>
        <p>下方可勾选原件、线索和正文摘录。保存后可从「素材准备」继续编辑。</p>
        <div className="pitch-fields">{fields.map(([key, title]) =>
          <label key={key}>{title}
            <textarea aria-label={title} data-mm-label={title} maxLength={3000} rows={2} disabled={disabled}
              placeholder={key === 'claim' ? row.ask : key === 'guest' ? row.guest : undefined}
              value={editor.draft[key]} onChange={event => edit({
                ...editor, draft: { ...editor.draft, [key]: event.currentTarget.value },
              })} />
          </label>)}</div>
        <div className="pitch-buttons">
          <button data-mm-label="保存备料" type="submit" disabled={disabled || !hasContent(editor.draft)}>保存备料</button>
          <button data-mm-label="取消编辑备料" type="button" disabled={pending}
            onClick={() => { edit(undefined); fail('') }}>取消编辑</button>
          <small>{choices.selected.length} 项已选</small>
        </div>
      </LocalForm> : <div className="pitch-buttons">
        <button type="button" data-mm-label={note ? '编辑备料' : '开始备料'} disabled={disabled}
          onClick={() => { ask(undefined); fail(''); edit({ draft: notesFor(row, note), stamp: note?.stamp }) }}>
          {note ? '编辑备料' : '开始备料'}
        </button>
        <button type="button" data-mm-label="复制备料" onClick={() => void output(true)} disabled={disabled}>
          <Copy size={14} aria-hidden />复制备料
        </button>
        <button type="button" data-mm-label="导出备料" onClick={() => void output(false)} disabled={disabled}>
          <Download size={14} aria-hidden />导出 Markdown
        </button>
        {note && !confirm && <button type="button" data-mm-label="移除我的备料" disabled={disabled}
          onClick={() => ask(note.stamp)}>移除我的备料</button>}
        {confirm && <span className="pitch-buttons" role="group" aria-label="确认移除我的备料">
          只移除自己保存的备料？
          <button type="button" disabled={disabled} data-mm-label="确认移除备料" onClick={() => void remove()}>确认移除</button>
          <button type="button" disabled={pending} data-mm-label="取消移除备料" onClick={() => ask(undefined)}>取消</button>
        </span>}
      </div>}
      {failure && <p role="alert">{failure} <button type="button" onClick={() => {
        void reload()
        refresh()
      }}>重新读取</button></p>}
      {([['随题原件', row.originals], ['补查线索，尚未核实能否支持观点', row.leads]] as const).map(([label, rows]) =>
        !!rows.length && <section key={label}>
          <h4>{label} · {rows.length}</h4>
          {rows.map(entry => <div key={entry.key} className="pitch-evidence">
            {select(entry.key, entry.title)}
            <a data-mm-label={entry.title} href={entry.url}>{entry.title} ↗</a>
          </div>)}
        </section>)}
      {row.unresolved > 0 && <small>{row.unresolved} 条备料线索未能匹配已登记的原件。</small>}
      {row.excerpts.length > 0 && <section>
        <h4>选自当前原文</h4>
        <small>送到写作前会再次核对并请你确认。只发送所选摘录。</small>
        {row.excerpts.map(entry => <div key={entry.key} className="pitch-excerpt">
          <div className="pitch-evidence">
            {select(entry.key, entry.label)}
            <strong>{entry.label}</strong>
            <button type="button" data-mm-label={'送到写作 · ' + entry.label}
              disabled={pending} onClick={() => void perform(async () => {
                await sendExcerpt(call, row, entry)
                notify('这段原文已加入写作待引用')
              })}>
              <Send size={13} aria-hidden />送到写作
            </button>
          </div>
          <p>{entry.text}</p>
        </div>)}
      </section>}
      {editor && row.excerpts.length + count > 2 && <div className="pitch-buttons">
        <button type="button" data-mm-label="保存已选材料" disabled={disabled || !hasContent(editor.draft)}
          onClick={() => void save()}>保存备料 · 已选 {choices.selected.length} 项</button>
      </div>}
    </div>}
  </details>
}
