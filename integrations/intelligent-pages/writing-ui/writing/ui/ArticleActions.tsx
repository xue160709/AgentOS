import { useState, type RefObject } from 'react'
import type { EditorView } from 'prosemirror-view'
import type { DocumentInfo } from '../../agentos/ui/links/types'
import { CitationTool } from './CitationTool'
import {
  ChevronLeft,
  ChevronRight,
  Check,
  CloudOff,
  Copy,
  Ellipsis,
  FileDown,
  FileCode2,
  Globe,
  ChartNoAxesColumn,
  ImagePlus,
  Keyboard,
  LoaderCircle,
  Save,
  Send,
} from 'lucide-react'
import { Button, Modal } from './Controls'
import { CommandMenu, Floating } from './blocks/Menus'

export function ArticleActions({
  editorRef,
  previous,
  next,
  doc,
  navigate,
  changed,
  saving,
  failed,
  busy,
  hasText,
  save,
  retry,
  copyOnly,
  output,
  open,
}: {
  previous?: () => void
  next?: () => void
  doc: DocumentInfo
  navigate: (path: string) => void
  editorRef: RefObject<EditorView | null>
  changed: boolean
  saving: boolean
  failed: boolean
  busy: boolean
  hasText: boolean
  save: () => void
  retry?: () => void
  copyOnly: boolean
  output: (kind: 'copy' | 'pdf' | 'markdown') => void
  open: (kind: 'copy' | 'history' | 'illustrate' | 'wechat' | 'website') => void
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement>()
  const more = trigger?.getBoundingClientRect()
  const [help, setHelp] = useState(false)
  const ready = hasText && !busy
  const saved = ready && !changed
  const dismiss = () => setTrigger(undefined)
  const status = saving ? '保存中…' : copyOnly ? '另存副本' : !changed ? '已保存' : '保存'
  return (
    <div className="wr-actions" role="group" aria-label="文章操作">
      <Button
        label={status}
        caption={status}
        disabled={busy || (!changed && !copyOnly)}
        className={'wr-save' + (failed && changed ? ' wr-danger' : '')}
        icon={saving ? LoaderCircle : failed ? CloudOff : !changed && !copyOnly ? Check : Save}
        title={copyOnly ? '另存到我的草稿或可写文件夹，原文件保持不变  ⌘S' : changed ? '立即保存  ⌘S' : '停笔后自动保存到本地'}
        onClick={save}
      />
      <span className="wr-action-divider" />
      <CitationTool doc={doc} navigate={navigate} editor={editorRef} disabled={busy || saving} />
      <Button label="复制排版内容" caption="复制" icon={Copy} disabled={!ready} onClick={() => output('copy')} />
      <Button
        label="生成配图"
        caption="生成配图"
        icon={ImagePlus}
        disabled={!saved}
        onClick={() => open('illustrate')}
      />
      <Button
        label="更多文章操作"
        icon={Ellipsis}
        aria-expanded={!!more}
        aria-haspopup="listbox"
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true })
          setTrigger(more ? undefined : e.currentTarget)
        }}
      />
      {more && (
        <Floating anchor={{ ...more.toJSON(), left: more.right - 238 }} trigger={trigger} close={dismiss}>
          <CommandMenu
            label="更多文章操作"
            items={[
              {
                id: 'previous', label: '上一篇', icon: ChevronLeft, disabled: busy || !previous,
                run: () => { dismiss(); previous?.() },
              },
              {
                id: 'next', label: '下一篇', icon: ChevronRight, disabled: busy || !next,
                run: () => { dismiss(); next?.() },
              },
              ...(retry ? [{
                id: 'retry-save',
                label: '重试保存',
                icon: CloudOff,
                disabled: busy,
                run: () => { dismiss(); retry() },
              }] : []),
              {
                id: 'save-copy',
                label: '另存为本地副本',
                icon: Save,
                disabled: busy,
                run: () => { dismiss(); open('copy') },
              },
              {
                id: 'markdown',
                label: '复制 Markdown 原文',
                icon: FileCode2,
                disabled: !ready,
                run: () => {
                  dismiss()
                  output('markdown')
                },
              },
              {
                id: 'pdf',
                label: '导出 PDF',
                icon: FileDown,
                disabled: !ready,
                run: () => {
                  dismiss()
                  output('pdf')
                },
              },
              {
                id: 'wechat',
                label: '导入到公众号',
                icon: Send,
                disabled: !saved,
                group: '',
                run: () => {
                  dismiss()
                  open('wechat')
                },
              },
              {
                id: 'website',
                label: '发布到官网',
                icon: Globe,
                disabled: !saved,
                group: '',
                run: () => {
                  dismiss()
                  open('website')
                },
              },
              {
                id: 'history',
                label: '发布与反馈',
                icon: ChartNoAxesColumn,
                disabled: !saved,
                run: () => { dismiss(); open('history') },
              },
              {
                id: 'keys',
                label: '写作快捷键',
                icon: Keyboard,
                run: () => {
                  dismiss()
                  setHelp(true)
                },
              },
            ]}
          />
        </Floating>
      )}
      {help && (
        <Modal title="写作快捷键" onClose={() => setHelp(false)}>
          <div className="wr-keys">
            {[
              ['插入内容', '/'],
              ['打开当前块菜单', '⌘ /'],
              ['创建块副本', '⌘ D'],
              ['向上或向下移动块', '⌥ ↑ / ↓'],
              ['切换标题或正文', '⌘ ⌥ 1 / 2 / 3 / 0'],
              ['列表缩进或减少缩进', 'Tab / ⇧ Tab'],
              ['在块内换行', '⇧ Enter'],
              ['在下方继续写', '⌘ Enter'],
              ['加粗、斜体、行内代码', '⌘ B / I / E'],
              ['高亮、删除线', '⌘ ⇧ H / S'],
              ['插入或编辑链接', '⌘ K'],
              ['撤销、重做', '⌘ Z / ⌘ ⇧ Z'],
              ['立即保存', '⌘ S'],
            ].map(([name, hint]) => (
              <div key={name}>
                <span>{name}</span>
                <kbd>{hint}</kbd>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  )
}
