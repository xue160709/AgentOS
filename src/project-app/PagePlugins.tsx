import { one, sameName, useVoiceState, useWorkspaceVoice, voiceEdit } from '../multimodal/workspace-voice'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { FileText, Layers, MoreHorizontal } from 'lucide-react'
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
  page, open, active, title, en, onMenu, ownerName, onDetails,
}: {
  page: ProjectPage
  open: (t: PageTarget) => void
  active?: PageTarget
  ownerName?: string
  onDetails?: () => void
  title: string
  en: boolean
  onMenu: (event: MouseEvent<HTMLButtonElement>, actions: {
    rename: () => void
    reset?: () => void
  }) => void
}) {
  const [expanded, toggle] = useState(false)
  const storageKey = 'agentos.sidebar.pageName.' + page.key
  const [alias, setAlias] = useState(() => {
    try { return localStorage.getItem(storageKey) } catch { return null }
  })
  const [editing, edit] = useState(false)
  const [failed, fail] = useState(false)
  const skipBlur = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const name = alias || page.name
  const selected = active?.page.key === page.key
  const children = page.navigation?.length
  const controlId = 'agentos.pagePlugin.' + page.key
  const more = name + (en ? ' · Page options' : ' · 页面选项')
  const finish = () => {
    edit(false)
    fail(false)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  const save = (value: string) => {
    const next = value.trim()
    if (!next) return finish()
    try {
      if (next === page.name) localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey, next)
      setAlias(next === page.name ? null : next)
      finish()
    } catch {
      skipBlur.current = false
      fail(true)
    }
  }
  const menu = (event: MouseEvent<HTMLButtonElement>) => onMenu(event, {
    rename: () => { skipBlur.current = false; edit(true) },
    reset: alias ? () => save(page.name) : undefined,
  })
  const state = useVoiceState({ name, active, expanded })
  const matches = (label: string) => sameName(name, label) || sameName(page.name, label)
  useWorkspaceVoice(!editing && !page.disabled && [page.key, page.version, name, ownerName, expanded, selected, page.navigation], {
    openPage: ([label]) => !children && matches(label) && voiceEdit(page.key, () => open({ page }),
      () => state.current.active?.page.key === page.key),
    expandPage: ([label]) => !!children && matches(label) && voiceEdit(page.key, () => toggle(true), () => state.current.expanded),
    pageSection: ([label, section]) => {
      if (!matches(label)) return
      const item = one(page.navigation ?? [], entry => sameName(entry.label, section))
      if (!item) return
      return voiceEdit([page.key, item.id], () => { toggle(true); open({ page, item: item.id }) }, () => {
        const current = state.current
        return current.expanded && current.active?.page.key === page.key && current.active.item === item.id
      })
    },
    renamePage: ([owner, old, next]) => sameName(owner, ownerName) && matches(old) && next.length <= 80 &&
      !/[，,。！？\n]/.test(next) && voiceEdit([page.key, name, next], () => save(next),
        () => state.current.name === next && (localStorage.getItem(storageKey) || page.name) === next, ownerName + ' · ' + name + ' → ' + next),
    pageDetails: ([label, unlink]) => matches(label) && (!unlink || page.external) && onDetails &&
      voiceEdit(page.key, onDetails, () => {
        const record = Array.from(document.querySelectorAll('.project-settings-dialog[open] .project-pages-settings p'))
          .find(node => node.textContent === page.root && node.parentElement?.querySelector('strong')?.textContent?.includes(page.version))
        if (!record) return false
        record.scrollIntoView({ block: 'nearest' })
        return true
      }),
  }, trigger)
  const Glyph = children ? Layers : FileText
  return (
    <div className="sidebar-page">
      <div className="sidebar-page-row" data-active={selected && (!children || !expanded || !active?.item)}>
        {editing ? (
          <input
            className="sidebar-page-name" data-mm-sensitive="true" data-mm-ignore="true" autoFocus maxLength={80} defaultValue={name}
            aria-label={en ? 'Sidebar name' : '侧栏显示名'}
            onFocus={event => event.currentTarget.select()}
            onBlur={event => { if (!skipBlur.current) save(event.currentTarget.value) }}
            onKeyDown={event => {
              event.stopPropagation()
              if (event.nativeEvent.isComposing) return
              if (event.key !== 'Escape' && event.key !== 'Enter') return
              event.preventDefault()
              skipBlur.current = true
              if (event.key === 'Escape') finish()
              else save(event.currentTarget.value)
            }}
          />
        ) : <>
          <button
            ref={trigger}
            type="button"
            className="sidebar-collection-toggle"
            data-testid={'page-plugin-' + page.id}
            data-mm-dom-id={controlId}
            data-mm-label={name}
            disabled={page.disabled}
            title={name + ' · ' + title}
            aria-expanded={children ? expanded : undefined}
            aria-current={!children && selected ? 'page' : undefined}
            onContextMenu={menu}
            onClick={() => (children ? toggle(!expanded) : open({ page }))}
          >
            <Glyph size={16} strokeWidth={1.7} aria-hidden="true" />
            <span className="app-project-name">{name}</span>
            {!!children && <small>{children}</small>}
            {!!children && <IconInline name="chevron" />}
          </button>
          <button type="button" className="app-project-toggle sidebar-page-more"
            aria-label={more} title={more} aria-haspopup="menu" disabled={page.disabled}
            data-mm-dom-id={controlId + '.options'} data-mm-label={more}
            onContextMenu={menu} onClick={menu}>
            <MoreHorizontal size={16} aria-hidden="true" />
          </button>
        </>}
      </div>
      {failed && <div role="alert">{en ? 'Could not save sidebar name' : '无法保存侧栏显示名'}</div>}
      {!!children && expanded && (
        <div className="project-submenu" role="group" aria-label={name}>
          {page.navigation?.map((item) => (
            <button
              type="button"
              key={item.id}
              className="app-project-select"
              aria-current={selected && active?.item === item.id ? 'page' : undefined}
              data-testid={'page-item-' + item.id}
              data-mm-dom-id={controlId + '.item.' + item.id}
              data-mm-label={name + ' · ' + item.label}
              disabled={page.disabled}
              onClick={() => open({ page, item: item.id })}
            >
              <span className="app-project-copy"><span className="app-project-name">{item.label}</span></span>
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
  const labels = en
    ? { add: 'Add existing page', enable: 'Enable', disable: 'Disable', update: 'Update', rollback: 'Roll back', revoke: 'Revoke access', unlink: 'Unlink' }
    : { add: '添加已有页面', enable: '启用', disable: '停用', update: '从源码更新', rollback: '恢复上一版', revoke: '撤销授权', unlink: '解除绑定' }
  // Sensitive alone still permits a primitive DOM press. These writes are click-only.
  return (
    <div className="project-pages-settings" data-mm-ignore="true" data-mm-sensitive="true">
      <div className="project-options-heading">
        <strong>{en ? 'Project pages' : '项目页面'}</strong>
        <button
          type="button"
          className="btn btn-ghost btn-compact"
          disabled={busy}
          data-mm-dom-id="agentos.pageManager.add"
          data-mm-label={labels.add}
          data-mm-sensitive="true"
          onClick={() => void run({ op: 'pages.add', owner })}
        >
          {labels.add}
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
              data-mm-dom-id={'agentos.pageManager.' + p.key + '.toggle'}
              data-mm-label={p.disabled ? labels.enable : labels.disable}
              data-mm-sensitive="true"
              onClick={() => void run({ op: p.disabled ? 'pages.enable' : 'pages.disable', key: p.key })}
            >
              {p.disabled ? labels.enable : labels.disable}
            </button>
            {!p.disabled &&
              (['update', 'rollback', 'revoke'] as const).map((op) => (
                <button
                  type="button"
                  key={op}
                  className="btn btn-ghost btn-compact"
                  disabled={busy}
                  data-mm-dom-id={'agentos.pageManager.' + p.key + '.' + op}
                  data-mm-label={labels[op]}
                  data-mm-sensitive="true"
                  onClick={() => void run({ op, projectId: p.key })}
                >
                  {labels[op]}
                </button>
              ))}
            {p.external && (
              <button
                type="button"
                className="btn btn-ghost btn-compact"
                disabled={busy}
                data-mm-dom-id={'agentos.pageManager.' + p.key + '.unlink'}
                data-mm-label={labels.unlink}
                data-mm-sensitive="true"
                onClick={() => void run({ op: 'pages.remove', key: p.key })}
              >
                {labels.unlink}
              </button>
            )}
          </div>
        ))}
      {message && <p role="status">{message}</p>}
    </div>
  )
}
