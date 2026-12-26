import { SendToWriting } from './SendToWriting'
import { useReaderHost, type HostCall } from '../../host'
import { citationUrl } from '../../../writing-ui/hci/citations'
import { LocalForm } from '../../../writing-ui/writing/ui/Controls'
import { useContext, useRef, useState, type ReactNode } from 'react'
import { BookMarked, Check, Link2 } from 'lucide-react'
import { writingURL, WRITING_PATH } from '../../../writing-ui/writing/routes'
import { useReaderNavigation } from '../runtime/client-router'
import { Edition, queryLinks, resolvePins, useLookup, useResolved, verifyPin } from '../../../writing-ui/agentos/ui/links/client'
import { useLocalPins } from '../../../writing-ui/agentos/ui/links/identity'
import { linkPair, setMaterial, updateShelf, useShelf, useShelfWarning } from '../../../writing-ui/agentos/ui/links/store'
import {
  kindOf,
  missingLabels,
  pathOf,
  pinKey,
  samePin,
  type Match,
  type Pin,
  type Related,
  type Relation,
  type Resolution,
  type Target,
} from '../../../writing-ui/agentos/ui/links/types'

export function ShelfWarning() {
  const { call } = useReaderHost()
  const warning = useShelfWarning()
  return warning ? (
    <p role="alert">
      {warning}{' '}
      <button type="button" data-mm-label="重读本机关联" onClick={() => void updateShelf(undefined, call)}>
        重新读取
      </button>
    </p>
  ) : null
}

export function Retry({ retry }: { retry: () => void }) {
  return (
    <div role="status" className="lk-hint">
      暂时无法核对资料。
      <button type="button" data-mm-label="重新核对资料" onClick={retry}>
        重试
      </button>
    </div>
  )
}

const referenceURL = (pin: Pin) => pathOf(pin) || (pin.space === 'paper' ? citationUrl(pin.id) : '')

export function CheckedLink({ pin, children }: { pin: Pin; children?: ReactNode }) {
  const nav = useReaderNavigation()
  const { check } = useContext(Edition)
  const [error, setError] = useState('')
  const anchor = useRef<HTMLAnchorElement>(null)
  async function open() {
    const el = anchor.current
    setError('')
    try {
      await check()
      const current = await verifyPin(pin)
      if (current.pin && el?.isConnected && !el.closest('[hidden]')) nav.push(referenceURL(current.pin))
    } catch {
      setError('原条目不可用或版本有变，请重新核对。')
    }
  }
  return (
    <>
      <a
        ref={anchor}
        data-mm-label={'查看' + kindOf(pin) + ' ' + pin.title}
        href={referenceURL(pin)}
        onClick={(e) => {
          e.preventDefault()
          void open()
        }}
      >
        {children || pin.title}
      </a>
      {error && <span role="alert">{error}</span>}
    </>
  )
}

export function RecordLabel({ pin, current }: { pin: Pin; current?: Resolution }) {
  return (
    <div className="lk-label">
      <small>
        {kindOf(pin)} {pin.day}
        {current?.status === 'moved' && ' · 已按相同内容定位新编号'}
      </small>
      {current?.pin ? <CheckedLink pin={current.pin} /> : <span>{pin.title}</span>}
      {!current && <small>正在核对…</small>}
      {current && !current.pin && (
        <small className="lk-warning">
          {missingLabels[current.status as keyof typeof missingLabels]} · 保留原记录
        </small>
      )}
      {current?.passages?.[0] && (
        <small>
          {current.passages[0].label} · {current.passages[0].text.slice(0, 100)}
        </small>
      )}
    </div>
  )
}

