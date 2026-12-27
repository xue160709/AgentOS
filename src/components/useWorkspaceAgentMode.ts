import { useEffect, useRef, useState } from 'react'
import { isInternalHome } from '../bot-profiles'
import { useI18n } from '../i18n/i18n'
import type { WorkspaceProject } from './types'

type ModeFlags = { enabled: boolean; todoEnabled: boolean }

export type WorkspaceAgentModeState = ModeFlags & {
  loading: boolean
  message: string
  project?: Pick<WorkspaceProject, 'id' | 'path' | 'name'>
  onApplied?: (flags: ModeFlags) => void
}

/** 只接受当前项目的状态，已确认的写入结果不能被较早的查询覆盖。 */
export function useWorkspaceAgentMode(project: WorkspaceProject): WorkspaceAgentModeState {
  const { t, locale } = useI18n()
  const key = JSON.stringify([project.id, project.path, locale])
  const [state, setState] = useState<(ModeFlags & { key: string; error?: string })>()
  const current = state?.key === key ? state : undefined
  const sequence = useRef(0)

  useEffect(() => {
    const request = ++sequence.current
    setState(undefined)
    const get = window.desktop?.getAgentModeStatus
    const failed = (message?: string) => {
      if (sequence.current === request) setState({ key, enabled: false, todoEnabled: false, error: message || t('workspace.agentModeUnavailable') })
    }
    if (isInternalHome(project.id) || !get) failed()
    else void get(project.id, locale).then(result => {
      if (!result.ok) return failed(result.message)
      if (sequence.current === request) setState({ key, enabled: result.enabled, todoEnabled: result.todoEnabled })
    }).catch(() => failed())
    return () => { sequence.current += 1 }
  }, [key, project.id, locale, t])

  return {
    enabled: current?.enabled ?? false,
    todoEnabled: current?.todoEnabled ?? false,
    loading: !current,
    message: current?.error ?? t(current?.enabled ? 'workspace.agentModeReady' : 'workspace.agentModeNeedsSetup'),
    project,
    onApplied: ({ enabled, todoEnabled }) => {
      sequence.current += 1
      setState({ key, enabled, todoEnabled })
    },
  }
}
