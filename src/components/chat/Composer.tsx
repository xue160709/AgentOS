/**
 * 对话输入框壳：附件、模型与权限弹出层（portal）。
 * Composer chrome managing textarea attachments plus portal pickers.
 */

import { fileNamed, one, useVoiceState, useWorkspaceVoice, voiceEdit } from '../../multimodal/workspace-voice'
import { agyVariant, isEffort, type ReasoningEffort } from '../../reasoning-effort'
import { backendDisplayName, isNativeRow } from '../../model-pick'
import { createPortal } from 'react-dom'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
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
  ChatModelPick,
  ClaudeChatAttachment,
  ClaudeAgentStatusContextUsage,
  ClaudePermissionMode,
} from '../../claude-chat-types'
import type { SpeechRecognitionStatus } from '../../desktop-types'
import { IconInline } from '../../icon-inline'
import { useLabels } from '../collaboration/labels'
import { useI18n } from '../../i18n/i18n'
import { SemanticButton, semanticAliases, useSemanticNodeRef } from '../../multimodal/semantic-controls'
import { ContextUsageView } from '../AppAgentStatusPopover'
import { ComposerReferenceDialog } from './ComposerReferenceDialog'
import { draftReference, mentionQuery } from './composer-references'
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
  libraryEnabled?: boolean
  libraryError?: boolean
  draftNotice?: React.ReactNode
  blockAddReason?: string
  placeholder?: string
  projectFiles?: boolean
  onManageBot?: () => void
  groupControls?: React.ReactNode
  botControls?: React.ReactNode
  fixedBotModel?: boolean
  onInvite?:()=>void
  onBranch?:()=>void
  backend: string
  backendOptions: string[]
  switching: boolean
  pickerLocked: boolean
  permissionManaged: boolean
  submitIssue?: string
  lookupPending: boolean
  hint?: string
  searching: boolean
  showSettings: boolean
  noTools: boolean
  setupLabel: string
  chooseAccount: boolean
  unbound: boolean
  testScope: string
  testPick?: ChatModelPick
  switchOptions: ChatModelMenuRow[]
  permissionForRow: (row: ChatModelMenuRow) => string
  backendOptionLabel: (id: string) => string
  showHandoff: boolean
  onBackendChange: (id?: string) => void
  submitting: boolean
  submitError?: string
  onReload?: () => void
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
  backend, switching, pickerLocked, permissionManaged, submitIssue, hint, searching, lookupPending, showSettings, showHandoff,
  noTools, setupLabel, chooseAccount, unbound, testScope, testPick, switchOptions, permissionForRow, backendOptionLabel,
  onBackendChange,
  backendOptions, onConfigure, submitting, submitError, onReload,
  placeholder, projectFiles = true, onManageBot, botControls,fixedBotModel,groupControls,onInvite,onBranch,draftNotice,blockAddReason,libraryEnabled,libraryError,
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
  const [advanced, setAdvanced] = useState(false)
  const [preview, setPreview] = useState<ClaudeChatAttachment>()
  useLayoutEffect(() => {
    if (preview && !pendingAttachments.includes(preview)) setPreview(undefined)
  }, [preview, pendingAttachments])
  useLayoutEffect(() => {
    if (!composerAutocompleteOpen) return
    composerAutocompleteSurfaceRef.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [composerAutocompleteOpen, composerSuggestionIndex, composerAutocompleteSurfaceRef])
  const startLookup = (prefix: string) => {
    const input = chatInputRef.current
    if (!input) return
    const cursor = prefix === '/' ? 0 : input.selectionStart
    const before = inputValue.slice(0, cursor)
    const after = inputValue.slice(cursor)
    const inserted = before && !/\s$/.test(before) ? ' ' + prefix : prefix
    const next = before.length + inserted.length
    onInputChange(before + inserted + (after && !/^\s/.test(after) ? ' ' : '') + after, next, next)
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(next, next) })
  }
  useEffect(() => {
    if (!permissionModeOpen) setAdvanced(false)
    else if (permissionMode === 'acceptEdits' || permissionMode === 'bypassPermissions') setAdvanced(true)
  }, [permissionModeOpen, permissionMode])
  const toolLabel = unbound ? '' : backendDisplayName(backend)
  const [showAccounts, setShowAccounts] = useState(false)
  const [testState, setTestState] = useState<'testing' | 'replied' | 'changed' | 'busy' | 'failed'>()
  const shown = useVoiceState({ showAccounts, advanced, permissionModeOpen, preview, pendingAttachments })
  useWorkspaceVoice([testScope, testPick, chooseAccount, permissionMode, pendingAttachments.map(file => file.id)], {
    listAccounts: () => chooseAccount && !disabled && !pickerLocked &&
      voiceEdit(testScope, () => setShowAccounts(true), () => shown.current.showAccounts),
    showPermissions: () => !disabled && !pickerLocked && !permissionManaged && !isRunning &&
      voiceEdit(permissionMode, () => {
        setModelPickerOpen(false)
        setPermissionModeOpen(true)
        setAdvanced(true)
      }, () => shown.current.permissionModeOpen && shown.current.advanced &&
        permissionModePopoverSurfaceRef.current?.querySelector('.composer-advanced[aria-expanded=true]')),
    previewAttachment: ([name]) => {
      const file = one(pendingAttachments, item => fileNamed(item.name, name))
      return file && voiceEdit(file.id, () => setPreview(file), () => shown.current.preview === file, file.name)
    },
    removeAttachment: ([name]) => {
      const file = one(pendingAttachments, item => fileNamed(item.name, name))
      return file && !disabled && !submitting && voiceEdit(file.id, () => onRemoveComposerAttachment(file.id),
        () => !shown.current.pendingAttachments.some(item => item.id === file.id), file.name)
    },
  }, chatInputRef)
  const testGeneration = useRef(0)
  const testTarget = JSON.stringify([testScope, testPick])
  useLayoutEffect(() => {
    setTestState(undefined)
    setShowAccounts(false)
    return () => { testGeneration.current++ }
  }, [testTarget, chooseAccount])
  const configure = (target?: string) => {
    if (chooseAccount && !target) { setShowAccounts(open => !open); return }
    setShowAccounts(false)
    onConfigure(target)
  }
  const testConnection = async () => {
    if (!testPick || !window.desktop?.testChatConnection || testState === 'testing') return
    setModelPickerOpen(false)
    const generation = ++testGeneration.current
    setTestState('testing')
    const result = await window.desktop.testChatConnection(testPick).catch(() => 'failed' as const)
    if (generation === testGeneration.current) setTestState(result === 'cancelled' ? undefined : result)
  }
  const effortLabel = !switching && (effort || defaultEffort) ? t(`effort.${effort || defaultEffort}`) : ''
  const modelLabel = [toolLabel, displayModelName, effortLabel].filter(Boolean).join(' · ')
  const [dragDepth, setDragDepth] = useState(0)
  const hasSendText = inputValue.trim().length > 0
  const hasComposerAttachments = pendingAttachments.length > 0
  const hasLibrary = pendingAttachments.some(file => draftReference(file).kind === 'library')
  const lookup = activeComposerTrigger?.kind === 'mention' ? mentionQuery(activeComposerTrigger.query).filter : undefined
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
  const isDragActive = dragDepth > 0 && !isRunning && !blockAddReason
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
        enabled: !pickerLocked && !disabled && !fixedBotModel,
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
          if (blockAddReason || isRunning || !hasFileDrag(event)) return
          event.preventDefault()
          event.stopPropagation()
          setDragDepth((depth) => depth + 1)
        }}
        onDragOver={(event) => {
          if (blockAddReason && hasFileDrag(event)) {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'none'
            return
          }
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
          if ((isRunning && !blockAddReason) || !hasFileDrag(event)) return
          event.preventDefault()
          event.stopPropagation()
          setDragDepth(0)
          onDropComposerFiles(event)
        }}
      >
        {groupControls}
        {preview && <ComposerReferenceDialog preview={preview} onClose={() => setPreview(undefined)} />}
        {pendingAttachments.length > 0 ? (
          <div className="composer-attachments" aria-label={t('chat.attachmentsAria')}>
            {pendingAttachments.map((attachment) => (
              <ComposerAttachmentPreview
                key={attachment.id}
                attachment={attachment}
                removingDisabled={submitting}
                onPreview={() => setPreview(attachment)}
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
          placeholder={blockAddReason ? t('chat.appFollowupPlaceholder') : placeholder ?? t('chat.composerPlaceholder')}
          aria-label={t('omni.controls.composerInput')}
          autoComplete="off"
          aria-description={blockAddReason}
          aria-autocomplete={blockAddReason ? undefined : "list"}
          aria-controls={composerAutocompleteOpen ? 'composer-options' : undefined}
          aria-activedescendant={composerAutocompleteOpen && composerSuggestions.length ? 'composer-option-' + composerSuggestionIndex : undefined}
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
                id="composer-options"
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
                {!composerSuggestions.length && <div className="composer-model-empty" role="status">
                  {t(lookup === 'file' && !projectFiles ? 'chat.projectFilesUnavailable'
                    : searching ? 'chat.searchingReferences' : lookup !== 'library' ? 'chat.noMentions'
                    : !libraryEnabled || libraryError ? 'chat.libraryUnavailable' : 'chat.libraryEmpty')}
                </div>}
                {composerSuggestions.map((suggestion, index) => (
                  <button
                    key={suggestion.id}
                    id={'composer-option-' + index}
                    data-kind={suggestion.kind}
                    tabIndex={-1}
                    title={suggestion.title + ' · ' + suggestion.subtitle}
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
                        suggestion.kind === 'chat' || suggestion.id === 'chat' ? 'message'
                          : suggestion.id === 'library' ? 'database'
                          : suggestion.kind === 'library' ? suggestion.item.kind === 'group' ? 'folder' : 'file'
                          : suggestion.id === 'file' ? 'file'
                          : suggestion.id === 'agent' ? 'branch'
                          : suggestion.kind === 'file'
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
        {(submitIssue || submitError || hint || switching || showHandoff || testState) && (
          <div className="composer-notices" role="status">
            {submitIssue && <span>{submitIssue}</span>}
            {hint && hint !== submitIssue && <span>{hint}</span>}
            {switching && <button data-mm-label={t('chat.cancelBackend')} type="button" disabled={pickerLocked} onClick={() => onBackendChange()}>{t('chat.cancelBackend')}</button>}
            {submitError && !submitIssue && <span>{submitError}</span>}
            {onReload && <button data-mm-label={t('chat.retryLoad')} type="button" onClick={onReload}>{t('chat.retryLoad')}</button>}
            {switchOptions.map(row => {
              const label = [unbound ? backendDisplayName(row.backendId) : t('chat.switchToTool', { tool: backendDisplayName(row.backendId) }),
                !isNativeRow(row) && row.metaLine, row.headline, permissionForRow(row)].filter(Boolean).join(' · ')
              return <button key={row.pickKey} type="button" className="composer-model-switch"
                data-testid={'switch-model-' + row.backendId} data-mm-label={label}
                disabled={pickerLocked || disabled || fixedBotModel} onClick={() => onPickChatMenuRow(row)}>{label}</button>
            })}
            {onManageBot && <button type="button" data-testid="composer-manage-bot" disabled={pickerLocked}
              data-mm-label={t('chat.manageBot')} onClick={onManageBot}>{t('chat.manageBot')}</button>}
            {showSettings && <button data-mm-label={setupLabel} data-testid="chat-connect"
              aria-expanded={chooseAccount ? showAccounts : undefined}
              data-mm-aliases={t('chat.configureBackend')} type="button" onClick={() => configure()}>
              {setupLabel}
            </button>}
            {testState && <span data-testid="chat-test-result">{t(`chat.test.${testState}`)}</span>}
            {testState === 'failed' && <button type="button" onClick={() => configure(backend)}
              data-mm-label={t('chat.configureBackend')}>{t('chat.configureBackend')}</button>}
            {showHandoff && <span>{t('chat.handoffNotice')}</span>}
          </div>
        )}
        {chooseAccount && showAccounts && (
          <div className="composer-accounts" data-testid="connection-choices"
            onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setShowAccounts(false); chatInputRef.current?.focus() } }}>
            <div className="composer-accounts-title">
              <span>{t('chat.chooseAccount')}</span>
              <button type="button" className="btn btn-ghost btn-compact" onClick={() => setShowAccounts(false)}
                data-mm-label={t('chat.closeChoices')} aria-label={t('chat.closeChoices')}><IconInline name="x" /></button>
            </div>
            <div className="composer-account-options">
              {[
                ['codex', 'ChatGPT', 'Codex'], ['claude-code', 'Claude', 'Claude Code'],
                ['antigravity', 'Google', 'Antigravity'], ['deepseek-harness', 'DeepSeek', 'DeepSeek Harness'],
                ['add', 'API Key', t('chat.addAccount')],
              ].map(([id, name, detail]) => (
                <button type="button" key={id} data-testid={'connect-' + id} data-mm-label={name + ' · ' + detail}
                  onClick={() => configure(id)}><strong>{name}</strong><span>{detail}</span></button>
              ))}
            </div>
            <small>{t('chat.accountHint')}</small>
          </div>
        )}
        {hasLibrary && <div className="composer-notices" role="status" data-testid="library-reference-notice">
          <span>{t('chat.libraryNotice')}</span>
        </div>}
        {draftNotice}
        <div className="composer-footer">
          <div className="composer-actions">
            {blockAddReason
              ? <button type="button" className="composer-icon-button composer-add" disabled
                  data-mm-label={t('chat.addContext')} title={blockAddReason} aria-label={blockAddReason}><IconInline name="plus" /></button>
              : <ComposerAddMenu projectFiles={projectFiles} onInvite={onInvite} onBranch={onBranch} libraryEnabled={libraryEnabled} disabled={isRunning || disabled || submitting}
                  images={activeModelSupportsImages} onAttach={onAddComposerAttachments} onLookup={startLookup} />}
            {botControls}
            <div className="composer-model-picker" ref={modelPickerRef}>
              <button
                ref={modelButtonRef}
                type="button"
                className={`composer-model-button${modelPickerOpen ? ' is-open' : ''}`}
                id="composer-model-trigger"
                data-backend={unbound ? undefined : backend}
                title={t('chat.modelPickerTitle') + ' · ' + modelLabel}
                aria-label={t('chat.modelPickerAria') + ' · ' + modelLabel}
                aria-expanded={chooseAccount ? showAccounts : modelPickerOpen}
                aria-haspopup={chooseAccount ? undefined : 'menu'}
                disabled={pickerLocked || disabled || fixedBotModel}
                onClick={() => {
                  if (pickerLocked) return
                  if (chooseAccount) { configure(); return }
                  if (modelPickerOpen && switching) { onBackendChange(); return }
                  setModelPickerOpen((open) => !open)
                }}
              >
                {toolLabel && <span className="composer-tool-label">{toolLabel}</span>}
                <span id="composer-model">{displayModelName}</span>
                <IconInline name="chevron" />
              </button>
              {modelPickerOpen && modelPopoverBox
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
                      <div className="composer-model-controls">
                        <label className="composer-model-button composer-backend">
                          <span>{backendDisplayName(backend)}</span>
                          <IconInline name="chevron" />
                          <select data-mm-label={t('chat.backendPicker')} aria-label={t('chat.backendPicker')} value={backend} disabled={pickerLocked || disabled}
                            onChange={(event) => onBackendChange(event.currentTarget.value)}
            >
                            {backendOptions.map((id) => (
                              <option key={id} value={id}>{backendOptionLabel(id)}</option>
                            ))}
                          </select>
                        </label>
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
                      </div>
                      {!modelMenuRows.length && <div className="composer-model-empty">{t(noTools ? 'chat.noBackendModels' : 'chat.modelUnavailable')}</div>}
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
                                  <span className="composer-model-option__meta">
                                    {[permissionForRow(row), row.metaLine].filter(Boolean).join(' · ')}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        )
                      })}
                      <div className="composer-model-links">
                        {testPick && <button type="button" className="btn btn-ghost btn-compact" role="menuitem"
                          data-testid="chat-test-connection" data-mm-label={t('chat.test.action')} disabled={testState === 'testing'}
                          onClick={() => void testConnection()}>{t('chat.test.action')}</button>}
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
            <div className="composer-mode-picker" ref={permissionModePickerRef}>
              <button
                ref={permissionModeButtonRef}
                type="button"
                data-permission={permissionMode}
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
                      {(['auto', 'default', 'plan', 'acceptEdits', 'bypassPermissions'] as const).map(mode => {
                        const row = permissionModeRows.find(item => item.mode === mode)
                        if (!row || (!advanced && (mode === 'acceptEdits' || mode === 'bypassPermissions'))) return null
                        const checked = row.mode === permissionMode
                        return (
                          <button data-mm-label={row.label} data-mm-aliases={row.description}
                            key={row.mode}
                            type="button"
                            role="menuitemradio"
                            data-mode={row.mode}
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
                      <button type="button" className="composer-advanced"
                        data-mm-label={t(advanced ? 'chat.lessPermissions' : 'chat.morePermissions')} role="menuitem" aria-expanded={advanced}
                        onClick={() => setAdvanced(value => !value)}>
                        {t(advanced ? 'chat.lessPermissions' : 'chat.morePermissions')}
                        <IconInline name="chevron" />
                      </button>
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
              disabled={disabled || (!isRunning && (submitting || lookupPending || Boolean(submitIssue) || (!hasSendText && !hasComposerAttachments) || hasUnsupportedImageAttachment))}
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
              <span className="composer-send-label" aria-hidden="true">{t(isRunning ? 'chat.stop' : 'chat.send')}</span>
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
  removingDisabled,
  onPreview,
  onRemove,
}: {
  attachment: ClaudeChatAttachment
  removingDisabled: boolean
  onPreview: () => void
  onRemove: () => void
}) {
  const { t } = useI18n()
  const chat = attachment.id.startsWith('chat-ref-')
  const file = attachment.id.startsWith('file-ref-')
  const library = draftReference(attachment).kind === 'library'
  const label = chat || file || library ? '' : attachment.kind === 'image' ? t('chat.attachmentImage') : t('chat.attachmentText')
  const name = chat ? attachment.name.replace(/\.txt$/, '') : file ? attachment.preview?.split('/').pop() : attachment.name
  const copy = <>
    <span>{name}</span>
    <span>{[label, attachment.preview || formatBytes(attachment.size)].filter(Boolean).join(' · ')}</span>
  </>

  return (
    <div className={`composer-attachment composer-attachment--${attachment.kind}`} data-testid={library ? 'library-reference' : undefined}>
      {chat || library ? <span className="attachment-thumb"><IconInline name={library ? 'database' : 'message'} /></span> : <AttachmentThumb attachment={attachment} />}
      {attachment.kind === 'text' && attachment.text ?
        <button type="button" className="composer-attachment__copy" data-mm-label={t('chat.referencePreview')} onClick={onPreview}
          title={t('chat.referencePreview') + ' · ' + name}>{copy}</button> :
        <span className="composer-attachment__copy" title={library ? name : undefined}>{copy}</span>}
      <button
        type="button"
        className="composer-attachment__remove"
        disabled={removingDisabled}
        title={t('chat.removeAttachment')}
        aria-label={library ? t('chat.removeLibraryReference', { name: attachment.name }) : t('chat.removeAttachment')}
        data-mm-label={t('chat.removeAttachment')}
        data-mm-aliases={attachment.name}
        onClick={onRemove}
      >
        <IconInline name="x" />
      </button>
    </div>
  )
}
function ComposerAddMenu({ projectFiles, disabled, images, onAttach, onLookup,onInvite,onBranch,libraryEnabled }: {
  projectFiles: boolean
  libraryEnabled?: boolean
  onInvite?:()=>void
  onBranch?:()=>void
  disabled: boolean
  images: boolean
  onAttach: () => void
  onLookup: (prefix: string) => void
}) {
  const { t } = useI18n()
  const labels=useLabels()
  const menuId = useId()
  const menu = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const label = t(images ? 'chat.addAttachmentAria' : 'chat.addTextAttachmentAria')
  const positionMenu = () => {
    if (!menu.current || !button.current) return
    const box = button.current.getBoundingClientRect()
    menu.current.style.left = Math.max(8, Math.min(box.left, window.innerWidth - 260)) + 'px'
    menu.current.style.bottom = window.innerHeight - box.top + 6 + 'px'
    menu.current.style.maxHeight = Math.max(80, box.top - 16) + 'px'
  }
  useEffect(() => {
    const close = () => menu.current?.hidePopover()
    if (disabled) close()
    window.addEventListener('resize', close)
    return () => window.removeEventListener('resize', close)
  }, [disabled])
  const choose = (action: () => void) => {
    menu.current?.hidePopover()
    button.current?.focus()
    action()
  }
  return <>
    <button type="button" className="composer-icon-button composer-add" ref={button}
      aria-expanded={open} aria-haspopup="menu" disabled={disabled} popoverTarget={menuId} onClick={positionMenu}
      data-mm-label={t('chat.addContext')} aria-label={t('chat.addContext')} title={t('chat.addContext')}>
      <IconInline name="plus" />
    </button>
    <div ref={menu} id={menuId} className="composer-add-menu" data-mm-label={t('chat.addContext')} popover="auto" role="menu" aria-label={t('chat.addContext')}
      onToggle={event => {
        const shown = event.currentTarget.matches(':popover-open')
        setOpen(shown)
        if (shown) event.currentTarget.querySelector('button')?.focus()
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') { choose(() => {}); return }
        if (event.key === 'Tab') { menu.current?.hidePopover(); return }
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const items = Array.from(event.currentTarget.querySelectorAll('button'))
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1)
        items[(next + items.length) % items.length]?.focus()
      }}>
      <SemanticButton type="button" className="composer-attach" role="menuitem" disabled={disabled}
        semantic={{
          id: 'agentos.control.composer.addAttachment', role: 'button', label, actions: ['press'],
          state: { enabled: !disabled, supportsImages: images }, hint: { aliases: semanticAliases(t, 'omni.aliases.addAttachment') },
        }}
        onClick={() => choose(onAttach)}>
        <IconInline name="paperclip" />{label}
      </SemanticButton>
      {onInvite&&<button type="button" role="menuitem" data-mm-label={labels('groupChat')} data-testid="invite-models" onClick={()=>choose(onInvite)}>
        <IconInline name="agent"/>{labels('groupChat')}</button>}
      {onBranch&&<button type="button" role="menuitem" data-mm-label={labels('branch')} data-testid="branch-thread" onClick={()=>choose(onBranch)}>
        <IconInline name="fork"/>{labels('branch')}</button>}
      {([['file', '@file:', 'mention_file'], ['database', '@library:', 'mention_library'], ['message', '@chat:', 'mention_chat'], ['chip', '/', 'browseCommands']] as const)
        .filter(([,prefix]) => prefix !== '@file:' || projectFiles)
        .filter(([,prefix]) => prefix !== '@library:' || libraryEnabled)
        .map(([icon, prefix, key]) => <button type="button" role="menuitem" key={prefix}
          data-prefix={prefix} data-mm-label={t(`chat.${key}`)} onClick={() => choose(() => onLookup(prefix))}>
          <IconInline name={icon} />{t(`chat.${key}`)}<span>{prefix}</span>
        </button>)}
    </div>
  </>
}
