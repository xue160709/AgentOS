/**
 * 对话输入框壳：附件、模型与权限弹出层（portal）。
 * Composer chrome managing textarea attachments plus portal pickers.
 */

import { agyVariant, isEffort, type ReasoningEffort } from '../../reasoning-effort'
import { CLI_AGENT_BACKEND_IDS, DEFAULT_AGENT_BACKEND_ID } from '../../claude-chat-types'
import { backendDisplayName, isNativeRow } from '../../model-pick'
import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type {
  Dispatch,
  DragEvent,
  FormEvent,
  KeyboardEvent,
  MouseEvent,
  RefObject,
  SetStateAction,
  ClipboardEvent,
} from 'react'
import type {
  ClaudeChatAttachment,
  ClaudeAgentStatusContextUsage,
  ClaudePermissionMode,
} from '../../claude-chat-types'
import type { SpeechRecognitionStatus } from '../../desktop-types'
import { IconInline } from '../../icon-inline'
import { useI18n } from '../../i18n/i18n'
import { SemanticButton, semanticAliases, useSemanticNodeRef } from '../../multimodal/semantic-controls'
import { ContextUsageView } from '../AppAgentStatusPopover'
import { AttachmentThumb } from './AttachmentThumb'
import { formatBytes } from './format'
import type { ChatModelMenuRow, ComposerSuggestion, ComposerTrigger, PermissionModeRow } from './local-types'

type PopoverBox = {
  left: number
  bottom: number
  width: number
  maxHeight: number
}

type ComposerProps = {
  backend: string
  switching: boolean
  pickerLocked: boolean
  permissionManaged: boolean
  submitIssue?: string
  showSettings: boolean
  showHandoff: boolean
  onBackendChange: (id?: string) => void
  submitting: boolean
  submitError?: string
  onReload?: () => void
  onRestoreFailed?: () => void
  retryWithAttachments?: boolean
  onConfigure: (target?: string) => void
  inputValue: string
  isRunning: boolean
  disabled?: boolean
  activeModelSupportsImages: boolean
  pendingAttachments: ClaudeChatAttachment[]
  permissionMode: ClaudePermissionMode
  permissionModeLabel: string
  permissionModeRows: PermissionModeRow[]
  permissionModeOpen: boolean
  permissionModePopoverBox: PopoverBox | null
  effortOptions?: ReasoningEffort[]
  effort?: ReasoningEffort
  defaultEffort?: ReasoningEffort
  onEffortChange?: (effort?: ReasoningEffort) => void
  modelPickerOpen: boolean
  modelMenuRows: ChatModelMenuRow[]
  modelMenuSelectionKey: string
  modelPopoverBox: PopoverBox | null
  displayModelName: string
  contextUsage?: ClaudeAgentStatusContextUsage
  composerAutocompleteOpen: boolean
  composerAutocompleteBox: PopoverBox | null
  activeComposerTrigger: ComposerTrigger | null
  composerSuggestions: ComposerSuggestion[]
  composerSuggestionIndex: number
  speechRecognitionSupported: boolean
  speechRecognitionStatus: SpeechRecognitionStatus
  chatInputRef: RefObject<HTMLTextAreaElement | null>
  composerAutocompleteSurfaceRef: RefObject<HTMLDivElement | null>
  permissionModePickerRef: RefObject<HTMLDivElement | null>
  permissionModePopoverAnchorRef: RefObject<HTMLButtonElement | null>
  permissionModePopoverSurfaceRef: RefObject<HTMLDivElement | null>
  modelPickerRef: RefObject<HTMLDivElement | null>
  modelPopoverAnchorRef: RefObject<HTMLButtonElement | null>
  modelPopoverSurfaceRef: RefObject<HTMLDivElement | null>
  setPermissionMode: Dispatch<SetStateAction<ClaudePermissionMode>>
  setPermissionModeOpen: Dispatch<SetStateAction<boolean>>
  setModelPickerOpen: Dispatch<SetStateAction<boolean>>
  setComposerSuggestionIndex: Dispatch<SetStateAction<number>>
  onInputChange: (value: string, selectionStart: number, selectionEnd: number) => void
  onCompositionStart: () => void
  onCompositionEnd: () => void
  onInputKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  onInputPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void
  onSyncComposerSelection: () => void
  onFormSubmit: (event: FormEvent<HTMLFormElement>) => void
  onDropComposerFiles: (event: DragEvent<HTMLFormElement>) => void
  onSendClick: (event: MouseEvent<HTMLButtonElement>) => void
  onToggleSpeechRecognition: () => void
  onAddComposerAttachments: () => void
  onCompactContext?: () => void
  onCompactContextUnavailable?: () => void
  onRefreshContextUsage?: () => void
  onRemoveComposerAttachment: (attachmentId: string) => void
  onInsertComposerSuggestion: (suggestion: ComposerSuggestion) => void
  onPickChatMenuRow: (row: ChatModelMenuRow) => void
}

