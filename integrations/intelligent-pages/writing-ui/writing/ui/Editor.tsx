import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Fragment, Slice } from 'prosemirror-model'
import { EditorState, Selection, TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { isInTable } from 'prosemirror-tables'
import { message, type Article, type Attachment } from '../contract'
import { attachment, dirty, type Draft } from './draft'
import { BlockTools, type Menu } from './blocks/BlockTools'
import { Gutter } from './blocks/Gutter'
import { blockAt, commit, focusEnd, imageSlice } from './blocks/commands'
import { countWords, openMarkdown, pastedBlocks } from './blocks/markdown'
import { editingPlugins, slashAt } from './blocks/keyboard'
import { documentDecorations, linkView, nodeViews } from './blocks/render'
import { m, n, validLink } from './blocks/schema'
import 'prosemirror-view/style/prosemirror.css'
import 'prosemirror-gapcursor/style/gapcursor.css'
import './blocks/blocks.css'

type Props = {
  article: Article
  rendered: RefObject<HTMLElement | null>
  editorRef?: RefObject<EditorView | null>
  draft?: Draft
  active: boolean
  update: (draft: Draft) => void
  onLink: (url: string) => void
  onError: (msg: string) => void
  onNotice: (msg: string) => void
  onCount: (count: number) => void
  pauseSave: (paused: boolean) => void
}

function pasteText(view: EditorView, data: DataTransfer) {
  const text = data.getData('text/plain')
  const { state } = view
  if (!text || state.selection.$from.parent.type === n.code_block) return false
  if (!state.selection.empty && /^https?:\/\/\S+$/i.test(text) && validLink(text)) {
    const { from, to } = state.selection
    view.dispatch(commit(state.tr.addMark(from, to, m.link.create({ href: text }))))
    return true
  }
  if (isInTable(state) || data.getData('text/html').includes('data-pm-slice')) return false
  if (
    !/<[a-z][^>]*>/i.test(text) &&
    !/(?:^|\n)(?:#{1,6} |>\s|[-*+]\s|\d+\. |```|---|\|.+\|)|\n\n|\*\*|~~|==|!?\[.+?\]\(.+?\)/.test(text)
  )
    return false
  const nodes = pastedBlocks(text)
  if (!nodes.length) return false
  const open = nodes.length === 1 && nodes[0].type === n.paragraph ? 1 : 0
  view.dispatch(commit(state.tr.replaceSelection(new Slice(Fragment.fromArray(nodes), open, open))))
  return true
}

export function Editor(props: Props) {
  const { article, draft, active, rendered, pauseSave, onError, onNotice, onLink } = props
  const latest = useRef(props)
  const [editor, setEditor] = useState<EditorView>()
  const [menu, setMenu] = useState<Menu>()
  const [composing, setComposing] = useState(false)
  const pending = useRef(new Map<string, Attachment>())
  const activeVersion = useRef(0)
  useLayoutEffect(() => () => { activeVersion.current++ }, [active, article.id])
  const reload = useRef<(text: string) => void>(undefined)
  useLayoutEffect(() => {
    latest.current = props
  })
  useLayoutEffect(() => {
    if (!active) setMenu(undefined)
    pauseSave(active && (composing || !!menu?.slash))
    return () => pauseSave(false)
  }, [active, composing, menu?.slash, pauseSave])

  async function readFiles(files: File[]) {
    const existing = latest.current.draft?.images.length ?? 0
    if (files.length + existing > 32) throw new Error('请先保存已粘贴的图片，再继续添加。')
    const version = activeVersion.current
    const images = await Promise.all(files.map(attachment))
    // 文件读取结束时页面可能已经切走又返回，不把旧图片写入新的编辑位置。
    if (version !== activeVersion.current || !latest.current.active) throw Error('已切换编辑位置，请重新选择图片。')
    for (const file of images) pending.current.set('attachments/' + file.name, file)
    return images
  }
  async function addImages(view: EditorView, files: File[], at?: number) {
    const doc = view.state.doc
    const version = activeVersion.current
    const { from, to } = view.state.selection
    try {
      const images = await readFiles(files)
      if (view.isDestroyed) return
      if (view.state.doc !== doc) throw new Error('正文已经变化，请重新粘贴图片。')
      const tr = view.state.tr
      if (at != null) tr.setSelection(Selection.near(doc.resolve(at)))
      else tr.setSelection(TextSelection.between(doc.resolve(from), doc.resolve(to)))
      tr.replaceSelection(new Slice(imageSlice(images.map((img) => 'attachments/' + img.name)), 0, 0))
      view.dispatch(commit(tr))
      view.focus()
    } catch (error) {
      if (!view.isDestroyed && version === activeVersion.current) onError(message(error))
    }
  }

  useLayoutEffect(() => {
    const mount = rendered.current!
    let text = draft?.text ?? article.text
    let markdown = openMarkdown(text)
    let frame = 0
    let composing = false
    let view: EditorView
    for (const file of draft?.images ?? []) pending.current.set('attachments/' + file.name, file)
    const atCursor = (type: Menu['type']) =>
      setMenu({
        type,
        anchor: view.coordsAtPos(view.state.selection.from),
        block: blockAt(view.state.doc, view.state.selection.from),
      })
    const plugins = [
      ...editingPlugins(
        () => atCursor('link'),
        () => atCursor('block'),
      ),
      documentDecorations(),
    ]
    function state() {
      latest.current.onCount(countWords(markdown.doc))
      return EditorState.create({ doc: markdown.doc, plugins })
    }
    function showTools(typed: boolean) {
      cancelAnimationFrame(frame)
      if (!latest.current.active || view.isDestroyed || composing || view.composing) return
      const { selection } = view.state
      const slash = typed ? slashAt(view.state) : undefined
      if (slash) {
        setMenu({ type: 'slash', slash, anchor: view.coordsAtPos(slash.from) })
        return
      }
      if (
        selection.empty ||
        !(selection instanceof TextSelection) ||
        selection.$from.parent.type === n.code_block
      ) {
        setMenu(undefined)
        return
      }
      frame = requestAnimationFrame(() => {
        if (view.isDestroyed || !view.hasFocus()) return
        const native = window.getSelection()
        const range = native?.rangeCount ? native.getRangeAt(0) : null
        if (
          !range ||
          range.collapsed ||
          !view.dom.contains(range.commonAncestorContainer) ||
          !native?.toString().trim()
        )
          return
        setMenu({ type: 'formats', anchor: range.getBoundingClientRect() })
      })
    }
    function saveChanges(next: EditorState) {
      text = markdown.serialize(next.doc)
      latest.current.onCount(countWords(next.doc))
      const base = latest.current.article
      const images = [...pending.current]
        .filter(([url]) => text.includes(url) && !base.text.includes(url))
        .map(([, file]) => file)
      latest.current.update({ base, text, images })
    }
    view = new EditorView(
      { mount },
      {
        state: state(),
        attributes: {
          class: 'wr-article wr-prose',
          role: 'textbox',
          'aria-label': '文章正文',
          'data-mm-label': '文章正文',
          'aria-multiline': 'true',
          spellcheck: 'false',
          'data-testid': 'writing-article',
        },
        markViews: { link: linkView },
        nodeViews: nodeViews(
          article.id,
          (src) => pending.current.get(src)?.data,
          (pos) => {
            const resolved = view.state.doc.resolve(pos)
            const start = resolved.posAtIndex(resolved.index(0), 0)
            setMenu({ type: 'source', anchor: view.coordsAtPos(pos), block: blockAt(view.state.doc, start) })
          },
        ),
        dispatchTransaction(tr) {
          const previous = view.state
          const next = previous.apply(tr)
          view.updateState(next)
          if (previous.doc !== next.doc) saveChanges(next)
          if (tr.selectionSet || tr.docChanged) showTools(tr.docChanged)
        },
        handleDOMEvents: {
          compositionstart() {
            composing = true
            setComposing(true)
            setMenu(undefined)
            return false
          },
          compositionend() {
            composing = false
            requestAnimationFrame(() => {
              if (!view.isDestroyed) {
                setComposing(false)
                showTools(true)
              }
            })
            return false
          },
          click(v, e) {
            const target = e.target as Element
            const link = target.closest('a')
            if (link) {
              e.preventDefault()
              e.stopPropagation()
              const href = link.getAttribute('href')
              if (!href || !validLink(href)) return true
              if (e.metaKey || e.ctrlKey || link.contentEditable === 'false') {
                latest.current.onLink(href)
                return true
              }
              if (window.getSelection()?.isCollapsed !== false) {
                const inside = v.posAtDOM(link, 0)
                v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, inside)))
                setMenu({ type: 'visit', anchor: link.getBoundingClientRect(), href })
              }
              return true
            }
            const last = v.dom.lastElementChild
            if (
              target === v.dom &&
              last &&
              e.clientY > last.getBoundingClientRect().bottom + 6 &&
              v.state.selection.empty
            ) {
              v.dispatch(focusEnd(v.state).scrollIntoView())
              v.focus()
              return true
            }
            return false
          },
          auxclick(_v, e) {
            if ((e.target as Element).closest('a')) {
              e.preventDefault()
              e.stopPropagation()
              return true
            }
            return false
          },
        },
        handlePaste(v, event) {
          const data = event.clipboardData
          if (!data) return false
          const files = [...data.files].filter((f) => f.type.startsWith('image/'))
          if (files.length) {
            void addImages(v, files)
            return true
          }
          return pasteText(v, data)
        },
        handleDrop(v, event) {
          const files = Array.from(event.dataTransfer?.files ?? [])
          if (!files.length) return false
          if (files.every((file) => file.type.startsWith('image/'))) {
            event.stopPropagation()
            void addImages(v, files, v.posAtCoords({ left: event.clientX, top: event.clientY })?.pos)
          }
          return true
        },
      },
    )
    setEditor(view)
    if (props.editorRef) props.editorRef.current = view
    // Only a disk reload or an explicit discard replaces the editor state.
    // A successful save must retain the native selection, IME and undo history.
    reload.current = (value) => {
      if (text === value) return
      text = value
      markdown = openMarkdown(text)
      view.updateState(state())
      setMenu(undefined)
    }
    let focusFrame = 0
    if (draft && !dirty(draft) && markdown.doc.childCount === 1 && markdown.doc.firstChild?.type === n.heading) {
      view.updateState(view.state.apply(focusEnd(view.state)))
      view.focus()
      // A closing native dialog may restore focus after this layout effect. Give the created
      // article one frame to become interactive, without taking focus from another host view.
      focusFrame = requestAnimationFrame(() => {
        const focused = document.activeElement
        if (view.isDestroyed || !latest.current.active || !view.dom.isConnected || view.hasFocus() ||
            view.dom.closest('[hidden],[inert]') || document.querySelector(':modal')) return
        if (!focused || focused === document.body || view.dom.closest('.wr-page')?.contains(focused))
          view.focus()
      })
    }
    return () => {
      cancelAnimationFrame(focusFrame)
      cancelAnimationFrame(frame)
      reload.current = undefined
      if (props.editorRef?.current === view) props.editorRef.current = null
      view.destroy()
    }
  }, [article.id, rendered])

  useLayoutEffect(() => {
    reload.current?.(draft?.text ?? article.text)
    for (const src of pending.current.keys()) if (article.text.includes(src)) pending.current.delete(src)
  }, [article, draft])
  return (
    <div className="wr-editor">
      <article ref={rendered} />
      {active && editor && !editor.isDestroyed && (
        <>
          <Gutter
            view={editor}
            selected={menu && ['plus', 'block', 'turn'].includes(menu.type) ? menu.block : undefined}
            blocked={!!menu || composing}
            open={(type, block, anchor) => setMenu({ type, block, anchor })}
          />
          {menu && (
            <BlockTools
              view={editor}
              menu={menu}
              setMenu={setMenu}
              onLink={onLink}
              onError={onError}
              onNotice={onNotice}
              readFiles={readFiles}
            />
          )}
        </>
      )}
    </div>
  )
}
