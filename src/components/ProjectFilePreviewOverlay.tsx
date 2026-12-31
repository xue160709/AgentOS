import { fileNamed, useVoiceState, useWorkspaceVoice, voiceEdit } from '../multimodal/workspace-voice'
import { FileActions } from './WorkspaceFileActions'
/**
 * 项目文件预览浮层：只覆盖中央工作区，不进入左右侧栏。
 * Project file preview overlay scoped to the center workspace only.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { IconInline } from '../icon-inline'
import { useI18n } from '../i18n/i18n'
import type { ProjectFilePreviewResult } from './types'
import { renderMarkdown } from './chat/markdown'
import { findPreviewMatch } from './preview-find'

type ProjectFilePreviewReady = Extract<ProjectFilePreviewResult, { ok: true }>

export type ProjectFilePreviewOverlayState =
  | {
      status: 'loading'
      path: string
      relativePath: string
      name: string
    }
  | {
      status: 'ready'
      file: ProjectFilePreviewReady
      findQuery?: string
    }
  | {
      status: 'error'
      path: string
      relativePath?: string
      name?: string
      message: string
    }

type ProjectFilePreviewOverlayProps = {
  preview: ProjectFilePreviewOverlayState
  onClose: () => void
}

export function ProjectFilePreviewOverlay({ preview, onClose }: ProjectFilePreviewOverlayProps) {
  const { t } = useI18n()
  const title = preview.status === 'ready' ? preview.file.name : preview.name || t('filePanel.previewTitle')
  const relativePath = preview.status === 'ready' ? preview.file.relativePath : preview.relativePath
  const kind = preview.status === 'ready' ? preview.file.kind : null
  const size = preview.status === 'ready' ? preview.file.size : null
  const canFind = preview.status === 'ready' && kind !== 'image'
  const content = canFind ? preview.file.content ?? '' : ''
  const [findQuery, setFindQuery] = useState(preview.status === 'ready' ? preview.findQuery : undefined)
  const [matchIndex, setMatchIndex] = useState(0)
  const findOpen = canFind && findQuery !== undefined
  const findInput = useRef<HTMLInputElement>(null)
  const findButton = useRef<HTMLButtonElement>(null)
  const marker = useRef<HTMLElement>(null)
  const match = useMemo(() => findPreviewMatch(content, findQuery ?? '', matchIndex), [content, findQuery, matchIndex])
  const moveMatch = (step: number) => {
    if (match.total) setMatchIndex(current => (current + step + match.total) % match.total)
  }
  const openFind = () => {
    setFindQuery(current => current ?? '')
    findInput.current?.focus()
    findInput.current?.select()
  }
  const closeFind = () => {
    setFindQuery(undefined)
    setMatchIndex(0)
    findButton.current?.focus()
  }
  const previewState = useVoiceState({ findQuery, matchIndex, match })
  useWorkspaceVoice(canFind && preview.status === 'ready' && [preview.file.path, size, findQuery, matchIndex], {
    findInPreview: ([name, term]) => (fileNamed(title, name) || /^(?:文件|预览|文档|稿子)$/.test(name)) &&
      voiceEdit([title, term], () => { setFindQuery(term); setMatchIndex(0) },
        () => previewState.current.findQuery === term && previewState.current.matchIndex === 0 && !!findInput.current),
    nextInPreview: ([term = findQuery]) => findOpen && !!term && term === findQuery && match.total > 0 &&
      voiceEdit([title, term, matchIndex], () => moveMatch(1),
        () => previewState.current.matchIndex === (matchIndex + 1) % match.total && !!marker.current),
  }, '.project-file-preview-panel')

  const markdownHtml = useMemo(() => {
    if (preview.status !== 'ready' || preview.file.kind !== 'markdown') return ''
    return renderMarkdown(preview.file.content ?? '')
  }, [preview])

  useEffect(() => {
    if (findOpen) {
      findInput.current?.focus()
      findInput.current?.select()
    }
  }, [findOpen])

  useEffect(() => {
    marker.current?.scrollIntoView({ block: 'center' })
  }, [match])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || document.querySelector('.workspace-file-menu, .app-search-overlay')) return
      if (canFind && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        event.stopImmediatePropagation()
        openFind()
        return
      }
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (findOpen) closeFind()
      else onClose()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [onClose, canFind, findOpen])

  return (
    <div className="project-file-preview-overlay" onMouseDown={(event) => event.currentTarget === event.target && onClose()}>
      <section className="project-file-preview-panel" role="dialog" aria-labelledby="project-file-preview-title" onMouseDown={(event) => event.stopPropagation()}>
        <header className="project-file-preview-header" data-workspace-path={preview.status === 'ready' ? preview.file.path : undefined}>
          <div className="project-file-preview-title-block">
            <span className="project-file-preview-title-icon">
              <IconInline name={kind === 'image' ? 'image' : 'file'} />
            </span>
            <div className="project-file-preview-title-text">
              <h2 id="project-file-preview-title">{title}</h2>
              {relativePath ? <span title={relativePath}>{relativePath}</span> : null}
            </div>
          </div>
          <div className="project-file-preview-actions">
            {canFind && (
              <button type="button" ref={findButton} className="btn btn-toolbar" aria-expanded={findOpen}
                aria-label={t('filePanel.find')} title={t('filePanel.find')} data-mm-label={t('filePanel.find')} onClick={openFind}>
                <IconInline name="search" />
              </button>
            )}
            {preview.status === 'ready' && <FileActions target={{ source: preview.file.path, literal: true }} />}
            {kind ? <span className="project-file-preview-chip">{previewKindLabel(kind, t)}</span> : null}
            {size !== null ? <span className="project-file-preview-chip">{formatBytes(size)}</span> : null}
            <button
              type="button"
              className="btn btn-toolbar project-file-preview-close"
              title={t('filePanel.previewCloseTitle')}
              aria-label={t('filePanel.previewCloseAria')}
              data-mm-label={t('filePanel.previewCloseAria')}
              onClick={onClose}
            >
              <IconInline name="x" />
            </button>
          </div>
        </header>

        {findOpen && (
          <div className="project-file-preview-find" role="search" aria-label={t('filePanel.find')}>
            <input ref={findInput} type="search" value={findQuery}
              aria-label={t('filePanel.find')} placeholder={t('filePanel.find')} data-mm-label={t('filePanel.find')}
              onChange={event => { setFindQuery(event.currentTarget.value); setMatchIndex(0) }}
              onKeyDown={event => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                event.preventDefault()
                moveMatch(event.shiftKey ? -1 : 1)
              }}
            />
            <span role="status">{findQuery ? (match.total ? (matchIndex + 1) + ' / ' + match.total : t('filePanel.findNone')) : ''}</span>
            {([-1, 1, 0] as const).map(step => {
              const label = t(step === -1 ? 'filePanel.findPrevious' : step === 1 ? 'filePanel.findNext' : 'filePanel.findClose')
              return (
                <button key={step} type="button" className="btn btn-toolbar" disabled={step !== 0 && match.total === 0}
                  title={label} aria-label={label} data-mm-label={label} onClick={() => step === 0 ? closeFind() : moveMatch(step)}>
                  <IconInline name={step === -1 ? 'arrowUp' : step === 1 ? 'arrowDown' : 'x'} />
                </button>
              )
            })}
          </div>
        )}

        <div className="project-file-preview-content">
          {preview.status === 'loading' ? (
            <div className="project-file-preview-state" role="status">
              {t('filePanel.previewLoading')}
            </div>
          ) : null}

          {preview.status === 'error' ? (
            <div className="project-file-preview-state is-error" role="alert">
              <IconInline name="file" />
              <span>{preview.message}</span>
            </div>
          ) : null}

          {preview.status === 'ready' && preview.file.kind === 'image' ? (
            preview.file.dataUrl ? (
              <div className="project-file-preview-image-stage">
                <img src={preview.file.dataUrl} alt={preview.file.name} />
              </div>
            ) : (
              <div className="project-file-preview-state is-error" role="alert">
                {t('filePanel.previewUnavailable')}
              </div>
            )
          ) : null}

          {kind === 'markdown' && !findOpen ? (
            <article className="markdown-body project-file-preview-markdown" dangerouslySetInnerHTML={{ __html: markdownHtml }} />
          ) : null}

          {canFind && (kind !== 'markdown' || findOpen) ? (
            <pre className={`project-file-preview-text${kind === 'json' ? ' is-json' : ''}`}>{match.start < 0 ? content : (
              <>{content.slice(0, match.start)}<mark ref={marker}>{content.slice(match.start, match.end)}</mark>{content.slice(match.end)}</>
            )}</pre>
          ) : null}
        </div>
      </section>
    </div>
  )
}

function previewKindLabel(kind: ProjectFilePreviewReady['kind'], t: (path: string) => string): string {
  if (kind === 'markdown') return t('filePanel.previewMarkdown')
  if (kind === 'json') return t('filePanel.previewJson')
  if (kind === 'image') return t('filePanel.previewImage')
  return t('filePanel.previewText')
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}
