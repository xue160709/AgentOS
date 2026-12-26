import { useEffect, useState } from 'react'
import { CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT } from '../../app-events'
import { useI18n } from '../../i18n/i18n'
import type { ChatModelPick, CliAgentBackendSettings } from '../../claude-chat-types'
import { availableEfforts, isEffort } from '../../reasoning-effort'
import {
  backendDisplayName,
  buildAllModelPickRows,
  modelPickFromRow,
  modelRowForPick,
  type ModelPickMenuRow,
} from '../../model-pick'
import { useLabels } from './labels'

export type Catalog = { rows: ModelPickMenuRow[]; settings?: CliAgentBackendSettings }
export function useCatalog(open: boolean) {
  const { t } = useI18n()
  const [catalog, set] = useState<Catalog>()
  useEffect(() => {
    if (!open) { set(undefined); return }
    let version = 0
    const load = async () => {
      const current = ++version
      const result = await window.projectChat?.getModelCatalog().catch(() => undefined)
      if (version !== current) return
      if (!result?.ok) return set({ rows: [] })
      const data = result.value
      const slots = {
        primary: t('chat.modelSlotPrimary'),
        haiku: t('chat.modelSlotHaiku'),
        sonnet: t('chat.modelSlotSonnet'),
        opus: t('chat.modelSlotOpus'),
      }
      const rows = buildAllModelPickRows(
        data.providers.map((p) => ({
          ...p,
          hasStoredCredential: true,
          apiKey: '',
          authToken: '',
          baseUrl: '',
          authMode: 'apiKey',
          presetId: '',
          apiKeyUrl: '',
        })),
        slots,
        t('chat.modelFallback'),
        data.cliBackends,
        data.backendCapabilities,
      )
      set({ rows, settings: data.cliBackends })
    }
    void load()
    window.addEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, load)
    return () => {
      version++
      window.removeEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, load)
    }
  }, [open, t])
  return catalog
}
export function ModelSelect({
  value,
  change,
  catalog,
  disabled,
}: {
  value?: ChatModelPick
  change: (p: ChatModelPick) => void
  catalog?: Catalog
  disabled?: boolean
}) {
  const label = useLabels()
  const efforts = availableEfforts(value, catalog?.settings)
  return (
    <div className="discussion-row">
      <select
        data-mm-label={label('model')}
        aria-label={label('model')}
        data-testid="side-model"
        disabled={disabled}
        value={modelRowForPick(catalog?.rows ?? [], value)?.pickKey ?? ''}
        onChange={(e) => {
          const row = catalog?.rows.find((r) => r.pickKey === e.target.value)
          if (row) change(modelPickFromRow(row))
        }}
      >
        <option value="" disabled>
          {label(!catalog ? 'loading' : catalog.rows.length ? 'select' : 'unavailable')}
        </option>
        {catalog?.rows.map((r) => (
          <option key={r.pickKey} value={r.pickKey}>
            {backendDisplayName(r.backendId)} · {r.headline}
            {r.metaLine && r.metaLine !== backendDisplayName(r.backendId) ? ' · ' + r.metaLine : ''}
          </option>
        ))}
      </select>
      {efforts.length > 0 && (
        <select
          data-mm-label={label('effort')}
          className="discussion-effort"
          aria-label={label('effort')}
          disabled={disabled}
          value={value?.reasoningEffort ?? ''}
          onChange={(e) =>
            value && change({ ...value, reasoningEffort: isEffort(e.target.value) ? e.target.value : undefined })
          }
        >
          <option value="">{label('auto')}</option>
          {efforts.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}
