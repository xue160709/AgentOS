import { useEffect, useRef, useState } from 'react'
import { call, Dialog, message, useCopy } from './common'
type Row = { id: number; content: string; revision: string; keywords: string[] }
type Library = Record<string, Row[]>
export function Legacy({ close, extract }: { close: () => void; extract: (body: string) => void }) {
  const { tr } = useCopy()
  const [table, setTable] = useState('memory')
  const [library, setLibrary] = useState<Library>({})
  const [query, setQuery] = useState('')
  const [sql, setSql] = useState('SELECT id, content FROM memory LIMIT 20')
  const [json, setJson] = useState('')
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<Row>()
  const [busy, setBusy] = useState(false)
  const [deleting, confirm] = useState(false)
  const seq = useRef(0)
  async function run(req: Record<string, unknown>) {
    const token = ++seq.current
    setError('')
    setBusy(true)
    try {
      if (req.op === 'query') {
        setJson('')
        const r = await call<{ data: unknown }>('legacy_local', { request: req })
        if (token === seq.current) setJson(JSON.stringify(r.data, null, 2))
      } else {
        if (req.op !== 'snapshot') {
          await call('legacy_local', { request: req })
          setDraft(undefined)
          confirm(false)
        }
        const next = await call<Library>('legacy_local', { request: { op: 'snapshot' } })
        if (token === seq.current) setLibrary(next)
      }
    } catch (e) {
      if (token === seq.current) setError(message(e))
    } finally {
      if (token === seq.current) setBusy(false)
    }
  }
  useEffect(() => {
    void run({ op: 'snapshot' })
    return () => {
      seq.current++
    }
  }, [])
  return (
    <Dialog title={tr('旧版资料库', 'Legacy library')} close={close}>
      {error && <div role="alert">{error}</div>}
      <div className="mem-buttons">
        <select
          data-mm-sensitive="true"
          data-mm-label={tr('资料表', 'Table')}
          disabled={busy || !!draft}
          value={table}
          onChange={(e) => {
            setTable(e.target.value)
            setSql('SELECT id, content FROM ' + e.target.value + ' LIMIT 20')
          }}
        >
          {Object.entries(library).map(([key, rows]) => (
            <option key={key} value={key}>
              {key} · {rows.length}
            </option>
          ))}
        </select>
        <input
          data-mm-sensitive="true"
          data-mm-label={tr('搜索内容或关键词', 'Search text or tags')}
          placeholder={tr('搜索内容或关键词', 'Search text or tags')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          data-mm-sensitive="true"
          data-mm-label={tr('新增', 'New')}
          disabled={!!draft || busy}
          onClick={() => setDraft({ id: 0, revision: '', content: '', keywords: [] })}
        >
          {tr('新增', 'New')}
        </button>
      </div>
      {draft ? (
        <>
          <textarea
            data-mm-sensitive="true"
            data-mm-label={tr('旧版正文', 'Legacy entry')}
            rows={6}
            value={draft.content}
            onChange={(e) => setDraft({ ...draft, content: e.target.value })}
          />
          <input
            data-mm-sensitive="true"
            data-mm-label={tr('关键词', 'Tags')}
            value={draft.keywords.join(',')}
            placeholder={tr('关键词，以逗号分隔', 'Comma-separated tags')}
            onChange={(e) => setDraft({ ...draft, keywords: e.target.value.split(/[,，]/) })}
          />
          <div className="mem-buttons">
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('取消', 'Cancel')}
              disabled={busy}
              onClick={() => {
                setDraft(undefined)
                confirm(false)
              }}
            >
              {tr('取消', 'Cancel')}
            </button>
            {!!draft.id && (
              <button
                data-mm-sensitive="true"
                data-mm-label={deleting ? tr('确认永久删除', 'Confirm permanent deletion') : tr('删除', 'Delete')}
                disabled={busy}
                onClick={() =>
                  deleting ? void run({ op: 'delete', table, id: draft.id, revision: draft.revision }) : confirm(true)
                }
              >
                {deleting ? tr('确认永久删除', 'Confirm permanent deletion') : tr('删除', 'Delete')}
              </button>
            )}
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('保存', 'Save')}
              className="mem-primary"
              disabled={busy || !draft.content.trim()}
              onClick={() =>
                void run({
                  id: draft.id,
                  revision: draft.revision,
                  content: draft.content,
                  op: draft.id ? 'edit' : 'add',
                  table,
                  keywords: draft.keywords.map((s) => s.trim()).filter(Boolean),
                })
              }
            >
              {tr('保存', 'Save')}
            </button>
          </div>
        </>
      ) : (
        <>
          <details>
            <summary data-mm-sensitive="true" data-mm-label={tr('只读 SQL 查询', 'Read-only SQL')}>
              {tr('只读 SQL 查询', 'Read-only SQL')}
            </summary>
            <textarea
              data-mm-sensitive="true"
              data-mm-label={tr('查询语句', 'SQL statement')}
              rows={3}
              value={sql}
              onChange={(e) => setSql(e.target.value)}
            />
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('查询', 'Query')}
              disabled={busy}
              onClick={() => void run({ op: 'query', sql })}
            >
              {tr('查询', 'Query')}
            </button>
            {json && (
              <>
                <button
                  data-mm-sensitive="true"
                  data-mm-label={tr('复制', 'Copy')}
                  onClick={() => void navigator.clipboard.writeText(json).catch((e) => setError(message(e)))}
                >
                  {tr('复制', 'Copy')}
                </button>
                <button
                  data-mm-sensitive="true"
                  data-mm-label={tr('下载 JSON', 'Download JSON')}
                  onClick={() => {
                    const a = document.createElement('a')
                    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
                    a.download = 'memory-query.json'
                    a.click()
                    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
                  }}
                >
                  {tr('下载 JSON', 'Download JSON')}
                </button>
                <pre>{json}</pre>
              </>
            )}
          </details>
          {(library[table] ?? [])
            .filter((row) =>
              [row.content, ...row.keywords].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
            )
            .map((row) => (
              <section key={row.id}>
                <p>{row.content}</p>
                <small>{row.keywords.join(' · ')}</small>
                <button data-mm-sensitive="true" data-mm-label={tr('编辑', 'Edit')} onClick={() => setDraft(row)}>
                  {tr('编辑', 'Edit')}
                </button>
                <button
                  data-mm-sensitive="true"
                  data-mm-label={tr('摘入个人记忆', 'Save excerpt')}
                  onClick={() => extract(row.content)}
                >
                  {tr('摘入个人记忆', 'Save excerpt')}
                </button>
              </section>
            ))}
        </>
      )}
    </Dialog>
  )
}
