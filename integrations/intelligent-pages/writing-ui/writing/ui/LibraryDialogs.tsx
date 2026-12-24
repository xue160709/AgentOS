import { useRef, useState } from 'react'
import { FolderPlus, Headphones, MinusCircle } from 'lucide-react'
import { articleName, message, type CreateInput, type Kind, type Library, type Mount } from '../contract'
import { Button, Modal, LocalForm } from './Controls'
import { desktop } from './client'
import type { Destination } from './tree'

export function FolderManager({
  library,
  refresh,
  update,
  close,
}: {
  library: Library
  refresh: () => void
  update: (next: Library) => void
  close: () => void
}) {
  const [confirming, setConfirming] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function change(kind: Kind, remove?: Mount) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const next = remove ? await desktop().removeFolder(remove.id) : await desktop().addFolder(kind)
      if (next) update(next)
      setConfirming(undefined)
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="管理文件夹" onClose={close} busy={busy}>
      <p>调整仅在桌面端生效。移除文件夹会将它从资料库隐藏，磁盘文件保留。</p>
      <div className="wr-folder-list">
        {library.mounts.map((mount) => (
          <div className="wr-folder-setting" key={mount.id}>
            <div>
              <strong>{mount.name}</strong>
              <span className="wr-muted"> · {mount.kind === 'podcast' ? '播客' : '文章'}</span>
              {mount.readonly && <span className="wr-muted"> · 只读</span>}
              {!mount.available && <span className="wr-warning"> · 不可用</span>}
              <small>{mount.path}</small>
            </div>
            {mount.managed ? null : confirming === mount.id ? (
              <>
                <Button label="取消移除" caption="取消" disabled={busy} onClick={() => setConfirming(undefined)} />
                <Button
                  label="确认移除"
                  caption="移除"
                  className="wr-danger"
                  disabled={busy}
                  onClick={() => void change(mount.kind, mount)}
                />
              </>
            ) : (
              <Button
                icon={MinusCircle}
                label={'移除 ' + mount.name}
                disabled={busy}
                onClick={() => setConfirming(mount.id)}
              />
            )}
          </div>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button
          label="添加文章文件夹"
          icon={FolderPlus}
          caption="添加文章"
          disabled={busy}
          onClick={() => void change('article')}
        />
        <Button
          label="添加播客文件夹"
          icon={Headphones}
          caption="添加播客"
          disabled={busy}
          onClick={() => void change('podcast')}
        />
        <Button label="刷新资料库" caption="刷新资料库" disabled={busy} onClick={refresh} />
        <Button label="完成" className="wr-primary" caption="完成" onClick={close} disabled={busy} />
      </footer>
    </Modal>
  )
}

export function NewArticle({
  file,
  destinations,
  preferred,
  addFolder,
  create,
  close,
}: {
  file?: File
  destinations: Destination[]
  preferred?: string
  addFolder: () => void
  create: (input: CreateInput) => Promise<void>
  close: () => void
}) {
  const [name, setName] = useState(file?.name.replace(/\.md$/i, '') ?? '')
  const [directory, setDirectory] = useState(destinations.find(d => d.id === preferred)?.id || (destinations.length === 1 ? destinations[0].id : ''))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  async function submit() {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      if (file && !/\.md$/i.test(file.name)) throw new Error('请选择 .md 文件。')
      if (file && file.size > 16 * 1024 * 1024) throw new Error('请选择 16 MB 以内的 Markdown 文件。')
      const title = articleName(name)
      const text = file
        ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
        : undefined
      await create({ name: title, directory, text })
    } catch (error) {
      setError(error instanceof TypeError && file ? '请选择 UTF-8 编码的 Markdown 文件。' : message(error))
    } finally {
      setBusy(false)
      running.current = false
    }
  }
  const action = file ? '导入' : '创建并编辑'
  return (
    <Modal title={file ? '导入 Markdown' : '新建文章'} onClose={close} busy={busy}>
      {file && <p>将「{file.name}」复制到所选目录，原文件保留。</p>}
      <LocalForm
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <label>
          保存位置
          <select
            data-mm-label="保存位置"
            aria-label="保存位置"
            value={directory}
            disabled={busy}
            onChange={(e) => setDirectory(e.target.value)}
          >
            <option value="">请选择文件夹</option>
            {destinations.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        {!destinations.length && (
          <Button label="添加文件夹" caption="添加文件夹" icon={FolderPlus} onClick={addFolder} />
        )}
        <label>
          文件名
          <span className="wr-name">
            <input
              data-mm-label="文件名"
              aria-label="文件名"
              data-initial
              placeholder="输入文章名称"
              required
              value={name}
              onChange={(e) => {
                setName(e.target.value.replace(/\.md$/i, ''))
                setError('')
              }}
              disabled={busy}
            />
            <span>.md</span>
          </span>
        </label>
        {error && <p role="alert">{error}</p>}
        <footer>
          <Button label="取消" caption="取消" onClick={close} disabled={busy} />
          <Button
            type="submit"
            label={action}
            className="wr-primary"
            caption={action}
            disabled={busy || !directory || !name.trim()}
          />
        </footer>
      </LocalForm>
    </Modal>
  )
}

export function Unsaved({
  cancel,
  discard,
  save,
  copyOnly,
}: {
  cancel: () => void
  discard: () => void
  save: () => Promise<void>
  copyOnly: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <Modal title="要保存修改吗？" onClose={cancel} busy={busy}>
      <p>放弃修改后，未保存的文字和粘贴的图片将丢失。</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button label="放弃修改" caption="放弃修改" className="wr-danger" disabled={busy} onClick={discard} />
        <Button label="返回编辑" caption="返回编辑" disabled={busy} onClick={cancel} />
        <Button
          label={copyOnly ? '另存副本并继续' : '保存并继续'}
          caption={copyOnly ? '另存副本并继续' : '保存并继续'}
          className="wr-primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              await save()
            } catch (error) {
              setError(message(error))
            } finally {
              setBusy(false)
            }
          }}
        />
      </footer>
    </Modal>
  )
}

export function SaveCopy({ name, save, close, destinations, managed }: {
  name: string
  destinations: Destination[]
  managed?: string
  save: (name: string, directory?: string) => Promise<void>
  close: () => void
}) {
  const [directory, setDirectory] = useState('')
  const options = destinations.filter(item => item.id !== managed)
  const [title, setTitle] = useState(() => name + ' - 副本')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit() {
    if (busy) return
    setBusy(true)
    try {
      await save(articleName(title), directory || undefined)
      close()
    } catch (error) {
      setError(message(error))
    } finally { setBusy(false) }
  }
  return <Modal title="另存副本" onClose={close} busy={busy}>
    <p>原文件保留，之后在副本上继续编辑。{directory ? '写入所选目录前会请求确认。' : '副本默认保存在本机「我的草稿」。'}</p>
    <LocalForm onSubmit={e => { e.preventDefault(); void submit() }}>
      {!!options.length && <label>保存位置
        <select aria-label="副本保存位置" data-mm-label="副本保存位置" value={directory} disabled={busy}
          onChange={e => setDirectory(e.currentTarget.value)}>
          <option value="">我的草稿</option>
          {options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      <label>副本名称
        <span className="wr-name"><input aria-label="副本名称" data-mm-label="副本名称" data-initial value={title}
          onChange={e => setTitle(e.target.value)} disabled={busy} required />.md</span>
      </label>
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button label="取消" caption="取消" onClick={close} disabled={busy} />
        <Button type="submit" className="wr-primary" label="保存副本" caption="保存副本" disabled={!title.trim() || busy} />
      </footer>
    </LocalForm>
  </Modal>
}
