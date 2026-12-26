import { useEffect, useState } from 'react'
import type { MemoryNote } from '../../memory-contract'
import { call, Dialog, message, types, useCopy } from './common'

export const profileTag = '个人画像'
const normalized = (body: string) => body.trim().replace(/\r\n?/g, '\n')
type Row = { name: string; title: string; body: string; kind: string; issue: string; selected: boolean }

async function readFile(file: File): Promise<Row> {
  const title = file.name.replace(/\.(md|markdown)$/i, '').trim()
  const row = { name: file.name, title, body: '', kind: 'identity', issue: '', selected: false }
  if (!/\.(md|markdown)$/i.test(file.name)) return { ...row, issue: 'format' }
  if (file.size > 65536) return { ...row, issue: 'size' }
  if (!title || [...title].length > 120 || /\p{Cc}/u.test(title)) return { ...row, issue: 'title' }
  try {
    const body = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).trim()
    if (body && !body.includes('\0')) return { ...row, body, selected: true }
  } catch {
    /* Invalid UTF-8 or unreadable file. */
  }
  return { ...row, issue: 'invalid' }
}

export function ProfileImport({
  files,
  cards,
  close,
  saved,
}: {
  files: File[]
  cards: MemoryNote[]
  close: () => void
  saved: (first?: MemoryNote) => Promise<void>
}) {
  const { tr, label } = useCopy()
  const [initialCards] = useState(cards)
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const issues: Record<string, string> = {
    format: tr('只支持 Markdown', 'Markdown only'),
    size: tr('超过 64 KB', 'Over 64 KB'),
    title: tr('文件名无效或超过 120 字', 'Invalid or long filename'),
    invalid: tr('空文件或无法读取 UTF-8', 'Empty or unreadable UTF-8'),
    duplicate: tr('内容重复，已跳过', 'Duplicate, skipped'),
    done: tr('已导入', 'Imported'),
  }
  useEffect(() => {
    let cancelled = false
    const existing = initialCards.filter(
      (c) => c.source === 'bank' && !c.scopeId && ['private', 'shared'].includes(c.status),
    )
    const seen = new Set(existing.map((c) => normalized(c.body)))
    void Promise.all(files.map(readFile)).then((items) => {
      if (cancelled) return
      setRows(
        items.map((row) => {
          if (row.issue) return row
          const key = normalized(row.body)
          if (seen.has(key)) return { ...row, selected: false, issue: 'duplicate' }
          seen.add(key)
          return row
        }),
      )
    })
    return () => {
      cancelled = true
    }
  }, [files, initialCards])
  const count = rows.filter((r) => r.selected).length
  const update = (index: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))
  async function submit() {
    setBusy(true)
    setError('')
    let first: MemoryNote | undefined
    try {
      for (const [index, row] of rows.entries()) {
        if (!row.selected) continue
        const note = await call<MemoryNote>('memory_change', {
          scopeId: '',
          change: {
            op: 'create',
            shared: false,
            pinned: false,
            links: [],
            content: { title: row.title, kind: row.kind, project: profileTag, body: row.body },
          },
        })
        if (!first || (first.kind !== 'identity' && note.kind === 'identity')) first = note
        update(index, { selected: false, issue: 'done' })
      }
      await saved(first)
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={tr('导入 Markdown', 'Import Markdown')}
      close={() => {
        if (!busy) close()
      }}
    >
      <p>
        {tr(
          '每个文件保存为一条仅自己可见的画像。文件名作为标题，同名另存，原文件不变。',
          'Each file becomes a private profile entry. Matching names are saved separately. Originals stay unchanged.',
        )}
      </p>
      {!rows.length && <p>{tr('正在读取…', 'Reading…')}</p>}
      <div data-mm-sensitive="true" className="mem-import">
        {rows.map((row, i) => (
          <div key={i}>
            <label title={row.name}>
              <input
                data-mm-sensitive="true"
                data-mm-label={tr('选择文件', 'Select file')}
                type="checkbox"
                checked={row.selected}
                disabled={busy || !!row.issue}
                onChange={(e) => update(i, { selected: e.target.checked })}
              />
              <span>{row.name}</span>
            </label>
            {row.issue ? (
              <small>{issues[row.issue]}</small>
            ) : (
              <select
                data-mm-sensitive="true"
                data-mm-label={tr('分类', 'Type')}
                aria-label={tr('分类', 'Type') + ' · ' + row.name}
                value={row.kind}
                disabled={busy || !row.selected}
                onChange={(e) => update(i, { kind: e.target.value })}
              >
                {types.map((k) => (
                  <option key={k} value={k}>
                    {label(k)}
                  </option>
                ))}
              </select>
            )}
          </div>
        ))}
      </div>
      {error && <div role="alert">{error}</div>}
      <footer>
        <button data-mm-sensitive="true" data-mm-label={tr('关闭','Close')} disabled={busy} onClick={close}>
          {tr('关闭', 'Close')}
        </button>
        <button
          data-mm-sensitive="true"
          data-mm-label={tr('导入画像', 'Import profile')}
          className="mem-primary"
          disabled={busy || !count}
          onClick={() => void submit()}
        >
          {busy ? tr('正在导入…', 'Importing…') : tr('导入 ' + count + ' 条', 'Import ' + count)}
        </button>
      </footer>
    </Dialog>
  )
}
