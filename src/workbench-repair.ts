import type { RuntimeSnapshot } from './components/types'

export type RepairKind = 'open' | 'update' | 'preview'
export type RepairBrief = {
  id: string
  kind: RepairKind
  problem: 'dependency' | 'network' | 'permission' | 'port' | 'timeout' | 'noPage' | 'code' | 'unknown'
  attempt: 'build' | 'prepare' | 'start' | 'preview' | 'inspect'
  restarted: boolean
}

/** 项目产生的任意文本均不可信。仅识别已知信号，绝不转发日志、路径、URL 或环境变量。 */
export function repairBrief(kind: RepairKind, state: RuntimeSnapshot | null, id: string): RepairBrief {
  const text = [state?.errorCode, state?.detail, ...(state?.logs?.slice(-40) ?? [])]
    .map(line => line?.slice(0, 500) ?? '').join('\n')
  const problem = /EADDRINUSE|address already in use|端口.*占用/i.test(text) ? 'port'
    : /EACCES|EPERM|permission denied/i.test(text) ? 'permission'
    : /ENOTFOUND|EAI_AGAIN|ECONNRESET|ERR_INTERNET_DISCONNECTED|network error/i.test(text) ? 'network'
    : /cannot find (?:package|module)|module not found|ERR_MODULE_NOT_FOUND|ERESOLVE|missing dependency/i.test(text) ? 'dependency'
    : /timeout|timed out|超时/i.test(text) ? 'timeout'
    : /build-produces-no-artifact|static-output-invalid|no-viewable-page/.test(text) ? 'noPage'
    : /SyntaxError|TypeError|type error|TS\d{4}|failed to compile|ReferenceError/i.test(text) ? 'code'
    : 'unknown'
  const attempt = kind === 'preview' ? 'preview' : state?.phase === 'prepare' ? 'prepare'
    : state?.buildStatus === 'build_failed' || state?.phase === 'build' ? 'build'
    : state?.phase === 'inspect' ? 'inspect' : 'start'
  return { id, kind, problem, attempt, restarted: (state?.restartAttempt ?? 0) > 0 }
}

export function repairPrompt(brief: RepairBrief, t: (path: string) => string): string {
  return [
    t(`runtime.repairIssue.${brief.kind}`),
    t(`runtime.repairAttempt.${brief.attempt}`),
    brief.restarted && t('runtime.repairRestarted'),
    t(`runtime.repairHint.${brief.problem}`),
    t('runtime.repairInstruction'),
  ].filter(Boolean).join('\n')
}
