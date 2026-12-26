import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { agent, project, server, storage } from '@agentos/sdk'
import type { AppRun, AppRunInput, AppTarget, AppWidgetProps } from '@agentos/sdk'

type Mode = AppWidgetProps['mode'] | 'headless'
type Kind = 'bot' | 'group' | 'model'
type Metric = { id: string; version: string; label: string; quote: string; before: number; after: number; reduction: number }
type Note = { subject: Metric; text: string; previous: string }

export const modes: { value: Mode; label: string }[] = [
  { value: 'direct', label: '直接执行' }, { value: 'window', label: '独立窗口' },
  { value: 'inline', label: '行内批注' }, { value: 'sidebar', label: '侧栏对话' },
  { value: 'floating', label: '悬浮助手' }, { value: 'headless', label: '只取结果' },
]
export const kinds: { value: Kind; label: string }[] = [
  { value: 'bot', label: '指定 Bot' }, { value: 'group', label: '组织讨论' }, { value: 'model', label: '直接问模型' },
]

const noteKey = (row: Metric) => 'note.' + row.id + '.' + row.version
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

// 仅用于缩短业务请求键。权限、归属与重复提交仍由宿主核对。
function shortId(value: string) {
  let id = 2166136261
  for (let n = 0; n < value.length; n++) id = Math.imul(id ^ value.charCodeAt(n), 16777619)
  return (id >>> 0).toString(36)
}

export function requestFor(row: Metric, kind: Kind, botId: string, pool: string[]): AppRunInput | undefined {
  const candidates = [...new Set(pool)].sort()
  if (kind === 'bot' && !botId || kind === 'group' && (candidates.length < 2 || candidates.length > 12)) return
  const recipient = kind === 'group' ? candidates : kind === 'bot' ? [botId] : []
  const text = [
    '下面是一段合成论文资料。' + row.quote,
    '本地计算显示降幅为 ' + row.reduction + '%。请复核算法，区分耗时和准确率，给出两句可写进批注的结论。不要补充未提供的数据。',
  ].join('\n')
  return {
    kind, text, key: ['review', row.id, row.version, kind, shortId(JSON.stringify(recipient))].join('-'),
    subject: { id: row.id, version: row.version, label: row.label },
    ...(kind === 'bot' ? { botId } : kind === 'group' ? { candidates } : {}),
  }
}

export function canApply(row: Metric, draft: Note, current: string) {
  return row.id === draft.subject.id && row.version === draft.subject.version &&
    current === draft.previous && draft.text.trim().length > 0
}

