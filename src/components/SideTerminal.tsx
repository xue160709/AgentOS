import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { useI18n } from '../i18n/i18n'

export default function SideTerminal({ project, visible }: { project: string; visible: boolean }) {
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
    void bridge.send({ kind: 'start', id, project, cols: term.cols, rows: term.rows }).catch(failed)
    term.onData((data) => {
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
  }, [project, attempt])
  useEffect(() => {
    if (visible) instance.current?.focus()
  }, [visible, attempt])
  return (
    <div className="side-terminal" onKeyDown={(event) => event.stopPropagation()}>
      <div ref={host} />
      {exit && (
        <p role="status">
          {exit === '!'
            ? locale === 'zh'
              ? '终端不可用，请检查项目目录'
              : 'Terminal unavailable. Check the project folder.'
            : (locale === 'zh' ? '终端已退出 ' : 'Exited ') + exit}
          <button
            onClick={() => {
              setExit(undefined)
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
