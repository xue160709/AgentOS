import { fileNamed, useWorkspaceVoice, voicePlan } from '../multimodal/workspace-voice'
import { workspaceMedia } from '../workspace-media'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n/i18n'
import { IconInline } from '../icon-inline'
import type { FileAction, FileTarget } from '../workspace-media'
import './workspace-file-actions.css'

type Target = FileTarget & { directory?: boolean }
type Menu = { left: number; top: number; target: Target; origin: HTMLElement; project: string }
const Run = createContext<(target: Target, action: FileAction) => Promise<boolean | undefined>>(async () => false)
const remote = (source: string) => /^https?:\/\//i.test(source)

function targetFor(element: HTMLElement): Target | undefined {
  const item = element.closest<HTMLElement>('[data-workspace-path]')
  if (item?.dataset.workspacePath)
    return {
      source: item.dataset.workspacePath,
      folder: item.dataset.workspaceFolder,
      literal: true,
      directory: item.dataset.directory === 'true',
    }
  if (!element.closest('.chat-message__bubble,.btw-turn,.project-file-preview-markdown')) return
  const link = element.closest('a')
  const source = link?.dataset.media || link?.getAttribute('href') || element.closest('img')?.getAttribute('src')
  if (!source || source.startsWith('#') || /^(?!https?:|file:\/\/\/|[a-z]:[\\/])[a-z][\w+.-]*:/i.test(source))
    return
  return { source }
}

export function FileActions({ target, menu = false }: { target: Target; menu?: boolean }) {
  const act = useContext(Run)
  const { locale } = useI18n()
  const zh = locale === 'zh'
  const url = remote(target.source)
  const actionBar = useRef<HTMLSpanElement>(null)
  const filePlan = (action: FileAction) => voicePlan([target, action],
    async () => !!await act(target, action), target.source.split(/[/\\]/).at(-1))
  useWorkspaceVoice(!menu && !target.directory && [target.source, target.folder], {
    copyPath: () => !url && !!actionBar.current?.closest('.project-file-preview-header') && filePlan('copy'),
    revealFile: ([name]) => {
      if (url || !actionBar.current?.closest('.project-file-preview-header')) return
      const source = target.source
      const image = /\.(?:jpe?g|png|webp|gif|svg|avif)$/i.test(source)
      if (name === '文件' || fileNamed(source, name) ||
        (image && (name === '图片' || name === '图' || (name.endsWith('图') && source.split(/[/\\]/).at(-1)?.startsWith(name.slice(0, -1)))))) {
        return filePlan('reveal')
      }
    },
    copyMediaUrl: ([kind]) => {
      if (!url || !actionBar.current?.closest('.app-file-panel-actions')) return
      const media = workspaceMedia(target.source)
      if (media?.kind === (kind === '视频' ? 'video' : 'audio')) return filePlan('copy')
    },
  }, actionBar)
  const copy = url
    ? zh
      ? '复制网址'
      : 'Copy URL'
    : target.directory
      ? zh
        ? '复制文件夹路径'
        : 'Copy folder path'
      : zh
        ? '复制文件路径'
        : 'Copy file path'
  const reveal = target.directory ? (zh ? '打开文件夹' : 'Open folder') : zh ? '打开所在目录' : 'Show in folder'
  const button = (action: FileAction, label: string) => (
    <button
      type="button"
      role={menu ? 'menuitem' : undefined}
      className="btn btn-toolbar"
      data-file-action={action}
      aria-label={label}
      data-mm-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation()
        act(target, action)
      }}
    >
      <IconInline name={action === 'copy' ? 'copy' : 'folder'} />
      {menu && label}
    </button>
  )
  return (
    <span ref={actionBar} className="workspace-file-actions">
      {button('copy', copy)}
      {!url && button('reveal', reveal)}
    </span>
  )
}

export function WorkspaceFileActions({ project, children }: { project: string; children: ReactNode }) {
  const { locale } = useI18n()
  const [menu, show] = useState<Menu>()
  const [message, notify] = useState<{ text: string; copied: boolean }>()
  const surface = useRef<HTMLDivElement>(null)
  const sequence = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => {
    show(undefined)
    notify(undefined)
    return () => {
      sequence.current++
      window.clearTimeout(timer.current)
    }
  }, [project])
  const run = useCallback(
    async (target: Target, action: FileAction) => {
      show(undefined)
      const ticket = ++sequence.current
      const zh = locale === 'zh'
      const ok = await window.workspaceMedia?.act(project, target, action).catch(() => false)
      if (ticket !== sequence.current) return
      window.clearTimeout(timer.current)
      const text = !ok
        ? zh
          ? '操作失败，请检查文件是否仍在当前项目中'
          : 'Unavailable. Check that the file is still in this project.'
        : action === 'reveal'
          ? ''
          : remote(target.source)
            ? zh
              ? '网址已复制'
              : 'URL copied'
            : zh
              ? '路径已复制'
              : 'Path copied'
      notify(text ? { text, copied: !!ok } : undefined)
      timer.current = window.setTimeout(() => notify(undefined), ok ? 1500 : 3200)
      return !!ok
    },
    [project, locale],
  )
  useLayoutEffect(() => {
    const el = surface.current
    if (!menu || !el) return
    el.style.left = Math.max(6, Math.min(menu.left, innerWidth - el.offsetWidth - 6)) + 'px'
    el.style.top = Math.max(6, Math.min(menu.top, innerHeight - el.offsetHeight - 6)) + 'px'
    el.querySelector('button')?.focus({ preventScroll: true })
    const close = () => show(undefined)
    const outside = (event: Event) => {
      if (!el.contains(event.target as Node)) close()
    }
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        close()
        menu.origin.focus({ preventScroll: true })
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        event.stopImmediatePropagation()
        const buttons = Array.from(el.querySelectorAll('button'))
        buttons[
          (buttons.indexOf(document.activeElement as HTMLButtonElement) +
            (event.key === 'ArrowUp' ? -1 : 1) +
            buttons.length) %
            buttons.length
        ]?.focus()
      } else if (event.key === 'Tab') close()
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', keyboard, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    document.addEventListener('scroll', outside, true)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', keyboard, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
      document.removeEventListener('scroll', outside, true)
    }
  }, [menu])
  function context(event: MouseEvent) {
    if (event.defaultPrevented || !(event.target instanceof Element)) return
    const origin = event.target.closest<HTMLElement>('button,a,img,[data-workspace-path]')
    if (!origin) return
    const target = targetFor(origin)
    if (!target) return
    event.preventDefault()
    const rect = origin.getBoundingClientRect()
    show({ target, origin, project, left: event.clientX || rect.left, top: event.clientY || rect.bottom })
  }
  return (
    <Run.Provider value={run}>
      <div className="app-workspace" onContextMenu={context}>
        {children}
      </div>
      {menu &&
        menu.project === project &&
        createPortal(
          <div className="workspace-file-menu" role="menu" ref={surface}>
            <FileActions target={menu.target} menu />
          </div>,
          document.body,
        )}
      {message &&
        createPortal(
          <div className="workspace-file-notice" role="status" data-mm-ignore={message.copied ? 'true' : undefined}>
            {message.text}
          </div>,
          document.body,
        )}
    </Run.Provider>
  )
}
