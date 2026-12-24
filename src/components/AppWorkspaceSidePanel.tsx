/**
 * 右侧抽屉，容纳文件、旁聊和线程协作。
 * Workspace drawer for files, side chat and collaboration.
 */

import { useEffect, type ReactNode, type RefObject } from 'react'
import { useLabels } from './collaboration/labels'
import { IconInline } from '../icon-inline'
import { useI18n } from '../i18n/i18n'
import type { AppFileTreePaneHandle } from './AppFileTreePane'

/** 侧栏 Tab / Drawer tab identifiers */
export type WorkspaceSidePanelTab = 'files' | 'btw' | 'team'

type AppWorkspaceSidePanelProps = {
  open: boolean
  activeTab: WorkspaceSidePanelTab
  onActiveTabChange: (tab: WorkspaceSidePanelTab) => void
  onClose: () => void
  filePaneRef: RefObject<AppFileTreePaneHandle | null>
  filesPane: ReactNode
  discussion?: ReactNode
}

/** 右侧抽屉布局与 Tab 头 / Drawer chrome + segmented tabs */
export function AppWorkspaceSidePanel({
  open,
  activeTab,
  onActiveTabChange,
  discussion,
  onClose,
  filePaneRef,
  filesPane,
}: AppWorkspaceSidePanelProps) {
  const { t } = useI18n()
  const label = useLabels()

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, open])

  return (
    <aside
      className={`app-file-panel app-workspace-side-panel${open ? ' is-open' : ''}`}
      id="app-file-panel"
      data-discussion={activeTab!=='files'}
      aria-label={t('workspace.sidePanelAria')}
      aria-hidden={!open}
      inert={open ? undefined : true}
    >
      <div className="app-file-panel-header">
        {discussion ? <div className="app-workspace-side-panel-tabs">
          {(['files','btw','team'] as const).map(tab=><button data-mm-label={tab==='btw'?'BTW':label(tab==='team'?'teamTab':'files')} type="button" key={tab}
            data-testid={'drawer-'+tab} aria-pressed={tab===activeTab}
            className={'app-workspace-side-panel-tab'+(tab===activeTab?' is-selected':'')}
            onClick={()=>onActiveTabChange(tab)}>{tab==='btw'?'BTW':label(tab==='team'?'teamTab':'files')}</button>)}
        </div> : <div className="app-file-panel-heading">
          <IconInline name="files" />
          <span>{t('filePanel.heading')}</span>
        </div>}
        <div className="app-file-panel-actions">
          {activeTab==='files' && <button
            type="button"
            className="btn btn-toolbar"
            title={t('filePanel.refreshTitle')}
            aria-label={t('filePanel.refreshAria')}
            disabled={!open}
            data-mm-label={t('filePanel.refreshAria')}
            onClick={() => filePaneRef.current?.refresh()}
          >
            <IconInline name="refresh" />
          </button>}
          <button type="button" className="btn btn-toolbar" title={t('filePanel.closeTitle')} aria-label={t('filePanel.closeAria')} data-mm-label={t('filePanel.closeAria')} onClick={onClose}>
            <IconInline name="x" />
          </button>
        </div>
      </div>

      <div className="app-workspace-side-panel-panes">
        <div
          id="workspace-side-panel-files"
          role="tabpanel"
          className="app-workspace-side-panel-pane"
          hidden={activeTab !== 'files'}
        >
          {filesPane}
        </div>
        {discussion}
      </div>
    </aside>
  )
}
