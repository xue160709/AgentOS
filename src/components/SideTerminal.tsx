import { FileActions } from './WorkspaceFileActions'
import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { useI18n } from '../i18n/i18n'

import type { ProjectFolder } from '../project-app/contract'
import { folderLabel } from '../project-folder-files'

export default function SideTerminal({
  project,
  visible,
  folders = [],
}: {
  project: string
  visible: boolean
  folders?: ProjectFolder[]
}) {
  const [folder, choose] = useState(folders[0]?.id)
  const [used, setUsed] = useState(false)
  const { locale } = useI18n()
  const host = useRef<HTMLDivElement>(null)
  const instance = useRef<Terminal | null>(null)
  const [exit, setExit] = useState<string>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const el = host.current!
    const bridge = window.sideTerminal
    if (!bridge) {
      setExit('!')
      return
    }
    const id = crypto.randomUUID()
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: 'Menlo, Consolas, monospace',
      fontSize: 13,
      scrollback: 4000,
      theme: { background: '#171819', foreground: '#ebebed' },
    })
    instance.current = term
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el)
    let running = true
    const stop = (status: string) => {
      running = false
      term.options.disableStdin = true
      setExit(status)
    }
    const unsubscribe = bridge.listen((event) => {
      if (event.id !== id) return
      if (event.exited) stop(event.data)
      else term.write(event.data)
    })
    if (el.clientWidth) fit.fit()
    const failed = () => {
      if (running) stop('!')
    }
    void bridge.send({ kind: 'start', id, project, folder, cols: term.cols, rows: term.rows }).catch(failed)
    term.onData((data) => {
      if (running) setUsed(true)
      if (running) void bridge.send({ kind: 'input', id, data }).catch(failed)
    })
    term.onResize(({ cols, rows }) => {
      if (running) void bridge.send({ kind: 'resize', id, cols, rows }).catch(failed)
    })
    const observer = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) fit.fit()
    })
    observer.observe(el)
    return () => {
      running = false
      observer.disconnect()
      unsubscribe()
      term.dispose()
      void bridge.send({ kind: 'close', id }).catch(() => {})
    }
  }, [project, attempt, folder])
  useEffect(() => {
    if (visible) instance.current?.focus()
  }, [visible, attempt, folder])
  const directory = folders.find((f) => f.id === folder)?.path ?? folders[0]?.path
  return (
    <div className="side-terminal" onKeyDown={(event) => event.stopPropagation()}>
      <div className="terminal-host" ref={host} />
      {folders.length > 1 && (!used || exit) && (
        <div className="terminal-directory" data-workspace-path={directory} data-directory="true">
          {locale === 'zh' ? '启动目录' : 'Start in'}
          <select
            data-testid="terminal-folder"
            data-mm-label={locale === 'zh' ? '启动目录' : 'Start in'}
            value={folder ?? folders[0].id}
            aria-label={locale === 'zh' ? '启动目录' : 'Start in'}
            title={directory}
            onChange={(e) => {
              choose(e.target.value)
              setExit(undefined)
              setUsed(false)
            }}
          >
            {folders.map((f) => (
              <option key={f.id} value={f.id} title={f.path}>
                {folderLabel(f, folders)}
              </option>
            ))}
          </select>
          {directory && <FileActions target={{ source: directory, literal: true, directory: true }} />}
        </div>
      )}
      {exit && (
        <p role="status">
          {exit === '!'
            ? locale === 'zh'
              ? '终端不可用，请检查项目目录'
              : 'Terminal unavailable. Check the project folder.'
            : (locale === 'zh' ? '终端已退出 ' : 'Exited ') + exit}
          <button
            data-mm-label={locale === 'zh' ? '重新启动终端' : 'Restart terminal'}
            onClick={() => {
              setExit(undefined)
              setUsed(false)
              retry((n) => n + 1)
            }}
          >
            {locale === 'zh' ? '重新启动' : 'Restart'}
          </button>
        </p>
      )}
    </div>
  )
}
