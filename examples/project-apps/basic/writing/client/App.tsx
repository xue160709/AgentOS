import { useEffect, useRef, useState } from 'react'
import { files, project, storage } from '@agentos/sdk'
import {
  Badge, Button, Editor, Empty, Icon, Input, ListItem, Loading, Markdown, Modal, Notice,
  Page, Row, Section, Split, Stack, Tabs, Text,
} from '@agentos/ui'

type Draft = { folder: string; name: string; original: string; text: string }
type Dialog = { kind: 'leave'; name: string } | { kind: 'copy' }
const archive = 'drafts'
const draftKey = (folder: string) => 'writing-draft-' + folder
const title = (file: string) => file.replace(/\.md$/i, '')

export default function App() {
  const [names, setNames] = useState<string[]>([])
  const [draft, setDraft] = useState<Draft>()
  const [view, setView] = useState('阅读')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [storageError, setStorageError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dialog, setDialog] = useState<Dialog>()
  const [filename, setFilename] = useState('')
  const serial = useRef(0)
  const writing = useRef(false)
  const backingUp = useRef(false)
  const queued = useRef<{ folder: string; value: Draft | null } | undefined>(undefined)
  const dirty = !!draft && draft.original !== draft.text

  // 输入期间仅缓存项目应用自己的草稿，合并高频输入，磁盘原稿只在明确保存时修改。
  async function cache(folder: string, value: Draft | null) {
    queued.current = { folder, value }
    if (backingUp.current) return
    backingUp.current = true
    try {
      while (queued.current !== undefined) {
        const item = queued.current
        queued.current = undefined
        try {
          await storage.set(draftKey(item.folder), item.value)
          setStorageError('')
        } catch {
          setStorageError('草稿缓存不可用，请在离开前保存。')
        }
      }
    } finally { backingUp.current = false }
  }

  async function open(name = '', restore = false) {
    if (writing.current) return
    const turn = ++serial.current
    setLoading(true)
    setMessage('')
    setError('')
    setDialog(undefined)
    try {
      const source = (await project.get()).folders.find(item => item.primary)
      if (!source?.available) throw new Error('主文件夹不可用，请检查项目设置。')
      const folder = source.id
      const list = await files.list(folder, archive)
      const index = list.filter(item => !item.directory && /\.md$/i.test(item.name))
        .map(item => item.name).sort((a, b) => a.localeCompare(b, 'zh'))
      const saved = restore ? await storage.get<Draft>(draftKey(folder)).catch(() => null) : null
      if (turn !== serial.current) return
      const previous = saved?.folder === folder && index.includes(saved.name) && typeof saved.text === 'string' &&
        typeof saved.original === 'string' ? saved : null
      const target = name || previous?.name || index[0]
      setNames(index)
      if (!target) { setDraft(undefined); return }
      const original = await files.readText(folder, archive + '/' + target)
      if (turn !== serial.current) return
      if (previous && previous.name === target && previous.text !== original) {
        setDraft(previous)
        setView('编辑')
        if (previous.original !== original) setError('原稿在外部发生变化。已保留草稿，可另存副本或重新读取原稿。')
        else setMessage('已恢复本地草稿。')
      } else {
        setDraft({ folder, name: target, original, text: original })
        setView('阅读')
        if (dirty || previous) void cache(folder, null)
      }
    } catch (reason) {
      if (turn === serial.current) setError(String(reason))
    } finally {
      if (turn === serial.current) setLoading(false)
    }
  }

  useEffect(() => {
    void open('', true)
    return () => { serial.current++ }
  }, [])

  function choose(name: string) {
    if (loading || writing.current) return
    if (dirty) setDialog({ kind: 'leave', name })
    else void open(name)
  }

  function edit(text: string) {
    if (!draft || writing.current) return
    const next = { ...draft, text }
    setMessage('')
    setDraft(next)
    void cache(next.folder, text === draft.original ? null : next)
  }

  async function save(copy?: string) {
    if (!draft || writing.current || loading) return
    const name = copy || draft.name
    if (copy && names.some(item => item.toLowerCase() === name.toLowerCase())) {
      setError('同名文件已存在，请换一个名称。')
      return
    }
    writing.current = true
    setSaving(true)
    setMessage('')
    setError('')
    setDialog(undefined)
    try {
      // 写回时把读取时的原文交给宿主比对。副本只允许新建，拒绝无条件覆盖。
      if (copy) await files.writeText(draft.folder, archive + '/' + name, draft.text)
      else await files.writeText(draft.folder, archive + '/' + name, draft.text, draft.original)
      setDraft({ ...draft, name, original: draft.text })
      if (copy) setNames([name, ...names])
      setMessage('已保存到 ' + archive + '/' + name)
      void cache(draft.folder, null)
    } catch (reason) {
      setError('没有写入文件，编辑内容已保留。' + String(reason))
    } finally {
      writing.current = false
      setSaving(false)
    }
  }

  const text = draft?.text || ''
  const words = text.replace(/\s/g, '').length
  const headings = text.match(/^#{1,6}\s+.+/gm) || []
  const copyName = title(filename.trim())
  const valid = !!copyName && !/^[.]|[\\/:*?"<>|\u0000-\u001f]/.test(copyName) && copyName.length <= 72
  const occupied = names.some(item => item.toLowerCase() === copyName.toLowerCase() + '.md')

  return <Page title="写作书桌" subtitle="本地文稿 · Markdown 样例" actions={
    <Row>
      <Button label="重新读取" disabled={loading || saving} onClick={() => choose(draft?.name || '')}><Icon name="refresh" />重新读取</Button>
      <Button disabled={!draft || loading || saving} onClick={() => {
        setFilename(title(draft!.name) + ' 副本')
        setDialog({ kind: 'copy' })
      }}>另存副本</Button>
      <Button variant="primary" disabled={!dirty || loading || saving} onClick={() => void save()}>{saving ? '保存中…' : '保存'}</Button>
    </Row>
  }>
    {error && <Notice tone="danger">{error}</Notice>}
    {storageError && <Notice tone="danger">{storageError}</Notice>}
    {message && <Notice>{message}</Notice>}
    <Split left={<Stack>
      <Section title="文稿" actions={<Badge>{names.length} 篇</Badge>}>
        {names.map(name => <ListItem key={name} title={title(name)} selected={draft?.name === name}
          onClick={() => { if (draft?.name !== name) choose(name) }} />)}
        {!names.length && !loading && <Empty>请在 drafts 文件夹里放入 Markdown 文稿。</Empty>}
      </Section>
      {headings.length > 1 && <Section title="文章目录">
        <Stack>{headings.map((item, i) => <Text key={i} tone={i ? 'muted' : undefined}>{item.replace(/^#+\s+/, '')}</Text>)}</Stack>
      </Section>}
    </Stack>} right={<Section title={draft?.name || '正文'} actions={
      <Tabs value={view} options={['阅读', '编辑']} onChange={setView} />
    }>
      {loading ? <Loading>正在读取文稿…</Loading> : !draft ? <Empty>请选择文稿。</Empty> : <Stack>
        <Row><Text tone="muted">{words} 字符 · 约 {Math.max(1, Math.ceil(words / 400))} 分钟阅读</Text>
          {dirty && <Badge>未保存</Badge>}</Row>
        {view === '编辑' ? <Editor label="Markdown 正文" value={text} onChange={edit} /> :
         text.trim() ? <Markdown text={text} /> : <Empty>文稿为空，请切换至编辑。</Empty>}
      </Stack>}
    </Section>} />
    {dialog?.kind === 'leave' && <Modal title="还有未保存的修改" onClose={() => setDialog(undefined)}>
      <Stack>
        <Text>放弃修改会清除这篇文稿的本地草稿。</Text>
        <Row>
          <Button onClick={() => setDialog(undefined)}>继续编辑</Button>
          <Button variant="danger" onClick={() => void open(dialog.name)}>放弃并重新读取</Button>
        </Row>
      </Stack>
    </Modal>}
    {dialog?.kind === 'copy' && <Modal title="另存副本" onClose={() => setDialog(undefined)}>
      <Stack>
        <Input value={filename} label="副本名称" onChange={setFilename} />
        <Text tone={valid && !occupied ? 'muted' : 'danger'}>{!valid ? '请输入有效的文件名。' :
          occupied ? '同名文件已存在，请换一个名称。' : archive + '/' + copyName + '.md'}</Text>
        <Button disabled={!valid || occupied} variant="primary" onClick={() => void save(copyName + '.md')}>保存副本</Button>
      </Stack>
    </Modal>}
  </Page>
}
