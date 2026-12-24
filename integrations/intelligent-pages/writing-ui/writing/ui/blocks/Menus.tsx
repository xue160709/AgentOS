import { WritingSurface } from '../Controls'
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  Bold,
  Check,
  ChevronDown,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Image,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  Sigma,
  SquareCode,
  Strikethrough,
  Table2,
  Trash2,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { toggleMark } from 'prosemirror-commands'
import type { EditorView } from 'prosemirror-view'
import { blockAt, canTurn, commit, kindOf, type Kind } from './commands'
import { m } from './schema'

export type Anchor = { top: number; bottom: number; left: number; right: number }
export type Choice = {
  id: string
  label: string
  icon: LucideIcon
  hint?: string
  group?: string
  disabled?: boolean
  danger?: boolean
  checked?: boolean
  run: () => void
}
type Definition = {
  id: Kind
  label: string
  icon: LucideIcon
  hint?: string
  terms: string
  group: string
  insertOnly?: boolean
}
export const kinds: Definition[] = [
  { id: 'text', label: '正文', icon: Pilcrow, terms: 'text paragraph 段落 文字', group: '基本块' },
  { id: 'h1', label: '一级标题', icon: Heading1, hint: '#', terms: 'heading title 标题1 大标题', group: '基本块' },
  { id: 'h2', label: '二级标题', icon: Heading2, hint: '##', terms: 'heading subtitle 标题2', group: '基本块' },
  { id: 'h3', label: '三级标题', icon: Heading3, hint: '###', terms: 'heading 标题3', group: '基本块' },
  { id: 'bullet', label: '无序列表', icon: List, hint: '-', terms: 'ul list 项目符号', group: '列表' },
  {
    id: 'number',
    label: '有序列表',
    icon: ListOrdered,
    hint: '1.',
    terms: 'ol list ordered 编号 数字',
    group: '列表',
  },
  {
    id: 'task',
    label: '待办事项',
    icon: ListChecks,
    hint: '[ ]',
    terms: 'todo checkbox check 待办列表 任务 清单',
    group: '列表',
  },
  { id: 'quote', label: '引用', icon: Quote, hint: '>', terms: 'blockquote 引文', group: '内容' },
  { id: 'code', label: '代码块', icon: SquareCode, hint: '```', terms: 'snippet fence pre', group: '内容' },
  {
    id: 'divider',
    label: '分割线',
    icon: Minus,
    hint: '---',
    terms: 'hr rule line 分隔线',
    group: '内容',
    insertOnly: true,
  },
  { id: 'table', label: '表格', icon: Table2, terms: 'grid', group: '内容', insertOnly: true },
  { id: 'image', label: '图片', icon: Image, terms: 'img photo 照片', group: '内容', insertOnly: true },
  { id: 'math', label: '公式', icon: Sigma, hint: '$$', terms: 'latex 数学', group: '内容', insertOnly: true },
  { id: 'mermaid', label: '流程图', icon: Workflow, terms: 'diagram 图表', group: '内容', insertOnly: true },
]

export function typeChoices(
  query: string,
  turn: boolean,
  current: Kind | undefined,
  pick: (kind: Kind) => void,
): Choice[] {
  return kinds
    .filter(
      (item) =>
        !(turn && item.insertOnly) &&
        [item.label, item.id, item.terms, item.hint || ''].some((s) => s.includes(query)),
    )
    .map((item) => ({ ...item, checked: turn && item.id === current, run: () => pick(item.id) }))
}

