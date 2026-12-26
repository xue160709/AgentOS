import { useEffect, useState, useRef, memo } from 'react'
import {
  ChevronRight,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderCog,
  Headphones,
  FileUp,
} from 'lucide-react'
import type { Library, LibraryFile, LibraryNode } from '../contract'
import { type ListedFile, titleOf } from './tree'
import { Button } from './Controls'

type Props = {
  library: Library
  current?: ListedFile
  pendingDrafts: ListedFile[]
  onDraft: (id: string) => void
  busy: boolean
  onSelect: (id: string) => void
  onNew: (directory?: string, file?: File) => void
  onSettings: () => void
}

export const LibraryPanel = memo(function LibraryPanel({
  library,
  current,
  pendingDrafts,
  onDraft,
  busy,
  onSelect,
  onNew,
  onSettings,
}: Props) {
  const [expanded, setExpanded] = useState(() => new Set(current?.ancestors))
  const list = useRef<HTMLDivElement>(null)
  const importer = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!current) return
    setExpanded((prev) => new Set([...prev, ...current.ancestors]))
    const frame = requestAnimationFrame(() => {
      const el = list.current?.querySelector<HTMLElement>('[aria-current="true"]')
      if (el) el.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [current])
  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function fileRow(file: LibraryFile, depth: number) {
    const Icon = file.kind === 'article' ? FileText : Headphones
    return (
      <button
        type="button"
        key={file.id}
        className="wr-tree-row wr-file"
        title={file.name}
        aria-current={file.id === current?.id ? 'true' : undefined}
        data-mm-label={titleOf(file)}
        style={{ paddingInlineStart: depth * 13 + 22 }}
        onClick={() => onSelect(file.id)}
      >
        <Icon size={14} aria-hidden />
        <span>{titleOf(file)}</span>
      </button>
    )
  }
  function rows(items: LibraryNode[], article: boolean, depth = 0): React.ReactNode {
    return items.map((item) => {
      if (item.kind !== 'directory') return fileRow(item, depth)
      if (depth > 0 && !item.count) return null
      const open = expanded.has(item.id)
      const Icon = open ? FolderOpen : Folder
      return (
        <div key={item.id}>
          <div className="wr-dir">
            <button
              type="button"
              className="wr-tree-row"
              style={{ paddingInlineStart: depth * 13 + 5 }}
              data-mm-label={item.name}
              title={item.name}
              aria-expanded={open}
              onClick={() => toggle(item.id)}
            >
              <ChevronRight size={12} aria-hidden className={open ? 'wr-turned' : ''} />
              <Icon size={15} aria-hidden />
              <span>{item.name}{item.readonly ? ' · 只读' : ''}</span>
            </button>
            {article && !item.readonly && (
              <Button
                label={'在 ' + item.name + ' 新建文章'}
                icon={FilePlus2}
                className="wr-new-here"
                onClick={() => onNew(item.id)}
                disabled={busy}
              />
            )}
          </div>
          {open &&
            (item.count ? (
              rows(item.children, article, depth + 1)
            ) : (
              <div className="wr-muted wr-indent">暂无文件</div>
            ))}
        </div>
      )
    })
  }
  return (
    <aside className="wr-library" aria-label="资料库">
      <div className="wr-bar wr-library-bar">
        <strong title={library.title}>资料库</strong>
        <Button label="新建文章" icon={FilePlus2} caption="新建" onClick={() => onNew()} disabled={busy} />
        <input type="file" hidden ref={importer} accept=".md,text/markdown" aria-label="选择 Markdown 文件"
          onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) onNew(undefined, file)
          }} />
        <Button label="导入 Markdown" icon={FileUp} disabled={busy} onClick={() => importer.current?.click()} />
        <Button label="管理文件夹" icon={FolderCog} disabled={busy} onClick={onSettings} />
      </div>
      <div className="wr-tree" ref={list}>
        {!!pendingDrafts.length && <>
          <div className="wr-section">未保存的草稿 · {pendingDrafts.length}</div>
          {pendingDrafts.map(file => (
            <button key={file.id} type="button" className="wr-tree-row" disabled={busy}
              title={file.location} aria-label={'查看草稿 ' + titleOf(file)} data-mm-label={'查看草稿 ' + titleOf(file)}
              onClick={() => onDraft(file.id)}>
              <FileText size={14} aria-hidden />
              <span>{titleOf(file)}<small>{file.location}</small></span>
            </button>
          ))}
        </>}
        {library.podcasts.length > 0 && (
          <>
            <div className="wr-section">播客</div>
            {rows(library.podcasts, false)}
          </>
        )}
        {library.articles.length > 0 && (
          <>
            <div className="wr-section">文章</div>
            {rows(library.articles, true)}
          </>
        )}
        {!library.podcasts.length && !library.articles.length && (
          <Button label="添加文件夹" caption="添加文件夹" onClick={onSettings} />
        )}
      </div>
      {library.warnings.length > 0 && (
        <Button label="查看不可用的目录" className="wr-warning" onClick={onSettings}>
          {library.warnings.length} 个目录不可用
        </Button>
      )}
    </aside>
  )
})
