import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { useI18n } from '../../i18n/i18n'
import { IconInline } from '../../icon-inline'
import type { IconName } from '../../icons'
import type { LibraryGroup, LibrarySource } from '../../library-contract'

export type Translate = (zh: string, en: string) => string
const zh: Translate = text => text
const en: Translate = (_, text) => text
export function useLanguage() {
  return useI18n().locale === 'en' ? en : zh
}

// Keep IPC details, absolute paths and raw parser diagnostics out of transient errors.
const errors: Record<string, [string, string]> = {
  'library-invalid': ['请检查路径和分组名，分组名不能重复。', 'Check the path and use a unique group name.'],
  'library-limit': [
    '已达数量上限，请分批添加或移除不再使用的来源。',
    'Limit reached. Try a smaller batch or remove unused sources.',
  ],
  'library-storage': [
    '无法保存资料库。请检查本机磁盘空间和写入权限。',
    'Could not save the library. Check disk space and write access.',
  ],
  'library-missing': [
    '找不到原文件。请连接磁盘或在来源中重新定位。',
    'Original unavailable. Reconnect your drive or relink the source.',
  ],
  'library-denied': [
    '无法读取此位置，请检查系统权限或选择其他位置。',
    'Check system permissions or choose a different location.',
  ],
  'library-unsupported': [
    '不支持此格式。请选择 Markdown、纯文本、PDF 或图片（PNG、JPEG、GIF、WebP）。',
    'Choose Markdown, plain text, PDF or an image (PNG, JPEG, GIF, WebP).',
  ],
  'library-too-large': [
    '文件过大。文本最大 4 MiB，PDF 最大 64 MiB，图片最大 10 MiB、单边 16,384 像素、总计 4,000 万像素。',
    'File too large. Maximum size is 4 MiB for text, 64 MiB for PDFs and 10 MiB for images (16,384 pixels per side and 40 megapixels total).',
  ],
  'library-changed': ['资料已更新或移除，请刷新后重试。', 'The item changed or was removed. Refresh and try again.'],
  'library-duplicate': ['此位置已在资料库中，请选择其他位置。', 'This location is already linked. Choose another one.'],
  'library-image-invalid': [
    '图片无法显示。请检查格式和原文件。',
    'Could not display this image. Check the file and format.',
  ],
  'library-binary': ['无法读取二进制文件，请选择文本文件。', 'Choose a text file rather than binary data.'],
  'library-encoding': ['无法识别文字编码，请尝试 UTF-8 文本。', 'Unsupported encoding. Try a UTF-8 document.'],
  'library-pdf-protected': [
    'PDF 已加密，请在本机查看原文件。',
    'This PDF is password protected. View the original on this device.',
  ],
  'library-pdf-invalid': ['无法解析 PDF，请检查原文件。', 'Could not read this PDF. Check the original file.'],
  'library-pdf-timeout': ['PDF 读取超时，请重试或查看原文件。', 'Reading timed out. Retry or view the original PDF.'],
  'library-pdf-unavailable': [
    'PDF 预览暂不可用，请查看原文件。',
    'PDF preview is unavailable. View the original file.',
  ],
  'library-chat': [
    '请先打开一个可使用资料库的普通项目对话，再引用资料。',
    'Open a regular project chat with library access before adding a reference.',
  ],
  'library-path': ['未能获取本地路径，请使用文件或文件夹选择器。', 'Path unavailable. Use the file or folder picker.'],
  'library-full': ['输入框最多可添加 8 项，请先移除部分附件或引用。', 'Remove an attachment or reference first. The limit is 8 items.'],
}

export function problem(error: unknown, tr: Translate) {
  const pair = errors[String(error).match(/library-[\w-]+/)?.[0] ?? '']
  return pair ? tr(...pair) : tr('操作未完成，请重试。', 'Could not complete this action. Please retry.')
}

export function scope(group: LibraryGroup, tr: Translate) {
  return group.access === 'all'
    ? tr('所有项目', 'All projects')
    : group.access === 'projects'
      ? tr(
          group.projectIds.length + ' 个项目',
          group.projectIds.length + (group.projectIds.length === 1 ? ' project' : ' projects'),
        )
      : tr('仅手动引用', 'Manual only')
}

export function status(source: LibrarySource, tr: Translate) {
  return source.status === 'missing'
    ? tr('位置失联', 'Missing')
    : source.status === 'denied'
      ? tr('无权读取', 'Access denied')
      : source.status === 'partial'
        ? tr('部分未读入', 'Partially loaded')
        : ''
}

export function Icon({ name }: { name: IconName }) {
  return <IconInline name={name} className="lib-icon" />
}

type ControlProps = ComponentProps<'button'> & {
  'data-mm-label': string
  icon?: IconName
  variant?: 'primary' | 'danger' | 'ghost' | 'toolbar' | 'plain'
}
export function Control({ 'data-mm-label': label, icon, variant, children, className = '', ...props }: ControlProps) {
  const kind = variant ?? (children ? 'ghost' : 'toolbar')
  return (
    <button
      type="button"
      className={'btn btn-' + kind + ' ' + className}
      title={label}
      aria-label={label}
      data-mm-sensitive="true"
      data-mm-label={label}
      {...props}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  )
}

export function Modal({
  title,
  close,
  busy,
  children,
}: {
  title: string
  close: () => void
  busy: boolean
  children: ReactNode
}) {
  const tr = useLanguage()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    const prev = document.activeElement
    dialog?.showModal()
    dialog?.querySelector<HTMLElement>('[data-start]')?.focus()
    return () => {
      dialog?.close()
      if (prev instanceof HTMLElement && prev.isConnected) prev.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      aria-label={title}
      className="lib-modal"
      ref={ref}
      aria-busy={busy}
      onCancel={event => {
        event.preventDefault()
        if (!busy) close()
      }}
    >
      <header>
        <strong>{title}</strong>
        <Control data-mm-label={tr('关闭', 'Close')} icon="x" disabled={busy} onClick={close} />
      </header>
      {children}
    </dialog>
  )
}

export function CloudNote() {
  const tr = useLanguage()
  return (
    <p className="lib-note">
      <Icon name="shield" />
      {tr(
        '授权包括文件夹内将来新增的支持文件。分组简介、相关原文片段和图片可能发送给云端模型，撤销授权无法收回已发送的内容。',
        'Access includes new supported files in linked folders. Descriptions, excerpts and images may be sent to a cloud model. Revoking access cannot retract content already sent.',
      )}
    </p>
  )
}