export function useReview() {
  const [rows, setRows] = useState<Metric[]>([])
  const [selection, setSelection] = useState('check')
  const [previous, setPrevious] = useState<Metric>()
  const [bots, setBots] = useState<AppTarget[]>([])
  const [botId, setBotId] = useState('')
  const [pool, setPool] = useState<string[]>([])
  const [kind, setKind] = useState<Kind>('bot')
  const [mode, setMode] = useState<Mode>('direct')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [draft, setDraft] = useState<Note>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [theme, setTheme] = useState<'light'|'dark'>('light')
  const [reload, setReload] = useState(0)
  const locked = useRef(false)
  const selectedId = useRef(selection)
  const active = rows.find(row => row.id === selection)
  const input = useMemo(() => active && requestFor(active, kind, botId, pool), [active, kind, botId, pool])

  useEffect(() => {
    let live = true
    async function load() {
      const [metrics, info] = await Promise.all([server.call<Metric[]>('metrics'), project.get()])
      const saved: Record<string, string> = {}
      for (const row of metrics) saved[row.id] = (await storage.get<string>(noteKey(row))) ?? ''
      if (!live) return
      setRows(metrics)
      setNotes(saved)
      setTheme(info.theme)
      const { bots: list } = await agent.capabilities()
      if (!live) return
      setBots(list)
      setBotId(current => list.some(b => b.id === current) ? current : '')
      setPool(current => current.filter(id => list.some(b => b.id === id)))
    }
    setLoading(true)
    setError('')
    load().catch(e => { if (live) setError(message(e)) }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [reload])

  function select(id: string) {
    if (locked.current || id === selectedId.current) return
    setPrevious(input && previous?.id !== id ? active : undefined)
    selectedId.current = id
    setSelection(id)
  }

  async function save() {
    if (!draft || !active || locked.current || !canApply(active, draft, notes[active.id])) return
    locked.current = true
    setSaving(true)
    setError('')
    try {
      const key = noteKey(active)
      const current = (await storage.get<string>(key)) ?? ''
      if (active.id !== selectedId.current || !canApply(active, draft, current)) {
        setNotes(old => ({ ...old, [active.id]: current }))
        throw new Error('内容已变化，建议已保留。请核对当前批注后再采用。')
      }
      if (current !== draft.text) await storage.set(key, draft.text)
      setNotes(old => ({ ...old, [active.id]: draft.text }))
      setDraft(old => old === draft ? undefined : old)
    } catch (e) {
      setError(message(e))
    } finally {
      locked.current = false
      setSaving(false)
    }
  }

  return {
    rows, active, previous, select, bots, botId, setBotId, mode, setMode, kind, setKind, pool, input,
    toggle: (id: string) => setPool(old => old.includes(id) ? old.filter(v => v !== id) : old.concat(id)),
    title: kind === 'group' ? '主 Agent 主持讨论' : kind === 'model' ? '模型核查' : bots.find(bot => bot.id === botId)?.name,
    loading, theme, error, retry: () => setReload(n => n + 1), saving, draft, save,
    note: active ? notes[active.id] : '',
    stage(text: string) {
      if (!locked.current && active && active.id === selectedId.current && text.trim()) setDraft({ subject: active, text: text.trim(), previous: notes[active.id] })
    },
    discard: () => setDraft(undefined),
    valid: !!draft && !!active && canApply(active, draft, notes[active.id]),
  }
}

const terminal = (run: AppRun) => ['completed', 'partial', 'failed', 'cancelled', 'interrupted'].includes(run.status)
const statusText = {
  queued: '排队中', approving: '等待授权', running: '正在核查…', waiting: '等待输入',
  completed: '已完成', partial: '部分完成', failed: '执行失败', cancelled: '已停止', interrupted: '已中断',
}

// 终态中的 progress 可能是先前的“正在生成”。只在运行时显示步骤。
export function describeRun(run: AppRun) {
  const status = statusText[run.status]
  const event = run.events?.slice().reverse().find(item => item.status === run.status && item.sequence <= run.sequence)
  const detail = terminal(run) ? run.error : run.progress || event?.progress
  return detail && detail !== status ? status + ' · ' + detail : status
}

async function latestResult(key: string) {
  // 列表仅有截断的摘要。追问和重试有各自的调用标识，按 rootKey 取最新的完整结果。
  const latest = (await agent.list()).filter(item => (item.rootKey ?? item.key) === key)
    .sort((a, b) => b.createdAt - a.createdAt)[0]
  return latest && agent.get(latest.id)
}

// 无聊天组件时，业务页自己接收和展示结果。离开仅解除订阅，不取消宿主任务。
export function useResult(input: AppRunInput, stage: (text: string) => void) {
  const [run, setRun] = useState<AppRun>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const pending = useRef(false)
  const alive = useRef(false)
  const refresh = useCallback(() => {
    if (pending.current) return
    setLoading(true)
    setRevision(n => n + 1)
  }, [])

  useEffect(() => {
    alive.current = true
    let valid = true
    latestResult(input.key).then(next => {
      if (!valid) return
      setRun(next)
      setError('')
      setNotice('')
    }).catch(e => { if (valid) setError(message(e)) })
      .finally(() => { if (valid) setLoading(false) })
    return () => { valid = false; alive.current = false }
  }, [input.key, revision])

  const running = run && !terminal(run) ? run.id : undefined
  const matches = run?.subject?.id === input.subject?.id && run?.subject?.version === input.subject?.version
  const reenter = run && terminal(run) && run.status !== 'completed' && run.needsInput && run.followup
  const canStart = !error && (!run || (matches && terminal(run) && run.status !== 'completed' && !reenter))
  const canAdopt = !error && matches && run?.status === 'completed' && !!run.text.trim()
  useEffect(() => {
    if (!running || loading || busy || error) return
    let valid = true
    let timer: ReturnType<typeof setTimeout>
    async function poll(id: string) {
      try {
        const next = await agent.get(id)
        if (!valid || pending.current) return
        // 原任务结束时，独立窗口可能已发起下一轮，重新按请求键核对。
        if (terminal(next)) return refresh()
        setRun(old => old?.id === next.id && old.sequence < next.sequence ? next : old)
        timer = setTimeout(() => poll(id), 800)
      } catch (e) { if (valid && !pending.current) setError(message(e)) }
    }
    timer = setTimeout(() => poll(running), 400)
    return () => { valid = false; clearTimeout(timer) }
  }, [running, loading, busy, error, refresh])

  async function act(action: 'start' | 'stop' | 'adopt') {
    if (loading || pending.current || !alive.current) return
    pending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (action === 'stop') {
        if (!running) return
        const stopped = await agent.cancel(running)
        if (alive.current) setRun(stopped)
        return
      }
      const latest = await latestResult(input.key)
      if (!alive.current) return
      if (latest?.id !== run?.id || latest?.sequence !== run?.sequence) {
        setRun(latest)
        setNotice('任务已更新，请核对最新结果后再操作。')
        return
      }
      if (action === 'adopt') {
        if (canAdopt && run) stage(run.text)
        return
      }
      if (!canStart) return
      // 重启后仅首轮能用当前选区重建输入。追问不能用首轮文案代替。
      const next = !run ? await agent.run(input)
        : run.needsInput ? await agent.retry(run.id, 'retry-' + run.id, input)
          : await agent.retry(run.id, 'retry-' + run.id)
      if (alive.current) setRun(next)
    } catch (e) { if (alive.current) setError(message(e)) }
    finally { pending.current = false; if (alive.current) setBusy(false) }
  }
  return {
    run, error, busy: loading || busy, running: !!running, matches, canStart, canAdopt,
    status: run && describeRun(run),
    notice: reenter ? '请切换至「直接执行」，在原对话重新输入追问。' : notice,
    start: () => act('start'), stop: () => act('stop'), adopt: () => act('adopt'), refresh,
  }
}
