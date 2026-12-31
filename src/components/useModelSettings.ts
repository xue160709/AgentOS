import { useEffect, useState } from 'react'
import { CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, CLAUDE_AGENT_SETTINGS_CHANGED_EVENT } from '../app-events'
import type { ClaudeAgentSettingsSnapshot, CliAgentBackendSettings } from '../claude-chat-types'
import { useI18n } from '../i18n/i18n'
import { buildAllModelPickRows, type ModelPickMenuRow } from '../model-pick'

type ModelSettings = {
  snapshot: ClaudeAgentSettingsSnapshot
  cli: CliAgentBackendSettings
  rows: ModelPickMenuRow[]
  checking: boolean
}

/** 项目设置使用同一次刷新取得的配置与工具目录。 */
export function useModelSettings() {
  const { t } = useI18n()
  const [catalog, setCatalog] = useState<ModelSettings | null>()
  useEffect(() => {
    let generation = 0
    const load = async () => {
      const request = ++generation
      try {
        const [snapshot, cli] = await Promise.all([
          window.claudeChat?.getSettings(), window.claudeChat?.getBackendSettings?.(),
        ])
        if (request !== generation) return
        if (!snapshot || !cli) { setCatalog(null); return }
        const rows = buildAllModelPickRows(snapshot.settings.providers, {
          primary: t('chat.modelSlotPrimary'), haiku: t('chat.modelSlotHaiku'),
          sonnet: t('chat.modelSlotSonnet'), opus: t('chat.modelSlotOpus'),
        }, t('chat.modelFallback'), cli)
        setCatalog({ snapshot, cli, rows, checking: Object.values(cli.backends).some(item => item.nativeIssue === 'checking') })
      } catch {
        if (generation === request) setCatalog(null)
      }
    }
    void load()
    window.addEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, load)
    window.addEventListener(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, load)
    return () => {
      generation++
      window.removeEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, load)
      window.removeEventListener(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, load)
    }
  }, [t])
  return catalog
}