export function Floating({
  anchor,
  trigger,
  above,
  children,
  className = '',
  close,
}: {
  anchor: Anchor
  trigger?: HTMLElement
  above?: boolean
  children: ReactNode
  className?: string
  close: () => void
}) {
  const surface = useContext(WritingSurface)
  const ref = useRef<HTMLDivElement>(null)
  const dismiss = useRef(close)
  dismiss.current = close
  useLayoutEffect(() => {
    const box = ref.current!
    const layout = () => {
      const margin = 9
      const menu = box.querySelector<HTMLElement>('.wr-command-list')
      const roomAbove = anchor.top - margin - 7
      const roomBelow = innerHeight - margin - anchor.bottom - 7
      const limit = Math.floor(innerHeight * 0.62)
      const natural = menu ? Math.min(menu.scrollHeight, limit) + 2 : box.offsetHeight
      const up = above ? roomAbove >= natural : roomBelow < natural && roomAbove > roomBelow
      if (menu) {
        // Prefer the side with room. Fit complete choices above or below
        // the caret instead of overlaying the text on a short window.
        const available = Math.max(96, Math.min(limit, Math.floor((up ? roomAbove : roomBelow) - 2)))
        const options = Array.from(menu.querySelectorAll<HTMLElement>('[role="option"]'))
        const edge = options
          .map((item) => item.offsetTop + item.offsetHeight + 5)
          .filter((n) => n <= available)
          .pop()
        const height = menu.scrollHeight > available ? (edge ?? available) : available
        menu.style.maxHeight = height + 'px'
        menu.classList.toggle('is-scrollable', menu.scrollHeight > menu.clientHeight)
      }
      const w = box.offsetWidth,
        h = box.offsetHeight
      const left = above ? (anchor.left + anchor.right - w) / 2 : anchor.left
      const top = up ? anchor.top - h - 7 : anchor.bottom + 7
      box.style.left = Math.round(Math.max(margin, Math.min(left, innerWidth - w - margin))) + 'px'
      box.style.top = Math.round(Math.max(margin, Math.min(top, innerHeight - h - margin))) + 'px'
    }
    layout()
    const resize = new ResizeObserver(layout)
    resize.observe(box)
    return () => resize.disconnect()
  }, [anchor, above])
  useLayoutEffect(() => {
    const outside = (e: Event) => {
      if (trigger?.contains(e.target as Node)) return
      if (!ref.current?.contains(e.target as Node)) dismiss.current()
    }
    const scroll = (e: Event) => {
      if (e.target === document || (e.target instanceof Element && e.target.matches('.wr-scroll')))
        dismiss.current()
    }
    const hide = () => dismiss.current()
    const key = (e: KeyboardEvent) => {
      if (!(e.target instanceof Node) || !(surface?.current?.contains(e.target) || ref.current?.contains(e.target))) return
      if (e.isComposing || e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      dismiss.current()
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', hide)
    window.addEventListener('blur', hide)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', hide)
      window.removeEventListener('blur', hide)
      window.removeEventListener('keydown', key, true)
    }
  }, [trigger, surface])
  return createPortal(
    <div
      ref={ref}
      className={'wr-popup ' + className}
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault()
      }}
    >
      {children}
    </div>,
    document.body,
  )
}