/** 主composer表单容器 / Primary composer form rendering portals */
export function Composer({
  backend, switching, pickerLocked, permissionManaged, submitIssue, showSettings, showHandoff,
  onBackendChange, onConfigure, submitting, submitError, onReload, onRestoreFailed, retryWithAttachments,
  inputValue,
  isRunning,
  disabled = false,
  activeModelSupportsImages,
  pendingAttachments,
  permissionMode,
  permissionModeLabel,
  permissionModeRows,
  permissionModeOpen,
  permissionModePopoverBox,
  effortOptions = [],
  effort,
  defaultEffort,
  onEffortChange,
  modelPickerOpen,
  modelMenuRows,
  modelMenuSelectionKey,
  modelPopoverBox,
  displayModelName,
  contextUsage,
  composerAutocompleteOpen,
  composerAutocompleteBox,
  activeComposerTrigger,
  composerSuggestions,
  composerSuggestionIndex,
  speechRecognitionSupported,
  speechRecognitionStatus,
  chatInputRef,
  composerAutocompleteSurfaceRef,
  permissionModePickerRef,
  permissionModePopoverAnchorRef,
  permissionModePopoverSurfaceRef,
  modelPickerRef,
  modelPopoverAnchorRef,
  modelPopoverSurfaceRef,
  setPermissionMode,
  setPermissionModeOpen,
  setModelPickerOpen,
  setComposerSuggestionIndex,
  onInputChange,
  onCompositionStart,
  onCompositionEnd,
  onInputKeyDown,
  onInputPaste,
  onSyncComposerSelection,
  onFormSubmit,
  onDropComposerFiles,
  onSendClick,
  onToggleSpeechRecognition,
  onAddComposerAttachments,
  onCompactContext,
  onCompactContextUnavailable,
  onRefreshContextUsage,
  onRemoveComposerAttachment,
  onInsertComposerSuggestion,
  onPickChatMenuRow,
}: ComposerProps) {
  const { t } = useI18n()
  const [dragDepth, setDragDepth] = useState(0)
  const hasSendText = inputValue.trim().length > 0
  const hasComposerAttachments = pendingAttachments.length > 0
  const hasUnsupportedImageAttachment =
    !activeModelSupportsImages && pendingAttachments.some((attachment) => attachment.kind === 'image')
  const speechRecognitionActive =
    speechRecognitionStatus === 'starting' ||
    speechRecognitionStatus === 'requesting_permission' ||
    speechRecognitionStatus === 'listening' ||
    speechRecognitionStatus === 'transcribing'
  const speechRecognitionButtonTitle =
    speechRecognitionStatus === 'listening'
      ? t('chat.voiceStopTitle')
      : speechRecognitionActive
        ? t('chat.voiceCancelTitle')
        : t('chat.voiceStartTitle')
  const speechRecognitionButtonAriaLabel =
    speechRecognitionStatus === 'listening'
      ? t('chat.voiceStopAria')
      : speechRecognitionActive
        ? t('chat.voiceCancelAria')
        : t('chat.voiceStartAria')
  const speechRecognitionButtonClassName = [
    'composer-icon-button',
    'composer-voice-button',
    speechRecognitionStatus === 'listening' ? 'composer-voice-button--listening' : '',
    speechRecognitionActive ? 'is-active' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const isDragActive = dragDepth > 0 && !isRunning
  const formClassName = `chat-composer${isDragActive ? ' is-drag-active' : ''}`
  const chatInputSemanticRef = useSemanticNodeRef<HTMLTextAreaElement>(
    {
      id: 'agentos.control.composer.input',
      role: 'textbox',
      label: t('omni.controls.composerInput'),
      actions: ['focus', 'setText', 'appendText', 'clear'],
      state: {
        hasText: hasSendText,
        attachmentCount: pendingAttachments.length,
        running: isRunning,
      },
      hint: { aliases: semanticAliases(t, 'omni.aliases.composerInput') },
    },
    chatInputRef,
  )
  const permissionModeButtonRef = useSemanticNodeRef<HTMLButtonElement>(
    {
      id: 'agentos.control.composer.permissionMode',
      role: 'button',
      label: t('chat.permissionModeAria'),
      actions: ['press'],
      state: { open: permissionModeOpen, mode: permissionMode, running: isRunning },
      hint: { aliases: semanticAliases(t, 'omni.aliases.permissionMode') },
    },
    permissionModePopoverAnchorRef,
  )
  const modelButtonRef = useSemanticNodeRef<HTMLButtonElement>(
    {
      id: 'agentos.control.composer.modelPicker',
      role: 'button',
      label: t('chat.modelPickerAria'),
      actions: ['press'],
      state: {
        open: modelPickerOpen,
        model: displayModelName,
        enabled: !pickerLocked && !disabled && modelMenuRows.length > 0,
      },
      hint: { aliases: semanticAliases(t, 'omni.aliases.modelPicker') },
    },
    modelPopoverAnchorRef,
  )

  const hasFileDrag = (event: DragEvent<HTMLFormElement>) => Array.from(event.dataTransfer.types).includes('Files')

  return (
    <div className="chat-composer-wrap no-drag">
      <form
        className={formClassName}
        id="chat-form"
        onSubmit={onFormSubmit}
        onDragEnter={(event) => {
          if (isRunning || !hasFileDrag(event)) return
          event.preventDefault()
          event.stopPropagation()
          setDragDepth((depth) => depth + 1)
        }}
        onDragOver={(event) => {
          if (isRunning || !hasFileDrag(event)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
        }}
        onDragLeave={(event) => {
          if (isRunning || !hasFileDrag(event)) return
          event.preventDefault()
          event.stopPropagation()
          setDragDepth((depth) => Math.max(0, depth - 1))
        }}
        onDrop={(event) => {
          if (isRunning || !hasFileDrag(event)) return
          event.preventDefault()
          event.stopPropagation()
          setDragDepth(0)
          onDropComposerFiles(event)
        }}
      >
        {pendingAttachments.length > 0 ? (
          <div className="composer-attachments" aria-label={t('chat.attachmentsAria')}>
            {pendingAttachments.map((attachment) => (
              <ComposerAttachmentPreview
                key={attachment.id}
                attachment={attachment}
                onRemove={() => onRemoveComposerAttachment(attachment.id)}
              />
            ))}
          </div>
        ) : null}
        <textarea
          ref={chatInputSemanticRef}
          readOnly={submitting}
          className="chat-input"
          id="chat-input"
          rows={1}
          placeholder={t('chat.composerPlaceholder')}
          autoComplete="off"
          spellCheck={false}
          data-mm-label={t('omni.controls.composerInput')}
          data-mm-aliases={semanticAliases(t, 'omni.aliases.composerInput')}
          disabled={disabled}
          value={inputValue}
          onChange={(event) => onInputChange(event.target.value, event.target.selectionStart, event.target.selectionEnd)}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
          onKeyDown={onInputKeyDown}
          onPaste={onInputPaste}
          onKeyUp={onSyncComposerSelection}
          onClick={onSyncComposerSelection}
          onSelect={onSyncComposerSelection}
        />
        {composerAutocompleteOpen && composerAutocompleteBox
          ? createPortal(
              <div
                ref={composerAutocompleteSurfaceRef}
                className="composer-autocomplete-popover"
                role="listbox"
                aria-label={activeComposerTrigger?.kind === 'slash' ? t('chat.autocompleteSlashAria') : t('chat.autocompleteMentionAria')}
                style={{
                  position: 'fixed',
                  left: composerAutocompleteBox.left,
                  bottom: composerAutocompleteBox.bottom,
                  width: composerAutocompleteBox.width,
                  maxHeight: composerAutocompleteBox.maxHeight,
                }}
              >
                {composerSuggestions.map((suggestion, index) => (
                  <button
                    key={suggestion.id}
                    type="button"
                    role="option"
                    aria-selected={index === composerSuggestionIndex}
                    className={`composer-autocomplete-option${index === composerSuggestionIndex ? ' is-selected' : ''}`}
                    data-mm-label={suggestion.title}
                    data-mm-aliases={suggestion.subtitle}
                    onMouseEnter={() => setComposerSuggestionIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => onInsertComposerSuggestion(suggestion)}
                  >
                    <IconInline
                      name={
                        suggestion.kind === 'file'
                          ? suggestion.item.type === 'directory'
                            ? 'folder'
                            : 'file'
                          : suggestion.kind === 'agent'
                            ? 'branch'
                            : 'chip'
                      }
                    />
                    <span className="composer-autocomplete-option__copy">
                      <span>{suggestion.title}</span>
                      <span>{suggestion.subtitle}</span>
                    </span>
                  </button>
                ))}
              </div>,
              document.body,
            )
          : null}
        {(submitIssue || submitError || switching || showHandoff || permissionManaged || onRestoreFailed) && (
          <div className="composer-notices" role="status">
            {submitIssue && <span>{submitIssue}</span>}
            {switching && <button data-mm-label={t('chat.cancelBackend')} type="button" disabled={pickerLocked} onClick={() => onBackendChange()}>{t('chat.cancelBackend')}</button>}
            {submitError && !submitIssue && <span>{submitError}</span>}
            {onRestoreFailed && (
              <button data-mm-label={t(retryWithAttachments ? 'chat.restoreWithAttachments' : 'chat.restoreFailed')} type="button" className="composer-restore" onClick={onRestoreFailed}>
                {t(retryWithAttachments ? 'chat.restoreWithAttachments' : 'chat.restoreFailed')}
              </button>
            )}
            {onReload && <button data-mm-label={t('chat.retryLoad')} type="button" onClick={onReload}>{t('chat.retryLoad')}</button>}
            {showSettings && <button data-mm-label={t('chat.configureBackend')} type="button" onClick={()=>onConfigure()}>{t('chat.configureBackend')}</button>}
            {showHandoff && <span>{t('chat.handoffNotice')}</span>}
            {permissionManaged && <span>{t('chat.permissionModeManagedElsewhere')}</span>}
          </div>
        )}
        <div className="composer-footer">
          <div className="composer-actions">
            <SemanticButton
              type="button"
              className="composer-icon-button"
              title={activeModelSupportsImages ? t('chat.addAttachmentTitle') : t('chat.addTextAttachmentTitle')}
              aria-label={activeModelSupportsImages ? t('chat.addAttachmentAria') : t('chat.addTextAttachmentAria')}
              disabled={isRunning || disabled}
              semantic={{
                id: 'agentos.control.composer.addAttachment',
                role: 'button',
                label: activeModelSupportsImages ? t('chat.addAttachmentAria') : t('chat.addTextAttachmentAria'),
                actions: ['press'],
                state: { enabled: !isRunning && !disabled, supportsImages: activeModelSupportsImages },
                hint: { aliases: semanticAliases(t, 'omni.aliases.addAttachment') },
              }}
              onClick={() => onAddComposerAttachments()}
            >
              <IconInline name="paperclip" />
            </SemanticButton>
            <label className="composer-model-button composer-backend">
              <span>{backendDisplayName(backend)}</span>
              <IconInline name="chevron" />
              <select data-mm-label={t('chat.backendPicker')} aria-label={t('chat.backendPicker')} value={backend} disabled={pickerLocked || disabled}
                onChange={(event) => onBackendChange(event.currentTarget.value)}
                onKeyDown={(event) => { if (event.key === 'Escape') onBackendChange() }}>
                {[...new Set([DEFAULT_AGENT_BACKEND_ID, ...CLI_AGENT_BACKEND_IDS, backend])].map((id) => (
                  <option key={id} value={id}>{backendDisplayName(id)}</option>
                ))}
              </select>
            </label>
            <div className="composer-model-picker" ref={modelPickerRef}>
              <button
                ref={modelButtonRef}
                type="button"
                className={`composer-model-button${modelPickerOpen ? ' is-open' : ''}`}
                id="composer-model-trigger"
                title={t('chat.modelPickerTitle') + ' · ' + displayModelName}
                aria-label={t('chat.modelPickerAria') + ' · ' + displayModelName}
                aria-expanded={modelPickerOpen}
                aria-haspopup="menu"
                disabled={pickerLocked || disabled || modelMenuRows.length === 0}
                onClick={() => {
                  if (pickerLocked || modelMenuRows.length === 0) return
                  setModelPickerOpen((open) => !open)
                }}
              >
                <span id="composer-model">{displayModelName}</span>
                <IconInline name="chevron" />
              </button>
              {modelPickerOpen && modelMenuRows.length > 0 && modelPopoverBox
                ? createPortal(
                    <div
                      ref={modelPopoverSurfaceRef}
                      className="composer-model-popover"
                      role="menu"
                      aria-label={t('chat.modelMenuAria')}
                      style={{
                        position: 'fixed',
                        left: modelPopoverBox.left,
                        bottom: modelPopoverBox.bottom,
                        width: modelPopoverBox.width,
                        maxHeight: modelPopoverBox.maxHeight,
                      }}
                    >
                      {[false, true].map(native => {
                        const options = modelMenuRows.filter(row => isNativeRow(row) === native)
                        if (!options.length) return null
                        const heading = native
                          ? t('settings.models.nativeGroup', {name: backendDisplayName(backend)})
                          : t('settings.models.providersHeading')
                        return (
                          <div key={heading} role="group" aria-label={heading}>
                            <div className="composer-model-group">{heading}</div>
                            {options.map(row => {
                              const checked = row.pickKey === modelMenuSelectionKey
                              return (
                                <button
                                  key={row.pickKey}
                                  type="button"
                                  role="menuitemradio"
                                  className={`composer-model-option${checked ? ' is-selected' : ''}`}
                                  aria-checked={checked}
                                  title={row.metaLine || undefined}
                                  data-mm-label={row.headline}
                                  data-mm-aliases={row.metaLine}
                                  onClick={() => onPickChatMenuRow(row)}
                                >
                                  <span className="composer-model-option__label">
                                    <span>{backend === 'antigravity' ? agyVariant(row.anthropicModelId).family : row.headline}</span>
                                    {row.supportsImages ? (
                                      <span
                                        className="composer-model-option__capability"
                                        title={t('chat.modelSupportsImages')}
                                        aria-label={t('chat.modelSupportsImages')}
                                      >
                                        <IconInline name="image" />
                                      </span>
                                    ) : null}
                                  </span>
                                  {!native && <span className="composer-model-option__meta">{row.metaLine}</span>}
                                </button>
                              )
                            })}
                          </div>
                        )
                      })}
                      <div className="composer-model-links">
                        {backend!=='antigravity' && <button type="button" className="btn btn-ghost btn-compact" role="menuitem" data-mm-label={t('settings.models.add')} onClick={()=>onConfigure('add')}>
                          <IconInline name="plus"/>{t('settings.models.add')}
                        </button>}
                        <button type="button" className="btn btn-ghost btn-compact" role="menuitem" data-mm-label={t('settings.models.manageModels')} onClick={()=>onConfigure('models')}>
                          {t('settings.models.manageModels')}
                        </button>
                      </div>
                    </div>,
                    document.body,
                  )
                : null}
            </div>
            {(effortOptions.length > 0 || (effort && !switching)) && <label
              className="composer-model-button composer-backend composer-effort"
              title={t('effort.help')}>
              <span>{t('effort.short')} · {t(`effort.${effort || defaultEffort || 'default'}`)}</span>
              <IconInline name="chevron" />
              <select data-testid="composer-effort" data-mm-label={t('effort.label')} aria-label={t('effort.label')}
                disabled={pickerLocked || disabled || switching || !onEffortChange} value={effort ?? ''}
                onChange={event => {
                  const next = event.currentTarget.value
                  if (!next) onEffortChange?.()
                  else if (isEffort(next)) onEffortChange?.(next)
                }}>
                <option value="">{t('effort.default')}{defaultEffort ? ' · ' + t(`effort.${defaultEffort}`) : ''}</option>
                {effort && !effortOptions.includes(effort) && <option disabled value={effort}>{t('effort.unavailable')}</option>}
                {effortOptions.map(level=><option key={level} value={level}>{t(`effort.${level}`)}</option>)}
              </select>
            </label>}
            <div className="composer-mode-picker" ref={permissionModePickerRef}>
              <button
                ref={permissionModeButtonRef}
                type="button"
                className={`composer-mode-button${permissionModeOpen ? ' is-open' : ''}`}
                title={t(permissionManaged ? 'chat.permissionModeManagedElsewhere' : 'chat.permissionModeTitle')}
                aria-label={t('chat.permissionModeAria') + ' · ' + permissionModeLabel}
                aria-expanded={permissionModeOpen}
                aria-haspopup="menu"
                disabled={pickerLocked || disabled || permissionManaged}
                onClick={() => {
                  if (isRunning) return
                  setPermissionModeOpen((open) => !open)
                }}
              >
                <IconInline name="shield" />
                <span>{permissionModeLabel}</span>
                <IconInline name="chevron" />
              </button>
              {permissionModeOpen && permissionModePopoverBox
                ? createPortal(
                    <div
                      ref={permissionModePopoverSurfaceRef}
                      className="composer-mode-popover"
                      role="menu"
                      aria-label={t('chat.permissionModeMenuAria')}
                      style={{
                        position: 'fixed',
                        left: permissionModePopoverBox.left,
                        bottom: permissionModePopoverBox.bottom,
                        width: permissionModePopoverBox.width,
                        maxHeight: permissionModePopoverBox.maxHeight,
                      }}
                    >
                      {permissionModeRows.map((row) => {
                        const checked = row.mode === permissionMode
                        return (
                          <button data-mm-label={row.label} data-mm-aliases={row.description}
                            key={row.mode}
                            type="button"
                            role="menuitemradio"
                            className={`composer-mode-option${checked ? ' is-selected' : ''}`}
                            aria-checked={checked}
                            onClick={() => {
                              setPermissionMode(row.mode)
                              setPermissionModeOpen(false)
                              chatInputRef.current?.focus()
                            }}
                          >
                            <span className="composer-mode-option__label">{row.label}</span>
                            <span className="composer-mode-option__meta">{row.description}</span>
                          </button>
                        )
                      })}
                    </div>,
                    document.body,
                  )
                : null}
            </div>
          </div>
          <div className="composer-actions composer-actions--end">
            <span className={`composer-context-meter-shell${contextUsage ? ' has-meter' : ''}`} aria-hidden={contextUsage ? undefined : true}>
              {contextUsage ? (
                <ContextUsageMeter
                  context={contextUsage}
                  compactDisabledReason={isRunning ? 'running' : onCompactContext ? undefined : 'unsupported'}
                  onCompact={onCompactContext}
                  onDisabledClick={onCompactContextUnavailable}
                  onRefresh={onRefreshContextUsage}
                />
              ) : null}
            </span>
            {speechRecognitionSupported ? (
              <SemanticButton
                type="button"
                className={speechRecognitionButtonClassName}
                title={speechRecognitionButtonTitle}
                aria-label={speechRecognitionButtonAriaLabel}
                aria-pressed={speechRecognitionActive}
                disabled={isRunning || disabled}
                semantic={{
                  id: 'agentos.control.composer.voice',
                  role: 'button',
                  label: speechRecognitionButtonAriaLabel,
                  actions: ['press'],
                  state: {
                    active: speechRecognitionActive,
                    status: speechRecognitionStatus,
                    enabled: !isRunning && !disabled,
                  },
                  hint: { aliases: semanticAliases(t, 'omni.aliases.voiceInput') },
                }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={onToggleSpeechRecognition}
              >
                <IconInline name="mic" />
              </SemanticButton>
            ) : null}
            <SemanticButton
              type="submit"
              className="composer-send-button"
              id="btn-send"
              title={isRunning ? t('chat.stop') : hasUnsupportedImageAttachment ? t('chat.imageInputDisabledTitle') : t('chat.send')}
              aria-label={isRunning ? t('chat.stop') : t('chat.send')}
              disabled={disabled || (!isRunning && (submitting || Boolean(submitIssue) || (!hasSendText && !hasComposerAttachments) || hasUnsupportedImageAttachment))}
              semantic={{
                id: 'agentos.control.composer.send',
                role: 'button',
                label: isRunning ? t('chat.stop') : t('chat.send'),
                actions: ['press'],
                state: {
                  running: isRunning,
                  hasText: hasSendText,
                  attachmentCount: pendingAttachments.length,
                  hasUnsupportedImageAttachment,
                },
                hint: { aliases: semanticAliases(t, 'omni.aliases.send') },
              }}
              onClick={onSendClick}
            >
              <IconInline name={isRunning ? 'stop' : 'send'} />
            </SemanticButton>
          </div>
        </div>
      </form>
    </div>
  )
}

function ContextUsageMeter({
  context,
  compactDisabledReason,
  onCompact,
  onDisabledClick,
  onRefresh,
}: {
  context: ClaudeAgentStatusContextUsage
  compactDisabledReason?: 'running' | 'unsupported'
  onCompact?: () => void
  onDisabledClick?: () => void
  onRefresh?: () => void
}) {
  const { t } = useI18n()
  const anchorRef = useRef<HTMLButtonElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const lastRefreshAtRef = useRef(0)
  const [open, setOpen] = useState(false)
  const [popoverBox, setPopoverBox] = useState<PopoverBox | null>(null)
  const percentage = clampContextPercentage(context.percentage)
  const categories = useMemo(
    () => context.categories.filter((category) => category.tokens > 0).sort((a, b) => b.tokens - a.tokens),
    [context.categories],
  )
  const isCompactDisabled = Boolean(compactDisabledReason)
  const compactTitle =
    compactDisabledReason === 'running'
      ? t('chat.contextCompactDisabledTitle')
      : compactDisabledReason === 'unsupported'
        ? t('chat.contextCompactUnavailableTitle')
        : t('chat.contextCompactTitle')
  const compactAriaLabel =
    compactDisabledReason === 'running'
      ? t('chat.contextCompactDisabledAria', { percent: Math.round(percentage) })
      : compactDisabledReason === 'unsupported'
        ? t('chat.contextCompactUnavailableAria', { percent: Math.round(percentage) })
        : t('chat.contextCompactAria', { percent: Math.round(percentage) })
  const semanticAnchorRef = useSemanticNodeRef<HTMLButtonElement>(
    {
      id: 'agentos.control.composer.contextMeter',
      role: 'button',
      label: t('omni.controls.contextMeter'),
      actions: ['press'],
      state: {
        open,
        percent: Math.round(percentage),
        compactDisabledReason: compactDisabledReason ?? '',
      },
      hint: { aliases: semanticAliases(t, 'omni.aliases.contextMeter') },
    },
    anchorRef,
  )

  const clearCloseTimer = () => {
    if (closeTimerRef.current === null) return
    window.clearTimeout(closeTimerRef.current)
    closeTimerRef.current = null
  }

  const requestRefresh = () => {
    const now = Date.now()
    if (!onRefresh || now - lastRefreshAtRef.current < 5000) return
    lastRefreshAtRef.current = now
    onRefresh()
  }

  const openPopover = () => {
    clearCloseTimer()
    setOpen(true)
    requestRefresh()
  }

  const scheduleClose = () => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => setOpen(false), 120)
  }

  const runCompactAction = () => {
    if (isCompactDisabled || !onCompact) {
      if (compactDisabledReason === 'unsupported') onDisabledClick?.()
      return
    }
    setOpen(false)
    onCompact()
  }

  useEffect(() => () => clearCloseTimer(), [])

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) {
      setPopoverBox(null)
      return
    }
    const gap = 8
    const pad = 8
    const maxListPx = 360

    const sync = () => {
      const anchor = anchorRef.current
      if (!anchor) return
      const r = anchor.getBoundingClientRect()
      const width = Math.min(360, Math.max(280, window.innerWidth - pad * 2))
      let left = r.left + r.width / 2 - width / 2
      if (left + width > window.innerWidth - pad) left = window.innerWidth - pad - width
      if (left < pad) left = pad
      const bottom = window.innerHeight - r.top + gap
      const maxHeight = Math.min(maxListPx, Math.max(160, r.top - pad - gap))
      setPopoverBox({ left, bottom, width, maxHeight })
    }

    sync()
    window.addEventListener('resize', sync)
    document.addEventListener('scroll', sync, true)
    return () => {
      window.removeEventListener('resize', sync)
      document.removeEventListener('scroll', sync, true)
    }
  }, [open])

  return (
    <>
      <button
        ref={semanticAnchorRef}
        type="button"
        className={`composer-context-meter${open ? ' is-open' : ''}`}
        title={t('chat.contextUsageTitle')}
        aria-label={t('chat.contextUsageAria', { percent: Math.round(percentage) })}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-mm-label={t('chat.contextUsageAria', { percent: Math.round(percentage) })}
        data-mm-aliases={t('chat.contextUsageTitle')}
        onMouseEnter={openPopover}
        onMouseLeave={scheduleClose}
        onFocus={openPopover}
        onBlur={scheduleClose}
        onClick={() => {
          openPopover()
        }}
      >
        <span
          className="composer-context-meter__ring"
          style={{
            '--context-meter-angle': `${percentage * 3.6}deg`,
            '--context-meter-color': contextMeterColor(percentage),
          } as CSSProperties}
          aria-hidden="true"
        />
      </button>
      {open && popoverBox
        ? createPortal(
            <div
              className="composer-context-popover"
              role="dialog"
              aria-label={t('statusPanel.contextSection')}
              style={{
                position: 'fixed',
                left: popoverBox.left,
                bottom: popoverBox.bottom,
                width: popoverBox.width,
                maxHeight: popoverBox.maxHeight,
              }}
              onMouseEnter={() => {
                clearCloseTimer()
                setOpen(true)
              }}
              onMouseLeave={scheduleClose}
              onFocus={() => {
                clearCloseTimer()
                setOpen(true)
              }}
              onBlur={scheduleClose}
            >
              <ContextUsageView context={context} categories={categories} />
              <div className="composer-context-popover__actions">
                <button
                  type="button"
                  className={`composer-context-popover__compact${isCompactDisabled ? ' is-disabled' : ''}`}
                  title={compactTitle}
                  aria-label={compactAriaLabel}
                  aria-disabled={isCompactDisabled || undefined}
                  data-mm-label={compactAriaLabel}
                  data-mm-aliases={compactTitle}
                  onClick={runCompactAction}
                >
                  {t('chat.contextCompactTitle')}
                </button>
                {compactDisabledReason === 'unsupported' ? (
                  <span>{t('chat.contextCompactUnavailableHelp')}</span>
                ) : compactDisabledReason === 'running' ? (
                  <span>{t('chat.contextCompactDisabledHelp')}</span>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  )
}

function clampContextPercentage(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, value))
}

function contextMeterColor(percentage: number): string {
  if (percentage >= 90) return 'var(--red-500)'
  if (percentage >= 70) return 'var(--orange-400)'
  return 'var(--color-token-text-secondary)'
}

function ComposerAttachmentPreview({
  attachment,
  onRemove,
}: {
  attachment: ClaudeChatAttachment
  onRemove: () => void
}) {
  const { t } = useI18n()
  const label = attachment.kind === 'image' ? t('chat.attachmentImage') : t('chat.attachmentText')

  return (
    <div className={`composer-attachment composer-attachment--${attachment.kind}`}>
      <AttachmentThumb attachment={attachment} />
      <span className="composer-attachment__copy">
        <span>{attachment.name}</span>
        <span>{[label, attachment.preview || formatBytes(attachment.size)].filter(Boolean).join(' · ')}</span>
      </span>
      <button
        type="button"
        className="composer-attachment__remove"
        title={t('chat.removeAttachment')}
        aria-label={t('chat.removeAttachment')}
        data-mm-label={t('chat.removeAttachment')}
        data-mm-aliases={attachment.name}
        onClick={onRemove}
      >
        <IconInline name="x" />
      </button>
    </div>
  )
}