function AddMaterial({ target, local }: { target: Target; local: ReturnType<typeof useLocalPins> }) {
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const { found, pending, failed, retry } = local
  const { writingAvailable, call, sharedDesk } = useReaderHost()
  const action = found ? (writingAvailable ? '已加到写作' : sharedDesk ? '已加入共享书桌' : '已加入本项目素材') : '加入写作素材'
  const { check } = useContext(Edition)
  async function toggle() {
    wait(true)
    warn('')
    try {
      if (found) {
        await updateShelf(setMaterial(found, false), call)
        return
      }
      await check()
      const [r] = await resolvePins([target])
      if (!r.pin || (target.title && !target.hash && r.pin.title !== target.title)) {
        warn('原条目有变化，请刷新后再加入。')
        return
      }
      await updateShelf(setMaterial(r.pin, true), call)
    } catch {
      warn('暂时无法核对素材，请稍后重试。')
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={busy || pending || failed}
        aria-pressed={!!found}
        data-mm-label={action}
        title={found ? '从素材中移除' : writingAvailable ? '加入写作素材，在编辑器中核对后使用' : sharedDesk ? '保存到已关联的书桌。' : '保存到本项目。跨项目引用请用“加入待引用”。'}
        onClick={() => void toggle()}
      >
        {found ? <Check size={14} /> : <BookMarked size={14} />} {busy || pending ? '核对中…' : action}
      </button>
      {failed && <Retry retry={retry} />}
      {!writingAvailable && (found ? <>
        <a data-mm-label={sharedDesk ? '查看共享素材' : '查看本项目素材'} href="/desk?view=links">{sharedDesk ? '查看共享素材' : '查看项目素材'}</a>
        <SendToWriting pin={found} />
      </> : <small>{sharedDesk ? '素材在已关联的项目中可见' : '素材仅保存在本项目'}</small>)}
      {found && writingAvailable && (
        <a data-mm-label="去写作" href={WRITING_PATH}>
          去写作 →
        </a>
      )}
      {error && <small role="alert">{error}</small>}
    </>
  )
}

function Matches({
  rows,
  title,
  from,
  connected,
}: {
  rows?: Match[]
  title: string
  from: Pin
  connected?: Set<string>
}) {
  const { call } = useReaderHost()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function keep(to: Pin) {
    setSaving(true)
    setError('')
    try {
      const [a, b] = await resolvePins([from, to])
      if (!a.pin || !b.pin || samePin(a.pin, b.pin)) throw Error()
      await updateShelf(linkPair(a.pin, b.pin), call)
    } catch {
      setError('条目已变化或暂不可用，请刷新后再保存关联。')
    } finally {
      setSaving(false)
    }
  }
  const [all, show] = useState(false)
  if (!rows?.length) return null
  return (
    <div className="lk-group">
      <strong>{title}</strong>
      {error && <small role="alert">{error}</small>}
      {(all ? rows : rows.slice(0, 4)).map(({ pin, reason, preview }) => (
        <div className="lk-row lk-match" key={pinKey(pin)}>
          <div className="lk-label">
            <small>
              {kindOf(pin)} · {reason}
              {pin.day && ' · ' + pin.day}
            </small>
            <CheckedLink pin={pin} />
            {preview && <small>{preview}</small>}
          </div>
          {connected?.has(pinKey(pin)) ? (
            <small>已关联</small>
          ) : (
            <button
              type="button"
              data-mm-label={'保存关联' + pin.title}
              disabled={saving || !connected}
              onClick={() => void keep(pin)}
            >
              保存关联
            </button>
          )}
        </div>
      ))}
      {rows.length > 4 && (
        <button type="button" data-mm-label={'展开或收起' + title} onClick={() => show(!all)}>
          {all ? '收起' : '再看 ' + (rows.length - 4) + ' 条'}
        </button>
      )}
    </div>
  )
}

type CheckPin = (p: Pin) => boolean

export async function connectMaterials(
  call: HostCall, from: Pin, to: Pin, note: string, relations: Relation[], matches: CheckPin,
) {
  const [a, b] = await resolvePins([from, to])
  if (!a.pin || !b.pin || samePin(a.pin, b.pin)) throw Error('资料已失效或指向同一条目。')
  const related = relations.filter(r => matches(r.from) || matches(r.to))
  const previous = related.map(r => matches(r.from) ? r.to : r.from)
  const verified = await resolvePins(previous)
  const other = b.pin
  const i = verified.findIndex(r => r.pin && samePin(r.pin, other))
  // 搜索行可能携带 preview: undefined。新关联只保存核验后的双方，已有关系保留原始键。
  const change = i < 0 ? linkPair(a.pin, other, note) : linkPair(related[i].from, related[i].to, note)
  return await updateShelf(change, call) ? other : null
}

function Attach({ from, matches }: { from: Pin; matches: CheckPin }) {
  const { call } = useReaderHost()
  const [group, setGroup] = useState('reader')
  const [text, setText] = useState('')
  const [q, search] = useState('')
  const [note, setNote] = useState('')
  const [message, say] = useState('')
  const [busy, setBusy] = useState(false)
  const { result, failed, retry } = useLookup(
    group + ':' + q,
    () => queryLinks<(Pin & { preview?: string })[]>('search', q, group),
    !!q,
  )
  const shelf = useShelf()
  const targets = q ? (result ?? []) : shelf.materials.slice(0, 8)
  const choices = targets.filter((t) => !matches(t))
  async function connect(to: Pin) {
    if (busy) return
    setBusy(true)
    try {
      const other = await connectMaterials(call, from, to, note, shelf.relations, matches)
      if (other) {
        say('已双向关联「' + other.title + '」')
        setNote('')
        setText('')
        search('')
      }
    } catch {
      say('资料有变化，请重新查找。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="lk-attach">
      <summary data-mm-label="手动关联研究或资料">手动关联研究或资料</summary>
      <LocalForm
        onSubmit={(e) => {
          e.preventDefault()
          say('')
          search(text.trim())
          if (q && q === text.trim()) retry()
        }}
      >
        <select
          data-mm-label="关联范围"
          aria-label="关联范围"
          value={group}
          onChange={(e) => {
            setGroup(e.target.value)
            search('')
            say('')
          }}
        >
          <option value="reader">阅读库</option>
          <option value="research">研究与判断</option>
          <option value="finding">新发现</option>
          <option value="entity">关注档案</option>
          <option value="paper">HCI 论文</option>
        </select>
        <input
          data-mm-label="查找关联对象"
          aria-label="查找关联对象"
          placeholder={group === 'paper' ? '论文标题或 DOI' : group === 'research' ? '标题或问题编号' :
            group === 'finding' ? '发现标题' : group === 'entity' ? '人物或机构名称' : '输入至少两个字'}
          value={text}
          maxLength={80}
          onChange={(e) => {
            setText(e.target.value)
            search('')
            say('')
          }}
        />
        <button type="submit" data-mm-label="查找关联" disabled={text.trim().length < 2}>
          查找
        </button>
      </LocalForm>
      {failed ? (
        <Retry retry={retry} />
      ) : q && !result ? (
        <small>查找中…</small>
      ) : q && !choices.length ? (
        <small>未找到其他条目</small>
      ) : null}
      {message && <div role="status">{message}</div>}
      {!!choices.length && (
        <>
          <input
            aria-label="关联理由"
            data-mm-label="关联理由"
            value={note}
            maxLength={240}
            placeholder="为什么关联？（可选）"
            onChange={(e) => setNote(e.target.value)}
          />
          {!q && <small>从最近的写作素材中选取</small>}
          {choices.map((p) => (
            <div className="lk-row" key={pinKey(p)}>
              <div className="lk-label">
                <small>
                  {kindOf(p)} · {p.day}
                </small>
                <CheckedLink pin={p} />
                {'preview' in p && typeof p.preview === 'string' && <small>{p.preview}</small>}
              </div>
              <button type="button" disabled={busy} data-mm-label={'关联' + p.title} onClick={() => void connect(p)}>
                <Link2 size={14} />
                关联
              </button>
            </div>
          ))}
        </>
      )}
    </details>
  )
}

function DocumentLinks({ matches }: { matches: CheckPin }) {
  const { writingAvailable } = useReaderHost()
  const shelf = useShelf()
  const uses = shelf.uses.filter((u) => matches(u.pin))
  const posts = shelf.posts.filter((p) => p.state === 'published' && p.sources.some(matches))
  const docs = [...new Map(uses.map((u) => [u.doc.id, u.doc])).values()]
  if (!writingAvailable || (!docs.length && !posts.length)) return null
  return (
    <div className="lk-group">
      <strong>用于哪些文章</strong>
      {docs.map((doc) => (
        <div className="lk-label" key={doc.id}>
          <small>{uses.some((u) => u.doc.id === doc.id && u.marker) ? '正文已引用' : '写作参考'}</small>
          <a href={writingURL(doc.id)} data-mm-label={'打开文章' + doc.name}>
            {doc.name}
          </a>
        </div>
      ))}
      {posts.map((post) => (
        <a
          key={post.id}
          data-mm-label={'查看已发布文章' + post.doc.name}
          href={writingURL(post.doc.id)}
        >
          {post.day} · {post.doc.name} · 查看已发布文章 →
        </a>
      ))}
    </div>
  )
}

function Connections({
  pin,
  matches,
  data,
  children,
}: {
  pin: Pin
  matches: CheckPin
  data: Related
  children: ReactNode
}) {
  const { call } = useReaderHost()
  const shelf = useShelf()
  const pairs = shelf.relations.filter((r) => matches(r.from) || matches(r.to))
  const others = pairs.map((r) => (matches(r.from) ? r.to : r.from))
  const { result, failed, retry } = useResolved(others)
  const connected =
    result || !others.length ? new Set(result?.flatMap((r) => (r.pin ? [pinKey(r.pin)] : []))) : undefined
  return (
    <>
      <DocumentLinks matches={matches} />
      {!!pairs.length && (
        <div className="lk-group">
          <strong>我关联的资料</strong>
          {failed && <Retry retry={retry} />}
          {pairs.map((r, i) => (
            <div className="lk-row" key={pinKey(r.from) + pinKey(r.to)}>
              <div>
                <RecordLabel pin={others[i]} current={result?.[i]} />
                {r.note && <small>{r.note}</small>}
              </div>
              <button
                type="button"
                data-mm-label={'解除与' + others[i].title + '的关联'}
                onClick={() => void updateShelf(linkPair(r.from, r.to, '', false), call)}
              >
                解除
              </button>
            </div>
          ))}
        </div>
      )}
      <Matches title="同源与已登记关系" rows={data.known} from={pin} connected={connected} />
      {children}
      <Matches title="相关线索 · 仅供对照" rows={data.candidates} from={pin} connected={connected} />
    </>
  )
}

function Details({ target, matches }: { target: Target; matches: CheckPin }) {
  const key = JSON.stringify(target)
  const primary = useLookup(key, () => queryLinks<Related>('related', target, 'primary'))
  const pin = primary.result?.pin
  const full = useLookup(key, () => queryLinks<Related>('related', pin), !!pin)
  const data = full.result ?? primary.result
  if (primary.failed) return <Retry retry={primary.retry} />
  if (!data) return <small role="status">正在核对来源…</small>
  if (!data.pin || (target.title && !target.hash && data.pin.title !== target.title))
    return <small role="alert">资料已变化或不可用，请刷新后核对。</small>
  const current = data.pin
  const identifies = (p: Pin) => samePin(current, p) || matches(p)
  return (
    <div className="lk-body">
      <Connections pin={current} matches={identifies} data={data}>
        {full.failed ? (
          <Retry retry={full.retry} />
        ) : !full.result ? (
          <small role="status">正在本机查找相近材料…</small>
        ) : !data.known?.length && !data.candidates?.length ? (
          <small>暂未找到可核对的关联。</small>
        ) : null}
      </Connections>
      {!!data.known?.length && <small>同源材料不重复计作独立证据。共用来源不代表结论一致。</small>}
      <Attach from={current} matches={identifies} />
    </div>
  )
}

export function LibraryLinks({ target, compact = false }: { target: Target; compact?: boolean }) {
  const [open, setOpen] = useState(false)
  const shelf = useShelf()
  const local = useLocalPins(target)
  const { matches } = local
  const linked =
    shelf.relations.some((r) => matches(r.from) || matches(r.to)) ||
    shelf.uses.some((r) => matches(r.pin)) ||
    shelf.posts.some((p) => p.state === 'published' && p.sources.some(matches))
  return (
    <div className="lk">
      <div className="lk-tools">
        <button
          type="button"
          data-mm-label="关联与使用记录"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Link2 size={14} /> {open ? '收起关联' : linked ? '关联与使用记录' : '查找关联'}
        </button>
        {target.space !== 'paper' && (!compact || open) && <AddMaterial target={target} local={local} />}
      </div>
      {open && <Details key={JSON.stringify(target)} target={target} matches={matches} />}
      {(!compact || open) && <ShelfWarning />}
    </div>
  )
}
