import { useI18n } from '../i18n/i18n'
import type { WorkbenchNotices } from './runtime-event-state'

export function WorkbenchNotice({ notice }: { notice?: WorkbenchNotices[string] }) {
  const { t } = useI18n()
  if (!notice) return null
  const label = t(`runtime.notice.${notice}`)
  return <span role="status" className={`workbench-notice is-${notice}`} title={label} data-testid="workbench-notice">{label}</span>
}
