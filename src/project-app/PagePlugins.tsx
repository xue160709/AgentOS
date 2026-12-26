import { useEffect, useState } from 'react'
import type { PageCommand, PageTarget, ProjectPage } from './pages'
import { IconInline } from '../icon-inline'
import type { WorkspaceProject } from '../components/types'

async function registry(command: PageCommand) {
  const result = await window.desktop?.projectApp?.(command)
  if (!result) return []
  if (!result.ok) throw Error(result.message)
  return (Array.isArray(result.value) ? result.value : []) as ProjectPage[]
}
export function usePages(projects?: readonly WorkspaceProject[]) {
  const [pages, set] = useState<ProjectPage[]>([])
  const identity = JSON.stringify(projects?.map((p) => [p.id, p.path, p.space?.home?.root]))
  useEffect(() => {
    if (!identity || !window.desktop?.projectApp) return
    let live = true,
      seq = 0
    function refresh() {
      const ticket = ++seq
      void registry({ op: 'pages.list' })
        .then((next) => {
          if (live && ticket === seq) set((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next))
        })
        .catch(() => {})
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('project-pages-changed', refresh)
    return () => {
      live = false
      window.removeEventListener('focus', refresh)
      window.removeEventListener('project-pages-changed', refresh)
    }
  }, [identity])
  return pages
}

export function PageRow({
  page,
  open,
  active,
  title,
}: {
  page: ProjectPage
  open: (t: PageTarget) => void
  active?: PageTarget
  title: string
}) {
  const [expanded, toggle] = useState(false)
  const selected = active?.page.key === page.key
  const children = page.navigation?.length
  return (
    <div>
      <button
        type="button"
        className="sidebar-collection-toggle"
        data-testid={'page-plugin-' + page.id}
        title={title}
        aria-expanded={children ? expanded : undefined}
        data-active={selected}
        onClick={() => (children ? toggle(!expanded) : open({ page }))}
      >
        <IconInline name="chevron" />
        <span>{page.name}</span>
        {!!children && <small>{children}</small>}
      </button>
      {expanded && (
        <div className="project-submenu" role="group" aria-label={page.name}>
          {page.navigation?.map((item) => (
            <button
              type="button"
              key={item.id}
              className="app-project-select"
              aria-current={selected && active?.item === item.id ? 'page' : undefined}
              data-testid={'page-item-' + item.id}
              onClick={() => open({ page, item: item.id })}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function PageManager({ owner, en, home }: { owner: string; en: boolean; home?: string }) {
  const [pages, set] = useState<ProjectPage[]>([])
  const [message, show] = useState('')
  const [busy, lock] = useState(false)
  useEffect(() => {
    void registry({ op: 'pages.list' })
      .then(set)
      .catch((e) => show(e.message))
  }, [owner])
  async function run(command: PageCommand | { op: 'update' | 'rollback' | 'revoke'; projectId: string }) {
    lock(true)
    show('')
    try {
      if ('projectId' in command) {
        const result = await window.desktop?.projectApp?.(command)
        if (!result?.ok) throw Error(result?.message)
        show(en ? 'Done' : '操作完成')
        set(await registry({ op: 'pages.list' }))
      } else set(await registry(command))
      window.dispatchEvent(new Event('project-pages-changed'))
    } catch (e) {
      show(e instanceof Error ? e.message : String(e))
    } finally {
      lock(false)
    }
  }
  return (
    <div className="project-pages-settings">
      <div className="project-options-heading">
        <strong>{en ? 'Project pages' : '项目页面'}</strong>
        <button
          type="button"
          className="btn btn-ghost btn-compact"
          disabled={busy}
          onClick={() => void run({ op: 'pages.add', owner })}
        >
          {en ? 'Add existing page' : '添加已有页面'}
        </button>
      </div>
      {pages
        .filter((p) => p.owner === owner && p.root !== home)
        .map((p) => (
          <div key={p.key}>
            <strong>
              {p.name} · {p.version}
            </strong>
            <p>{p.root}</p>
            <button
              type="button"
              className="btn btn-ghost btn-compact"
              disabled={busy}
              onClick={() => void run({ op: p.disabled ? 'pages.enable' : 'pages.disable', key: p.key })}
            >
              {p.disabled ? (en ? 'Enable' : '启用') : en ? 'Disable' : '停用'}
            </button>
            {!p.disabled &&
              (['update', 'rollback', 'revoke'] as const).map((op, i) => (
                <button
                  type="button"
                  key={op}
                  className="btn btn-ghost btn-compact"
                  disabled={busy}
                  onClick={() => void run({ op, projectId: p.key })}
                >
                  {(en ? ['Update', 'Roll back', 'Revoke access'] : ['从源码更新', '恢复上一版', '撤销授权'])[i]}
                </button>
              ))}
            {p.external && (
              <button
                type="button"
                className="btn btn-ghost btn-compact"
                disabled={busy}
                onClick={() => void run({ op: 'pages.remove', key: p.key })}
              >
                {en ? 'Unlink' : '解除绑定'}
              </button>
            )}
          </div>
        ))}
      {message && <p role="status">{message}</p>}
    </div>
  )
}
