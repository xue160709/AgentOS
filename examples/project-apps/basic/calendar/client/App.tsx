import { useEffect, useState } from 'react'
import { database, project, storage } from '@agentos/sdk'
import {
  Badge, Button, Calendar, Empty, Grid, Icon, Loading, Notice, Page, Row,
  Section, Select, Split, Stack, Stat, Table, Text,
} from '@agentos/ui'

type Report = { ok: boolean; at: string | null }
type Run = {
  day: string
  materials: number
  calls: number
  failures: number
  tokens: number
  reports: Record<string, Report>
}
type Choice = { day: string; metric: string }

const metrics = [
  { value: 'reports', label: '已交日报' },
  { value: 'materials', label: '采集量' },
  { value: 'calls', label: '模型调用' },
  { value: 'failures', label: '正文失败' },
]

const delivered = (run: Run) => Object.values(run.reports).filter(report => report.ok).length
function measure(run: Run, key: string) {
  if (key === 'materials' || key === 'calls' || key === 'failures') return run[key]
  return delivered(run)
}

export default function App() {
  const [runs, setRuns] = useState<Run[]>([])
  const [day, setDay] = useState('')
  const [metric, setMetric] = useState('reports')
  const [retry, setRetry] = useState(0)
  const [key, setKey] = useState('')
  const [sources, setSources] = useState<{label:string; value:string}[]>([])
  const [source, setSource] = useState('')
  const [warning, setWarning] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    async function load() {
      const [info, saved] = await Promise.all([project.get(), storage.get<string>('calendar-source')])
      if (!active) return
      const folder = info.folders.find(item => item.id === saved) || info.folders[0]
      setSources(info.folders.map(item => ({ label: item.name + (item.available ? '' : ' · 未连接'), value: item.id })))
      setSource(folder.id)
      if (!folder.available) throw new Error('统计库所在文件夹不可用，请重新连接或选择其他目录。')
      const preference = 'calendar-' + folder.id
      const [rows, choice] = await Promise.all([
        database.query<{ day: string; data: string }>(folder.id, 'runs/schedule/run-stats.sqlite',
          'SELECT day, data FROM daily ORDER BY day DESC LIMIT 90'),
        storage.get<Choice>(preference).catch(() => null),
      ])
      if (!active) return
      const records = rows.map(row => {
        const data = JSON.parse(row.data) as Run
        if (!/^\d{4}-\d{2}-\d{2}$/.test(row.day) || !data?.reports ||
          ![data.materials, data.calls, data.tokens, data.failures].every(Number.isFinite) ||
          !Object.keys(data.reports).length || !Object.values(data.reports).every(item =>
            typeof item?.ok === 'boolean' && (item.at === null || typeof item.at === 'string'))) {
          throw new Error('统计记录不完整，请检查 daily 表。')
        }
        return { ...data, day: row.day }
      })
      if (saved !== folder.id) await storage.set('calendar-source', folder.id)
      if (!active) return
      setRuns(records)
      setKey(preference)
      setDay(choice && records.some(item => item.day === choice.day) ? choice.day : records[0]?.day || '')
      if (choice && metrics.some(item => item.value === choice.metric)) setMetric(choice.metric)
    }
    setLoading(true)
    setError('')
    load().catch(e => { if (active) setError(String(e)) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [retry])

  function select(next: string, nextMetric = metric) {
    setDay(next)
    setMetric(nextMetric)
    setWarning('')
    storage.set(key, { day: next, metric: nextMetric }).catch(() => setWarning('本次筛选未保存。'))
  }

  const month = day.slice(0, 7)
  const months = [...new Set(runs.map(item => item.day.slice(0, 7)))]
  const visible = runs.filter(item => item.day.startsWith(month))
  const counts = Object.fromEntries(visible.map(item => [item.day, measure(item, metric)]))
  const missing = visible.filter(item => delivered(item) < Object.keys(item.reports).length)
  const run = runs.find(item => item.day === day)
  const reports = Object.entries(run?.reports || {})
  const pending = reports.filter(([, report]) => !report.ok).map(([name]) => name)

  return <Page title="运行日历" subtitle="取材 · 本地 SQLite 样例" actions={
    <Row>
      {sources.length > 1 && <Select label="统计库所在文件夹" options={sources} value={source} onChange={id => {
        setError('')
        storage.set('calendar-source', id).then(() => setRetry(n => n + 1)).catch(e => setError(String(e)))
      }} />}
      <Button label="刷新" disabled={loading} onClick={() => setRetry(n => n + 1)}><Icon name="refresh" />刷新</Button>
    </Row>
  }>
    {warning && <Notice>{warning}</Notice>}
    {loading ? <Loading>正在读取运行记录…</Loading> :
     error ? <Notice tone="danger">{error}</Notice> :
     !runs.length ? <Empty>统计库里还没有运行记录。</Empty> :
      <Split left={<Stack>
        <Section title="按日查看">
          <Stack>
            <Row>
              <Select label="月份" value={month} options={months} onChange={m => select(runs.find(r => r.day.startsWith(m))!.day)} />
              <Select label="日历指标" value={metric} options={metrics} onChange={m => select(day, m)} />
            </Row>
            <Calendar month={month} value={day} counts={counts} onChange={select} />
            <Text tone="muted">本月有 {visible.length} 天记录，{missing.length} 天缺报。</Text>
          </Stack>
        </Section>
        {missing.length > 0 && <Section title="待核对">
          <Row>{missing.map(item => <Button key={item.day} onClick={() => select(item.day)}>{Number(item.day.slice(-2))} 日</Button>)}</Row>
        </Section>}
      </Stack>} right={<Stack>
        <Row><Text strong>{day}</Text><Badge>{!run ? '无记录' : pending.length ? '缺报' : '已交齐'}</Badge></Row>
        {!run ? <Empty>当天没有运行记录。可选择其他日期。</Empty> : <>
          <Grid>
            <Stat label="已交日报" value={delivered(run) + ' / ' + reports.length} />
            <Stat label="采集量" value={run.materials} note={'正文失败 ' + run.failures + ' 篇'} />
            <Stat label="模型调用" value={run.calls} note={run.tokens.toLocaleString() + ' Token'} />
          </Grid>
          {pending.length > 0 && <Notice tone="danger">尚未交付 · {pending.join('、')}</Notice>}
          <Section title="日报交付">
            <Table columns={['栏目', '状态', '交付时间']} rows={reports.map(([name, item]) =>
              [name, item.ok ? '已交付' : <Text tone="danger">缺报</Text>, item.at || '—'])} />
          </Section>
        </>}
      </Stack>} />}
  </Page>
}
