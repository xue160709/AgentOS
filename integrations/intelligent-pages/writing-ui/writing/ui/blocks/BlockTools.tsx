import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Braces,
  Check,
  Clipboard,
  CopyPlus,
  FileCode2,
  Link2Off,
  Pencil,
  Plus,
  Rows3,
  Trash2,
  Columns3,
  Repeat2,
  Minus,
} from 'lucide-react'
import { TextSelection, type Command, type Transaction } from 'prosemirror-state'
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow, isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { Button, Modal, LocalForm } from '../Controls'
import { copyText } from '../client'
import { message, type Attachment } from '../../contract'
import {
  applyKind,
  blockAt,
  canTurn,
  commit,
  duplicate,
  imageParagraph,
  kindOf,
  moveBy,
  remove,
  replaceBlock,
  selectedLink,
  turnSelection,
  type Block,
  type Kind,
} from './commands'
import { blockMarkdown, pastedBlocks } from './markdown'
import { CommandMenu, Floating, Formats, type Anchor, type Choice, typeChoices } from './Menus'
import { m, n, validLink } from './schema'
import type { slashAt } from './keyboard'

export type Menu = {
  type:
    | 'formats'
    | 'link'
    | 'visit'
    | 'block'
    | 'plus'
    | 'turn'
    | 'convert'
    | 'slash'
    | 'source'
    | 'language'
    | 'math'
    | 'mermaid'
    | 'image'
  anchor: Anchor
  block?: Block
  slash?: ReturnType<typeof slashAt>
  href?: string
}
type Props = {
  view: EditorView
  menu: Menu
  setMenu: (menu?: Menu) => void
  onError: (s: string) => void
  onLink: (s: string) => void
  onNotice: (s: string) => void
  readFiles: (files: File[]) => Promise<Attachment[]>
}

