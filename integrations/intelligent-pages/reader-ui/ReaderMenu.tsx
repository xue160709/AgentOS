import { useEffect, useRef, useState } from 'react'
import { BookOpen, Bookmark, Ellipsis, FileSearch, Library, Unlink, Link2, RotateCw } from 'lucide-react'
import { useReaderNavigation } from './ui/runtime/client-router'
import { deskName, useReaderHost, type DeskOrigin } from './host'

export type GroupInfo = { linked: boolean; count: number; writing: boolean; followers?: boolean; origins?: DeskOrigin[]; previousGroup?: boolean }

export function ReaderMenu({ collection, names, home, busy, toggle }: {
  collection?: GroupInfo
  names: string[]
  home: string
  busy: boolean
  toggle(): Promise<void>
}) {
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const nav = useReaderNavigation()
  const host = useReaderHost()
  const { sourceSelector } = host
  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  function choose(action: () => void) {
    setOpen(false)
    trigger.current?.focus()
    action()
  }
  return <div className="reader-actions" ref={menu} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }}>
    <button ref={trigger} type="button" className="reader-actions-trigger" data-mm-label="阅读工具" title="阅读工具"
      aria-label="阅读工具" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
      <Ellipsis size={18} />
    </button>
    {open && <nav aria-label="阅读工具">
      {nav.hasOrigin && <button type="button" onClick={() => choose(() => nav.goBack())}>
        <BookOpen size={15} />{nav.returnLabel || '返回上篇'}</button>}
      {nav.url !== home && <button type="button" onClick={() => choose(() => nav.push(home))}>
        <Library size={15} />回到项目首页</button>}
      <button type="button" data-mm-label="我的书桌" onClick={() => choose(() => nav.push('/desk?view=saved'))}><Bookmark size={15}/>{deskName(host)}</button>
      <button type="button" onClick={() => choose(() => nav.push('/library/all'))}><FileSearch size={15}/>搜索全部资料</button>
      <button type="button" onClick={() => choose(() => nav.push('/status'))}><Library size={15}/>收录与更新</button>
      <hr/>
      {Object.entries({ '/people': '人物', '/deep': '深读原文库', '/monthly': '月度分析', '/library/inspiration': '创意库' })
        .filter(([path]) => path !== home).map(([path, label]) =>
          <button key={path} type="button" onClick={() => choose(() => nav.push(path))}><Library size={15}/>{label}</button>)}
      <hr/>
      <button type="button" onClick={() => choose(nav.refresh)}><RotateCw size={15}/>重新读取资料</button>
      <hr/>
      {!!sourceSelector && <label>当前资料{sourceSelector}</label>}
      {names.length > 0 && <small>{collection?.linked ? '已关联 ' + collection.count + ' 个项目 · ' : '当前资料 · '}{names.join('、')}</small>}
      {collection?.previousGroup && <small>项目或资料发生变化。重新关联后可以继续使用原书桌。</small>}
      {!collection && <small>如需关联资料与书桌，请先在侧栏打开同一合集的其他项目，确认授权和资料目录后再回来。</small>}
      {collection && <button type="button" onClick={() => choose(() => void toggle())} disabled={busy}>
        {collection.linked ? <Unlink size={15}/> : <Link2 size={15}/>}
        {collection.linked ? '解除合集关联' : '关联资料与书桌'}
      </button>}
    </nav>}
  </div>
}
