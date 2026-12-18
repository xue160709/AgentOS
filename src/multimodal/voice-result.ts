import type { AiBridgeReceipt } from '@xue160709/omni-ui-react/ai-bridge'
import type {
  ActionExecutionResult,
  InteractionSnapshot,
  InteractionSubmitResult,
} from '@xue160709/omni-ui-react'

import type { VoiceCommandExecutionResult } from '../desktop-types'

export type TranslateFn = (path: string, vars?: Record<string, string | number>) => string

type Result = Omit<VoiceCommandExecutionResult, 'id'>
type Dispatch = NonNullable<InteractionSubmitResult['dispatch']>

function confirmed(status?: string) {
  return status === 'committed' || status === 'noop'
}

function uncertain(status?: string) {
  return status === 'pending' || status === 'unverified'
}

const expired = new Set(['context_changed', 'state_changed', 'focus_changed', 'target_missing', 'confirmation_expired',
  'turn_superseded', 'turn_inactive', 'turn_replayed', 'turn_cancelled', 'unexposed_action_or_target'])

export function mapBridgeReceipt(receipt: AiBridgeReceipt, t: TranslateFn): Result {
  if (receipt.ok && confirmed(receipt.status)) {
    return { status: 'success', message: receipt.message ?? t(receipt.status === 'noop' ? 'multimodal.noChange' : 'multimodal.executed') }
  }
  if (uncertain(receipt.status)) return { status: 'failed', message: t('multimodal.checkOutcome') }
  if (receipt.code && expired.has(receipt.code)) return { status: 'failed', message: t('multimodal.candidateExpired') }
  if (receipt.status === 'needs_clarification') return { status: 'unsupported', message: t('multimodal.ambiguousTarget') }
  if (receipt.status === 'rejected' && ['negative_or_question', 'invalid_proposal', 'invalid_params', 'policy_denied'].includes(receipt.code ?? '')) {
    return { status: 'unsupported', message: t('multimodal.unrecognized') }
  }
  return { status: 'failed', message: t('multimodal.executionFailed') }
}

export function mapConfirmation(result: Dispatch, t: TranslateFn): Result {
  const code = result.validation && !result.validation.ok ? result.validation.code : ''
  if (uncertain(result.status) || uncertain(result.execution?.status)) return { status: 'failed', message: t('multimodal.checkOutcome') }
  const ok = result.ok && confirmed(result.status)
  return {
    status: ok ? 'success' : 'failed',
    message: executionMessage(result.execution) ?? t(ok ? 'multimodal.executed' : expired.has(code ?? '') ? 'multimodal.candidateExpired' : 'multimodal.confirmationFailed'),
  }
}

export function mapSubmitResult(
  result: InteractionSubmitResult,
  snapshot: InteractionSnapshot,
  t: TranslateFn,
): Omit<VoiceCommandExecutionResult, 'id'> {
  if (result.pendingCommand) {
    return { status: 'needs_confirmation', message: t('multimodal.needsConfirmation') }
  }
  if (result.resolution.status === 'needs_clarification') {
    const candidates = (result.resolution.targetCandidates ?? []).map((candidate) => ({
      id: candidate.id,
      label: snapshot.visibleObjects.find((object) => object.id === candidate.id)?.label ?? candidate.id,
    }))
    return { status: 'needs_clarification', message: t('multimodal.needsClarification'), candidates }
  }
  if (uncertain(result.dispatch?.status) || uncertain(result.dispatch?.execution?.status)) {
    return { status: 'failed', message: t('multimodal.checkOutcome') }
  }
  if (result.ok && result.dispatch?.ok && confirmed(result.dispatch.status)) {
    return {
      status: 'success',
      message: executionMessage(result.dispatch?.execution) ?? t('multimodal.executed'),
    }
  }
  if (result.resolution.status === 'unsupported' || result.resolution.status === 'not_found') {
    return { status: 'unsupported', message: result.resolution.reason ?? t('multimodal.unrecognized') }
  }
  if (result.validation && !result.validation.ok && result.validation.code === 'invalid_params') {
    return { status: 'failed', message: t('multimodal.invalidParams') }
  }
  return { status: 'failed', message: executionMessage(result.dispatch?.execution) ?? friendlySubmitError(result.error, validationMessage(result.validation), t) }
}

export function executionMessage(execution: ActionExecutionResult | undefined): string | undefined {
  if (!execution) return undefined
  if (execution.status === 'changed') return execution.message
  if ('reason' in execution) return execution.reason
  return undefined
}

function validationMessage(validation: InteractionSubmitResult['validation']): string | undefined {
  return validation && !validation.ok ? validation.reason : undefined
}

function friendlySubmitError(error: string | undefined, validation: string | undefined, t: TranslateFn): string {
  const message = error ?? validation
  if (!message) return t('multimodal.executionFailed')
  if (message === 'Resolved interaction has no executable action.') {
    return t('multimodal.noExecutableAction')
  }
  return message
}