export function CommandMenu({
  label,
  items,
  filter = '',
  back,
  allowTyping = false,
}: {
  label: string
  items: Choice[]
  filter?: string
  back?: () => void
  allowTyping?: boolean
}) {
  const surface = useContext(WritingSurface)
  const root = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<string>()
  const active = items.find((i) => i.id === hover && !i.disabled) ?? items.find((i) => !i.disabled)
  const enabled = items.filter((i) => !i.disabled)
  useLayoutEffect(() => setHover(undefined), [filter, label])
  useLayoutEffect(() => {
    const parent = root.current!
    const item = parent.querySelector<HTMLElement>('[aria-selected=true]')
    if (!item) return
    if (item.offsetTop < parent.scrollTop) parent.scrollTop = item.offsetTop - 4
    if (item.offsetTop + item.offsetHeight > parent.scrollTop + parent.clientHeight)
      parent.scrollTop = item.offsetTop + item.offsetHeight - parent.clientHeight + 4
  }, [active?.id, filter])
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.target instanceof Node) || !(surface?.current?.contains(e.target) || root.current?.contains(e.target))) return
      if (e.isComposing || e.keyCode === 229 || e.altKey || e.metaKey || e.ctrlKey) return
      const at = active ? enabled.indexOf(active) : 0
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && enabled.length) {
        setHover(enabled[(at + (e.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length].id)
      } else if (e.key === 'Enter' && active) active.run()
      else if (back && e.key === 'ArrowLeft') back()
      else if (e.key === 'ArrowRight' && active?.id === 'turn') active.run()
      else if (e.key === 'Tab' && enabled.length)
        setHover(enabled[(at + (e.shiftKey ? -1 : 1) + enabled.length) % enabled.length].id)
      else if (allowTyping || (e.key.length > 1 && e.key !== 'Backspace' && e.key !== 'Delete')) return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })
  return (
    <div
      ref={root}
      className="wr-command-list"
      role="listbox"
      aria-label={label}
      aria-activedescendant={active ? 'wr-option-' + active.id : undefined}
    >
      {back && (
        <button type="button" className="wr-menu-back" data-mm-label="返回块菜单" onClick={back}>
          ‹　{label}
        </button>
      )}
      {!items.length && <div className="wr-no-match">没有匹配的块，按 Esc 保留文字</div>}
      {items.map(({ id, label, icon: Icon, hint, group, disabled, checked, danger, run }, i) => (
        <div key={id}>
          {group !== items[i - 1]?.group && (
            <div className={'wr-menu-group' + (group ? '' : ' is-rule')}>{group}</div>
          )}
          <button
            type="button"
            role="option"
            id={'wr-option-' + id}
            aria-selected={active?.id === id}
            tabIndex={-1}
            data-mm-label={label}
            aria-label={label}
            className={'wr-option' + (danger ? ' is-danger' : '')}
            disabled={disabled}
            onPointerMove={() => {
              if (!disabled && hover !== id) setHover(id)
            }}
            onClick={run}
          >
            <Icon size={17} strokeWidth={1.7} aria-hidden />
            <span>{label}</span>
            {checked ? <Check size={15} aria-hidden /> : hint ? <kbd>{hint}</kbd> : null}
          </button>
        </div>
      ))}
    </div>
  )
}

const marks = [
  { mark: m.strong, label: '加粗', key: 'B', icon: Bold },
  { mark: m.em, label: '斜体', key: 'I', icon: Italic },
  { mark: m.strike, label: '删除线', key: '⇧S', icon: Strikethrough },
  { mark: m.code, label: '行内代码', key: 'E', icon: Code2 },
  { mark: m.highlight, label: '高亮', key: '⇧H', icon: Highlighter },
  { mark: m.link, label: '链接', key: 'K', icon: Link2 },
]

export function Formats({ view, link, turn }: { view: EditorView; link: () => void; turn: () => void }) {
  const {
    doc,
    selection: { from, to },
  } = view.state
  const first = blockAt(doc, from)
  const last = blockAt(doc, to)
  const kind = kindOf(first)
  const multiple = last.from !== first.from
  const name = multiple
    ? first.start === last.start
      ? `${last.index - first.index + 1} 个块`
      : '转换'
    : kinds.find((item) => item.id === kind)?.label
  const convertible =
    first.start === last.start && first.parent.content.content.slice(first.index, last.index + 1).every(canTurn)
  return (
    <div role="toolbar" className="wr-formats" aria-label="文字格式">
      {convertible && (
        <button type="button" onClick={turn} aria-label="转换块类型" data-mm-label="转换块类型" title="转换块类型">
          {name || '转换'}
          <ChevronDown size={13} />
        </button>
      )}
      {marks.map(({ mark, label, key, icon: Icon }) => (
        <button
          type="button"
          aria-label={label}
          key={label}
          title={label + '  ⌘' + key}
          data-mm-label={label}
          aria-pressed={doc.rangeHasMark(from, to, mark)}
          onClick={() => {
            if (mark === m.link) return link()
            toggleMark(mark)(view.state, view.dispatch)
            view.focus()
          }}
        >
          <Icon size={16} strokeWidth={mark === m.strong ? 2.6 : 1.85} aria-hidden />
        </button>
      ))}
      {multiple && (
        <button
          type="button"
          className="wr-delete-selection"
          aria-label="删除选中文字"
          data-mm-label="删除选中文字"
          title="删除选中文字  ⌫"
          onClick={() => {
            view.dispatch(commit(view.state.tr.deleteSelection()))
            view.focus()
          }}
        >
          <Trash2 size={16} strokeWidth={1.8} aria-hidden />
        </button>
      )}
    </div>
  )
}
