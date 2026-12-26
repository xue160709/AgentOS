import type {
  SpeechRecognitionEvent,
  SpeechRecognitionStatus,
  VoiceCommandExecutionResult,
} from './desktop-types'

export type VoiceUiState = {
  status: SpeechRecognitionStatus
  partialText: string
  finalText: string
  result: VoiceCommandExecutionResult | null
  error: string
  permissionHint: string
  submittingId: string | null
  generation?: number
  captureId?: string
  transcriptSubmitted?: boolean
}

export const ACTIVE_SPEECH_STATUSES = new Set<SpeechRecognitionStatus>([
  'starting',
  'requesting_permission',
  'listening',
  'transcribing',
])

export function createInitialVoiceUiState(): VoiceUiState {
  return {
    status: 'idle',
    partialText: '',
    finalText: '',
    result: null,
    error: '',
    permissionHint: '',
    submittingId: null,
  }
}

export function isSpeechRecordingStatus(status: SpeechRecognitionStatus): boolean {
  return ACTIVE_SPEECH_STATUSES.has(status)
}

export function selectVoiceCommandText(state: Pick<VoiceUiState, 'finalText' | 'status' | 'transcriptSubmitted'>): string {
  return isSpeechRecordingStatus(state.status) || state.transcriptSubmitted ? '' : state.finalText.trim()
}

export function reduceSpeechEvent(state: VoiceUiState, event: SpeechRecognitionEvent): VoiceUiState {
  if (event.type === 'status' && event.status === 'starting') {
    if (event.generation !== undefined && state.generation !== undefined && event.generation <= state.generation) return state
    return { ...state, status: 'starting', generation: event.generation, captureId: undefined, transcriptSubmitted: false,
      finalText: '', partialText: '', error: '', permissionHint: '', result: null }
  }
  // 取消会推进原生代次并送来新的 idle，除此之外只接收本次尚未结束的录音。
  if (event.generation !== state.generation) {
    if (event.type !== 'status' || event.status !== 'idle' || event.generation === undefined ||
        state.generation === undefined || event.generation <= state.generation) return state
    return { ...state, generation: event.generation, status: 'idle', partialText: '', finalText: '', captureId: undefined }
  }
  if (event.type === 'status') {
    if (state.captureId && event.status !== 'idle') return state
    // 原生拒绝和助手退出后可能紧跟 idle，保留恢复指引直到重试。
    if (event.status === 'idle' && state.status === 'error') return state
    return { ...state, status: event.status, partialText: event.status === 'idle' ? '' : state.partialText }
  }
  if (event.type === 'partial' || event.type === 'final') {
    if (!isSpeechRecordingStatus(state.status) || state.captureId) return state
  }
  if (event.type === 'partial') {
    return { ...state, partialText: event.text, error: '' }
  }
  if (event.type === 'final') {
    if (!event.captureId) return { ...state, status: 'error', partialText: '', error: '无法核对录音来源，请重新录音。' }
    return { ...state, captureId: event.captureId, finalText: event.text, partialText: '', status: 'idle', error: '' }
  }
  const microphone = event.code === 'microphone_denied'
  const denied = event.code === 'speech_denied' || event.message.includes('语音识别权限')
  const helperExited = event.code === 'helper_exited'
  return {
    ...state,
    status: 'error',
    error: event.message,
    partialText: '',
    permissionHint: microphone ? '请在系统设置的「隐私与安全性 → 麦克风」中允许 AgentOS 使用麦克风。' : denied
      ? '请在系统设置中允许 AgentOS 使用语音识别，然后重新开始。'
      : helperExited ? '' : state.permissionHint,
  }
}

export function reduceVoiceCommandResult(
  state: VoiceUiState,
  result: VoiceCommandExecutionResult,
): VoiceUiState {
  if (result.id === 'voice-window-meta') {
    // A shortcut warning can be displayed during submission, but it cannot
    // complete that request or replace a decision, receipt or speech error.
    if ((state.result && state.result.id !== result.id) || (state.error && !state.result)) return state
    if (state.submittingId) return result.status === 'failed' ? { ...state, error: result.message } : state
    return { ...state, result, error: result.status === 'failed' ? result.message : '' }
  }
  const pending = state.result?.status === 'needs_confirmation' || state.result?.status === 'needs_clarification'
  if (result.id !== state.submittingId && !(pending && state.result?.id === result.id && result.status === 'failed' && result.step === undefined)) return state
  if (result.status === 'success') {
    return { ...state, result, submittingId: null, error: '', finalText: '', captureId: undefined, transcriptSubmitted: false }
  }
  return { ...state, result, submittingId: null, error: result.status === 'failed' ? result.message : '' }
}

export function statusLabel(status: SpeechRecognitionStatus, submittingId: string | null): string {
  if (submittingId) return '正在交给主窗口执行'
  switch (status) {
    case 'starting':
      return '正在启动语音识别'
    case 'requesting_permission':
      return '正在请求语音权限'
    case 'listening':
      return '正在聆听'
    case 'transcribing':
      return '正在转写'
    case 'unsupported':
      return '当前环境不支持 Apple Speech'
    case 'error':
      return '语音识别遇到问题'
    case 'idle':
    default:
      return '准备接收语音命令'
  }
}

export function composerStatusLabel(status: SpeechRecognitionStatus, submittingId: string | null): string {
  if (submittingId) return '执行中'
  if (status === 'listening') return '正在听'
  if (status === 'transcribing') return '转写中'
  if (status === 'error') return '需处理'
  if (status === 'unsupported') return '不可用'
  return '就绪'
}

export function voiceButtonClassName(status: SpeechRecognitionStatus): string {
  const active = isSpeechRecordingStatus(status)
  return [
    'composer-icon-button',
    'composer-voice-button',
    status === 'listening' ? 'composer-voice-button--listening' : '',
    active ? 'is-active' : '',
  ]
    .filter(Boolean)
    .join(' ')
}