function LinkEditor({ view, menu, setMenu, onLink }: Pick<Props, 'view' | 'menu' | 'setMenu' | 'onLink'>) {
  const range = selectedLink(view.state)
  const [url, setUrl] = useState(menu.href || range.href)
  const [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [menu.type])
  function finish(value?: string) {
    const { from, to } = range
    const tr = view.state.tr.removeMark(from, to, m.link)
    if (value) {
      if (!validLink(value)) {
        setError('请输入网址、文档路径或页内锚点')
        return
      }
      if (from === to) tr.insertText(value, from)
      tr.addMark(from, from === to ? from + value.length : to, m.link.create({ href: value }))
    }
    tr.setSelection(TextSelection.create(tr.doc, from === to ? from + (value?.length ?? 0) : to))
    view.dispatch(commit(tr))
    setMenu()
    view.focus()
  }
  return (
    <Floating
      anchor={menu.anchor}
      above
      close={() => {
        setMenu()
        view.focus()
      }}
    >
      {menu.type === 'visit' ? (
        <div className="wr-formats wr-link-actions">
          <button
            type="button"
            title={url}
            aria-label="打开链接"
            data-mm-label="打开链接"
            onClick={() => {
              setMenu()
              onLink(url)
            }}
          >
            <ArrowUpRight size={15} />
            <span>{url}</span>
          </button>
          {range.href && (
            <>
              <Button icon={Pencil} label="编辑链接" onClick={() => setMenu({ ...menu, type: 'link' })} />
              <Button icon={Link2Off} label="取消链接" onClick={() => finish()} />
            </>
          )}
        </div>
      ) : (
        <LocalForm
          className="wr-link-form"
          onSubmit={(event) => {
            event.preventDefault()
            let value = url.trim()
            if (!value) return
            if (
              /^(?:[\w-]+\.)+[a-z]{2,}(?:[/:?#]|$)/i.test(value) &&
              !/\.(?:md|mdx|markdown)(?:[?#]|$)/i.test(value)
            )
              value = 'https://' + value
            finish(value)
          }}
        >
          <input
            ref={field}
            value={url}
            placeholder="粘贴网址或输入文章路径"
            aria-label="链接地址"
            data-mm-label="链接地址"
            onChange={(e) => {
              setUrl(e.target.value)
              setError('')
            }}
          />
          {range.href && <Button icon={Link2Off} label="取消链接" onClick={() => finish()} />}
          <Button type="submit" icon={Check} label="应用链接" disabled={!url.trim()} />
          {error && <small role="alert">{error}</small>}
        </LocalForm>
      )}
    </Floating>
  )
}

function BlockInput({
  menu,
  close,
  apply,
  readFiles,
}: Pick<Props, 'menu' | 'readFiles'> & { close: () => void; apply: (raw: string) => void }) {
  const language = menu.type === 'language',
    image = menu.type === 'image',
    source = menu.type === 'source'
  const block = menu.block?.node
  const title = language
    ? '代码语言'
    : image
      ? '插入图片'
      : source
        ? '编辑此块的 Markdown'
        : menu.type === 'math'
          ? '插入公式'
          : '插入流程图'
  const original = source && block ? blockMarkdown(block) : language ? block?.attrs.lang || '' : ''
  const [text, setText] = useState<string>(original)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const submit = (value: string) => {
    if (language && !/^[\w.+#-]*$/.test(value)) {
      setError('语言名称请使用字母、数字或 . + # -')
      return
    }
    if (image && (!validLink(value) || /^https?:\/\//i.test(value))) {
      setError('请从本机选择图片，或填写文稿目录内的相对路径。')
      return
    }
    try {
      apply(value)
    } catch (error) {
      setError(message(error))
    }
  }
  return (
    <Modal title={title} onClose={close} busy={busy}>
      <LocalForm
        onSubmit={(e) => {
          e.preventDefault()
          submit(language || image ? text.trim() : text)
        }}
      >
        {image && (
          <label>
            从本机选择
            <input
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              aria-label="选择图片"
              data-mm-label="选择图片"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (!file) return
                setBusy(true)
                try {
                  const [item] = await readFiles([file])
                  if (mounted.current) submit('attachments/' + item.name)
                } catch (error) {
                  if (mounted.current) setError(message(error))
                } finally {
                  if (mounted.current) setBusy(false)
                }
              }}
            />
          </label>
        )}
        {language || image ? (
          <label>
            {language ? '语言名称' : '或输入本地图片路径'}
            <input
              data-initial
              data-mm-label={title}
              value={text}
              placeholder={language ? '例如 python，留空为纯文本' : '例如 attachments/chart.png'}
              onChange={(e) => {
                setText(e.target.value)
                setError('')
              }}
            />
          </label>
        ) : (
          <textarea
            data-initial
            data-mm-label={title}
            aria-label={title}
            rows={Math.max(6, Math.min(17, text.split('\n').length + 1))}
            placeholder={menu.type === 'math' ? '例如 x^2 + y^2 = z^2' : '例如 graph LR\nA[起点] --> B[终点]'}
            spellCheck={false}
            className="wr-block-source"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setError('')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (text.trim() && !busy) submit(text)
              }
            }}
          />
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <Button label="取消" caption="取消" disabled={busy} onClick={close} />
          <Button
            label="应用"
            caption="应用"
            className="wr-primary"
            type="submit"
            disabled={busy || (!language && !text.trim())}
          />
        </footer>
      </LocalForm>
    </Modal>
  )
}

export function BlockTools(props: Props) {
  const { view, menu, setMenu, onError, onNotice, readFiles } = props
  const { state } = view
  const block = menu.block ?? blockAt(state.doc, state.selection.from)
  const { type, anchor, slash } = menu
  const close = () => {
    setMenu()
    view.focus()
  }
  const open = (type: Menu['type']) => setMenu({ ...menu, type, block })
  function run(tr: Transaction | null) {
    if (tr) view.dispatch(commit(tr))
    close()
  }
  function pick(kind: Kind, value?: string) {
    if ((kind === 'image' || kind === 'math' || kind === 'mermaid') && value === undefined) return open(kind)
    if (type === 'convert') return run(turnSelection(state, kind))
    const tr = state.tr
    let target = block
    let insert = type !== 'turn'
    if (slash) {
      tr.delete(slash.from, slash.to)
      target = blockAt(tr.doc, slash.from)
      insert = target.node.type !== n.paragraph || !!target.node.content.size
    }
    const extra =
      kind === 'image'
        ? imageParagraph(value!)
        : kind === 'math' || kind === 'mermaid'
          ? n.source.create({
              kind,
              raw: kind === 'math' ? '$$\n' + value + '\n$$' : '```mermaid\n' + value + '\n```',
            })
          : undefined
    run(applyKind(tr, target, kind, insert, extra))
  }
  function input(value: string) {
    if (view.isDestroyed || view.state.doc !== state.doc) throw Error('正文已经变化，请重新选择要编辑的块。')
    if (type === 'language')
      return run(state.tr.setNodeMarkup(block.from, undefined, { ...block.node.attrs, lang: value }))
    if (type === 'source') {
      const parts = pastedBlocks(value)
      if (!parts.length) throw new Error('请输入此块的内容。')
      return run(replaceBlock(state.tr, block, parts, false, 0, true))
    }
    pick(type as Kind, value)
  }
  if (type === 'link' || type === 'visit') return <LinkEditor {...props} />
  if (type === 'source' || type === 'language' || type === 'image' || type === 'math' || type === 'mermaid')
    return <BlockInput menu={menu} close={close} apply={input} readFiles={readFiles} />
  if (type === 'formats')
    return (
      <Floating anchor={anchor} above close={() => setMenu()}>
        <Formats view={view} link={() => open('link')} turn={() => open('convert')} />
      </Floating>
    )
  if (type !== 'block') {
    const turn = type === 'turn' || type === 'convert'
    const choices = typeChoices(slash?.query || '', turn, kindOf(block), pick)
    return (
      <Floating anchor={anchor} close={close} className="wr-block-picker">
        <CommandMenu
          label={turn ? '转换为' : '插入块'}
          items={choices}
          filter={slash?.query}
          allowTyping={type === 'slash'}
          back={type === 'turn' ? () => open('block') : undefined}
        />
      </Floating>
    )
  }
  const actions: Choice[] = []
  if (canTurn(block.node))
    actions.push({ id: 'turn', label: '转换为', icon: Repeat2, hint: '›', run: () => open('turn') })
  if (block.node.type === n.code_block)
    actions.push({
      id: 'lang',
      label: '代码语言',
      icon: Braces,
      hint: block.node.attrs.lang || '纯文本',
      run: () => open('language'),
    })
  if (
    block.node.type === n.table &&
    isInTable(state) &&
    blockAt(state.doc, state.selection.from).from === block.from
  ) {
    const table = (cmd: Command) => () => {
      cmd(state, view.dispatch)
      close()
    }
    actions.push(
      { id: 'row', icon: Rows3, label: '在下方插入行', run: table(addRowAfter) },
      { id: 'col', icon: Columns3, label: '在右侧插入列', run: table(addColumnAfter) },
      { id: 'delRow', icon: Minus, label: '删除当前行', disabled: !deleteRow(state), run: table(deleteRow) },
      { id: 'delCol', icon: Minus, label: '删除当前列', disabled: !deleteColumn(state), run: table(deleteColumn) },
    )
  }
  const copyMarkdown = () =>
    block.node.type === n.list_item
      ? blockMarkdown(block.parent.type.create(null, block.node))
      : blockMarkdown(block.node)
  if (block.node.type !== n.list_item)
    actions.push({ id: 'source', icon: FileCode2, label: '编辑此块的 Markdown', run: () => open('source') })
  actions.push(
    { id: 'insert', icon: Plus, label: '在下方插入块', hint: '/', run: () => open('plus') },
    { id: 'duplicate', icon: CopyPlus, label: '创建副本', hint: '⌘D', run: () => run(duplicate(state, block)) },
    {
      id: 'copy',
      icon: Clipboard,
      label: '复制 Markdown',
      run: () => {
        void copyText(copyMarkdown()).then(
          () => onNotice('已复制此块的 Markdown'),
          (e) => onError(message(e)),
        )
        close()
      },
    },
    {
      id: 'up',
      icon: ArrowUp,
      label: '上移',
      hint: '⌥↑',
      disabled: block.index === 0,
      run: () => run(moveBy(state, block, -1)),
    },
    {
      id: 'down',
      icon: ArrowDown,
      label: '下移',
      hint: '⌥↓',
      disabled: block.index === block.parent.childCount - 1,
      run: () => run(moveBy(state, block, 1)),
    },
    { id: 'remove', icon: Trash2, label: '删除块', danger: true, group: '', run: () => run(remove(state, block)) },
  )
  return (
    <Floating anchor={anchor} close={close}>
      <CommandMenu label="块操作" items={actions} />
    </Floating>
  )
}
