import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Badge,
  Button,
  Calendar,
  Empty,
  Grid,
  Input,
  ListItem,
  Loading,
  Modal,
  Notice,
  Page,
  Progress,
  Row,
  Section,
  Select,
  Split,
  Stack,
  Stat,
  Table,
  Tabs,
  Text,
} from '@agentos/ui'
import { storage } from '@agentos/sdk'

const STORAGE_KEY = 'balcony-plant-watering-v1'

type Plant = {
  id: string
  name: string
  intervalDays: number
  note: string
  lastWateredDate: string | null
  lastWateredAt: string | null
  lastWateredText: string | null
  wateredCount: number
  createdAt: string
}

type WateringRecord = {
  id: string
  plantId: string
  plantName: string
  dateKey: string
  wateredAt: string
  wateredAtText: string
  intervalDays: number
}

type WateringStore = {
  plants: Plant[]
  history: WateringRecord[]
}

type PlantFilter = 'all' | 'due' | 'today'

type PlantStatusInfo = {
  daysLeft: number | null
  nextDate: string | null
  isDue: boolean
  isWateredToday: boolean
  badgeText: string
  countdownText: string
  elapsedDays: number
}

const INTERVAL_OPTIONS = [
  { value: '1', label: '每天（1 天）' },
  { value: '2', label: '每 2 天' },
  { value: '3', label: '每 3 天' },
  { value: '4', label: '每 4 天' },
  { value: '5', label: '每 5 天' },
  { value: '7', label: '每周（7 天）' },
  { value: '10', label: '每 10 天' },
  { value: '14', label: '每两周（14 天）' },
  { value: '21', label: '每 3 周（21 天）' },
  { value: '30', label: '每月（30 天）' },
]

const EMPTY_STORE: WateringStore = {
  plants: [],
  history: [],
}

function pad2(num: number): string {
  return String(num).padStart(2, '0')
}

function toDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`
}

function toDateTimeText(date: Date): string {
  return `${toDateKey(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function parseDateKeyToDayNumber(dateKey: string): number {
  const parts = dateKey.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 0
  return Math.floor(Date.UTC(parts[0], parts[1] - 1, parts[2]) / 86400000)
}

function diffDays(fromKey: string, toKey: string): number {
  return parseDateKeyToDayNumber(toKey) - parseDateKeyToDayNumber(fromKey)
}

function addDaysToKey(dateKey: string, days: number): string {
  const parts = dateKey.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateKey
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days))
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

function shiftMonth(monthKey: string, delta: number): string {
  const parts = monthKey.split('-').map(Number)
  if (parts.length !== 2 || parts.some(Number.isNaN)) return toMonthKey(new Date())
  const date = new Date(parts[0], parts[1] - 1 + delta, 1)
  return toMonthKey(date)
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  return String(err || '未知错误')
}

function normalizeInterval(value: unknown): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 1) return 3
  return Math.min(365, Math.round(parsed))
}

function normalizeStore(raw: unknown): WateringStore {
  if (!raw || typeof raw !== 'object') return EMPTY_STORE
  const obj = raw as Record<string, unknown>

  const plants: Plant[] = Array.isArray(obj.plants)
    ? obj.plants
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map(item => {
          const name = typeof item.name === 'string' ? item.name.trim() : ''
          return {
            id: typeof item.id === 'string' && item.id ? item.id : makeId('plant'),
            name,
            intervalDays: normalizeInterval(item.intervalDays),
            note: typeof item.note === 'string' ? item.note : '',
            lastWateredDate: typeof item.lastWateredDate === 'string' && item.lastWateredDate ? item.lastWateredDate : null,
            lastWateredAt: typeof item.lastWateredAt === 'string' && item.lastWateredAt ? item.lastWateredAt : null,
            lastWateredText: typeof item.lastWateredText === 'string' && item.lastWateredText ? item.lastWateredText : null,
            wateredCount: typeof item.wateredCount === 'number' && item.wateredCount >= 0 ? Math.floor(item.wateredCount) : 0,
            createdAt: typeof item.createdAt === 'string' && item.createdAt ? item.createdAt : new Date().toISOString(),
          }
        })
        .filter(item => item.name.length > 0)
    : []

  const history: WateringRecord[] = Array.isArray(obj.history)
    ? obj.history
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map(item => ({
          id: typeof item.id === 'string' && item.id ? item.id : makeId('rec'),
          plantId: typeof item.plantId === 'string' ? item.plantId : '',
          plantName: typeof item.plantName === 'string' ? item.plantName : '未命名植物',
          dateKey: typeof item.dateKey === 'string' && item.dateKey ? item.dateKey : toDateKey(new Date()),
          wateredAt: typeof item.wateredAt === 'string' && item.wateredAt ? item.wateredAt : new Date().toISOString(),
          wateredAtText: typeof item.wateredAtText === 'string' && item.wateredAtText ? item.wateredAtText : '',
          intervalDays: normalizeInterval(item.intervalDays),
        }))
        .sort((a, b) => b.wateredAt.localeCompare(a.wateredAt))
    : []

  return { plants, history }
}

function getPlantStatus(plant: Plant, todayKey: string): PlantStatusInfo {
  if (!plant.lastWateredDate) {
    return {
      daysLeft: null,
      nextDate: todayKey,
      isDue: true,
      isWateredToday: false,
      badgeText: '待首次浇水',
      countdownText: '尚未浇水，今天可浇水',
      elapsedDays: plant.intervalDays,
    }
  }

  const nextDate = addDaysToKey(plant.lastWateredDate, plant.intervalDays)
  const daysLeft = diffDays(todayKey, nextDate)
  const elapsedDays = Math.max(0, diffDays(plant.lastWateredDate, todayKey))
  const isWateredToday = plant.lastWateredDate === todayKey

  if (daysLeft < 0) {
    const overdue = Math.abs(daysLeft)
    return {
      daysLeft,
      nextDate,
      isDue: true,
      isWateredToday,
      badgeText: `已逾期 ${overdue} 天`,
      countdownText: `已逾期 ${overdue} 天（原定 ${nextDate}）`,
      elapsedDays: plant.intervalDays,
    }
  }

  if (daysLeft === 0) {
    return {
      daysLeft: 0,
      nextDate,
      isDue: true,
      isWateredToday,
      badgeText: '今日需浇水',
      countdownText: '距下次浇水还有 0 天（今天应浇水）',
      elapsedDays: plant.intervalDays,
    }
  }

  return {
    daysLeft,
    nextDate,
    isDue: false,
    isWateredToday,
    badgeText: isWateredToday ? `今日已浇水 · 剩 ${daysLeft} 天` : `距下次还有 ${daysLeft} 天`,
    countdownText: `距下次浇水还有 ${daysLeft} 天（下次 ${nextDate}）`,
    elapsedDays: Math.min(plant.intervalDays, elapsedDays),
  }
}

export default function App() {
  const [store, setStore] = useState<WateringStore>(EMPTY_STORE)
  const storeRef = useRef<WateringStore>(EMPTY_STORE)

  const [initialized, setInitialized] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const pendingSaveRef = useRef<WateringStore | null>(null)
  const saveSeqRef = useRef(0)

  const [feedback, setFeedback] = useState('')

  const [newName, setNewName] = useState('')
  const [newInterval, setNewInterval] = useState('3')
  const [newNote, setNewNote] = useState('')
  const [formError, setFormError] = useState('')

  const [plantFilter, setPlantFilter] = useState<PlantFilter>('all')

  const [calendarMonth, setCalendarMonth] = useState(() => toMonthKey(new Date()))
  const [selectedDay, setSelectedDay] = useState(() => toDateKey(new Date()))
  const [filterByDay, setFilterByDay] = useState(false)
  const [historyPlantId, setHistoryPlantId] = useState('all')

  const [editingPlantId, setEditingPlantId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editInterval, setEditInterval] = useState('3')
  const [editNote, setEditNote] = useState('')
  const [editError, setEditError] = useState('')

  const todayKey = toDateKey(new Date())

  const loadData = useCallback(() => {
    setLoading(true)
    setLoadError('')
    storage
      .get<unknown>(STORAGE_KEY)
      .then(raw => {
        const next = normalizeStore(raw)
        storeRef.current = next
        setStore(next)
        setInitialized(true)
        setLoading(false)
      })
      .catch(err => {
        setLoadError(getErrorMessage(err))
        setLoading(false)
      })
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const persistStore = useCallback((next: WateringStore) => {
    storeRef.current = next
    setStore(next)
    pendingSaveRef.current = next

    const seq = ++saveSeqRef.current
    setSaving(true)
    setSaveError('')

    storage
      .set(STORAGE_KEY, next)
      .then(() => {
        if (saveSeqRef.current === seq) {
          pendingSaveRef.current = null
          setSaving(false)
        }
      })
      .catch(err => {
        if (saveSeqRef.current === seq) {
          setSaveError(getErrorMessage(err))
          setSaving(false)
        }
      })
  }, [])

  const retrySave = useCallback(() => {
    if (pendingSaveRef.current) {
      persistStore(pendingSaveRef.current)
    }
  }, [persistStore])

  const handleAddPlant = () => {
    const trimmed = newName.trim()
    if (!trimmed) {
      setFormError('请输入植物名称')
      return
    }
    setFormError('')
    const intervalDays = normalizeInterval(newInterval)
    const plant: Plant = {
      id: makeId('plant'),
      name: trimmed,
      intervalDays,
      note: newNote.trim(),
      lastWateredDate: null,
      lastWateredAt: null,
      lastWateredText: null,
      wateredCount: 0,
      createdAt: new Date().toISOString(),
    }
    const current = storeRef.current
    const next: WateringStore = {
      plants: [plant, ...current.plants],
      history: current.history,
    }
    persistStore(next)
    setNewName('')
    setNewNote('')
    setPlantFilter('all')
    setFeedback(`已添加「${plant.name}」，浇水间隔为每 ${plant.intervalDays} 天。`)
  }

  const handleWaterPlant = (plantId: string) => {
    const current = storeRef.current
    const target = current.plants.find(p => p.id === plantId)
    if (!target) return

    const now = new Date()
    const nowDateKey = toDateKey(now)
    const nowIso = now.toISOString()
    const nowText = toDateTimeText(now)

    const record: WateringRecord = {
      id: makeId('rec'),
      plantId: target.id,
      plantName: target.name,
      dateKey: nowDateKey,
      wateredAt: nowIso,
      wateredAtText: nowText,
      intervalDays: target.intervalDays,
    }

    const nextPlants = current.plants.map(p =>
      p.id === plantId
        ? {
            ...p,
            lastWateredDate: nowDateKey,
            lastWateredAt: nowIso,
            lastWateredText: nowText,
            wateredCount: p.wateredCount + 1,
          }
        : p,
    )

    const next: WateringStore = {
      plants: nextPlants,
      history: [record, ...current.history],
    }

    persistStore(next)
    const nextDate = addDaysToKey(nowDateKey, target.intervalDays)
    setFeedback(`已记录「${target.name}」浇水（${nowText}），距下次浇水还有 ${target.intervalDays} 天（${nextDate}）。`)
  }

  const openEditModal = (plant: Plant) => {
    setEditingPlantId(plant.id)
    setEditName(plant.name)
    setEditInterval(String(plant.intervalDays))
    setEditNote(plant.note)
    setEditError('')
  }

  const closeEditModal = () => {
    setEditingPlantId(null)
    setEditError('')
  }

  const handleSaveEdit = () => {
    if (!editingPlantId) return
    const trimmed = editName.trim()
    if (!trimmed) {
      setEditError('植物名称不能为空')
      return
    }
    const intervalDays = normalizeInterval(editInterval)
    const current = storeRef.current
    const next: WateringStore = {
      plants: current.plants.map(p =>
        p.id === editingPlantId
          ? {
              ...p,
              name: trimmed,
              intervalDays,
              note: editNote.trim(),
            }
          : p,
      ),
      history: current.history.map(h => (h.plantId === editingPlantId ? { ...h, plantName: trimmed } : h)),
    }
    persistStore(next)
    setFeedback(`已更新「${trimmed}」的浇水间隔为每 ${intervalDays} 天。`)
    closeEditModal()
  }

  const handleDeletePlant = () => {
    if (!editingPlantId) return
    const current = storeRef.current
    const target = current.plants.find(p => p.id === editingPlantId)
    const next: WateringStore = {
      plants: current.plants.filter(p => p.id !== editingPlantId),
      history: current.history,
    }
    persistStore(next)
    if (historyPlantId === editingPlantId) {
      setHistoryPlantId('all')
    }
    if (target) {
      setFeedback(`已移除植物「${target.name}」。`)
    }
    closeEditModal()
  }

  const handleDeleteHistory = (recordId: string) => {
    const current = storeRef.current
    const target = current.history.find(r => r.id === recordId)
    if (!target) return

    const nextHistory = current.history.filter(r => r.id !== recordId)
    const remainingForPlant = nextHistory
      .filter(r => r.plantId === target.plantId)
      .sort((a, b) => b.wateredAt.localeCompare(a.wateredAt))
    const latest = remainingForPlant[0] || null

    const nextPlants = current.plants.map(p =>
      p.id === target.plantId
        ? {
            ...p,
            lastWateredDate: latest ? latest.dateKey : null,
            lastWateredAt: latest ? latest.wateredAt : null,
            lastWateredText: latest ? latest.wateredAtText : null,
            wateredCount: remainingForPlant.length,
          }
        : p,
    )

    persistStore({ plants: nextPlants, history: nextHistory })
    setFeedback(`已撤销「${target.plantName}」在 ${target.wateredAtText || target.dateKey} 的浇水记录。`)
  }

  const enrichedPlants = useMemo(() => {
    return store.plants
      .map(plant => ({
        plant,
        status: getPlantStatus(plant, todayKey),
      }))
      .sort((a, b) => {
        const scoreA = a.status.daysLeft === null ? -0.5 : a.status.daysLeft
        const scoreB = b.status.daysLeft === null ? -0.5 : b.status.daysLeft
        if (scoreA !== scoreB) return scoreA - scoreB
        return b.plant.createdAt.localeCompare(a.plant.createdAt)
      })
  }, [store.plants, todayKey])

  const dueCount = useMemo(() => enrichedPlants.filter(item => item.status.isDue).length, [enrichedPlants])
  const wateredTodayCount = useMemo(
    () => enrichedPlants.filter(item => item.status.isWateredToday).length,
    [enrichedPlants],
  )

  const filteredPlants = useMemo(() => {
    if (plantFilter === 'due') return enrichedPlants.filter(item => item.status.isDue)
    if (plantFilter === 'today') return enrichedPlants.filter(item => item.status.isWateredToday)
    return enrichedPlants
  }, [enrichedPlants, plantFilter])

  const calendarCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const rec of store.history) {
      counts[rec.dateKey] = (counts[rec.dateKey] || 0) + 1
    }
    return counts
  }, [store.history])

  const historyPlantOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of store.plants) {
      map.set(p.id, p.name)
    }
    for (const h of store.history) {
      if (h.plantId && !map.has(h.plantId)) {
        map.set(h.plantId, `${h.plantName}（已移除）`)
      }
    }
    return [
      { value: 'all', label: '全部植物' },
      ...Array.from(map.entries()).map(([value, label]) => ({ value, label })),
    ]
  }, [store.plants, store.history])

  const filteredHistory = useMemo(() => {
    return store.history.filter(rec => {
      if (historyPlantId !== 'all' && rec.plantId !== historyPlantId) return false
      if (filterByDay && rec.dateKey !== selectedDay) return false
      return true
    })
  }, [store.history, historyPlantId, filterByDay, selectedDay])

  const historyRows: ReactNode[][] = useMemo(() => {
    return filteredHistory.map(rec => [
      rec.wateredAtText || rec.dateKey,
      rec.plantName,
      `每 ${rec.intervalDays} 天`,
      <Button key={rec.id} variant="quiet" onClick={() => handleDeleteHistory(rec.id)}>
        撤销
      </Button>,
    ])
  }, [filteredHistory])

  const handleSelectDay = (day: string) => {
    if (filterByDay && selectedDay === day) {
      setFilterByDay(false)
      return
    }
    setSelectedDay(day)
    setFilterByDay(true)
    const month = day.slice(0, 7)
    if (month && month !== calendarMonth) {
      setCalendarMonth(month)
    }
  }

  const editingPlant = editingPlantId ? store.plants.find(p => p.id === editingPlantId) || null : null

  return (
    <Page
      title="阳台植物浇水"
      subtitle="管理阳台植物浇水间隔、剩余天数与浇水历史"
      actions={
        <Row>
          {saving && <Badge>保存中...</Badge>}
          <Button variant="quiet" onClick={loadData} disabled={loading}>
            刷新
          </Button>
        </Row>
      }
    >
      {loading && !initialized ? (
        <Loading>正在加载植物浇水记录...</Loading>
      ) : loadError && !initialized ? (
        <Stack>
          <Notice tone="danger">读取数据失败：{loadError}</Notice>
          <Row>
            <Button variant="primary" onClick={loadData}>
              重试
            </Button>
          </Row>
        </Stack>
      ) : (
        <Stack>
          {loadError && (
            <Notice tone="danger">
              <Row>
                <Text tone="danger">刷新数据失败：{loadError}</Text>
                <Button variant="quiet" onClick={loadData}>
                  重试
                </Button>
              </Row>
            </Notice>
          )}

          {saveError && (
            <Notice tone="danger">
              <Row>
                <Text tone="danger">保存数据失败：{saveError}</Text>
                <Button variant="primary" onClick={retrySave}>
                  重试保存
                </Button>
              </Row>
            </Notice>
          )}

          {feedback && <Notice tone="muted">{feedback}</Notice>}

          <Grid columns={4}>
            <Stat label="阳台植物" value={`${store.plants.length} 盆`} note="当前在管数量" />
            <Stat label="待浇水" value={`${dueCount} 盆`} note="含待首次、今日到期与逾期" />
            <Stat label="今日已浇" value={`${wateredTodayCount} 盆`} note={`日期 ${todayKey}`} />
            <Stat label="累计浇水" value={`${store.history.length} 次`} note="历史打卡总计" />
          </Grid>

          <Section title="新增阳台植物">
            <Stack>
              <Grid columns={3}>
                <Input
                  label="植物名称"
                  value={newName}
                  onChange={value => {
                    setNewName(value)
                    if (formError) setFormError('')
                  }}
                  placeholder="例如：绿萝、龟背竹、多肉"
                />
                <Select
                  label="浇水间隔"
                  value={newInterval}
                  onChange={setNewInterval}
                  options={INTERVAL_OPTIONS}
                />
                <Input
                  label="位置或备注（可选）"
                  value={newNote}
                  onChange={setNewNote}
                  placeholder="例如：南阳台窗台、喜散射光"
                />
              </Grid>
              <Row>
                <Button variant="primary" onClick={handleAddPlant}>
                  添加植物
                </Button>
                {formError ? (
                  <Text tone="danger">{formError}</Text>
                ) : (
                  <Text tone="muted">只需填写植物名称即可快速添加，默认每 {newInterval} 天浇水一次。</Text>
                )}
              </Row>
            </Stack>
          </Section>

          <Section
            title="植物浇水清单"
            actions={
              <Tabs
                value={plantFilter}
                onChange={value => setPlantFilter(value as PlantFilter)}
                options={[
                  { value: 'all', label: `全部（${store.plants.length}）` },
                  { value: 'due', label: `需浇水（${dueCount}）` },
                  { value: 'today', label: `今日已浇（${wateredTodayCount}）` },
                ]}
              />
            }
          >
            {store.plants.length === 0 ? (
              <Empty>还没有记录任何植物。在上方填写「植物名称」并点击「添加植物」即可开始管理。</Empty>
            ) : filteredPlants.length === 0 ? (
              <Empty>当前筛选分组下暂无植物。</Empty>
            ) : (
              <Stack>
                {filteredPlants.map(({ plant, status }) => {
                  const lastText = plant.lastWateredText
                    ? `上次浇水：${plant.lastWateredText}（累计 ${plant.wateredCount} 次）`
                    : '上次浇水：暂无记录'
                  const subtitle = `每 ${plant.intervalDays} 天一次 · ${status.countdownText} · ${lastText}`

                  return (
                    <ListItem
                      key={plant.id}
                      title={plant.name}
                      subtitle={subtitle}
                      trailing={
                        <Row>
                          <Badge>{status.badgeText}</Badge>
                          <Button variant="primary" onClick={() => handleWaterPlant(plant.id)}>
                            已浇水
                          </Button>
                          <Button variant="quiet" onClick={() => openEditModal(plant)}>
                            调整
                          </Button>
                        </Row>
                      }
                    >
                      <Stack>
                        {plant.note && <Text tone="muted">备注：{plant.note}</Text>}
                        {plant.lastWateredDate ? (
                          <Progress
                            value={status.elapsedDays}
                            max={plant.intervalDays}
                            label={
                              status.daysLeft !== null && status.daysLeft > 0
                                ? `已过 ${status.elapsedDays} / ${plant.intervalDays} 天，距下次浇水还有 ${status.daysLeft} 天`
                                : status.daysLeft === 0
                                  ? `已满 ${plant.intervalDays} 天周期，今天需要浇水`
                                  : `已超过 ${plant.intervalDays} 天周期，请尽快浇水`
                            }
                          />
                        ) : (
                          <Text tone="accent">尚未记录浇水，点击右侧「已浇水」即可更新状态并开始倒计时。</Text>
                        )}
                      </Stack>
                    </ListItem>
                  )
                })}
              </Stack>
            )}
          </Section>

          <Section
            title="浇水历史与日历"
            actions={
              filterByDay ? (
                <Button variant="quiet" onClick={() => setFilterByDay(false)}>
                  显示全部日期
                </Button>
              ) : undefined
            }
          >
            <Split
              left={
                <Stack>
                  <Row>
                    <Button variant="quiet" onClick={() => setCalendarMonth(m => shiftMonth(m, -1))}>
                      上月
                    </Button>
                    <Text strong>{calendarMonth}</Text>
                    <Button variant="quiet" onClick={() => setCalendarMonth(m => shiftMonth(m, 1))}>
                      下月
                    </Button>
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setCalendarMonth(toMonthKey(new Date()))
                        setSelectedDay(todayKey)
                      }}
                    >
                      本月
                    </Button>
                  </Row>
                  <Calendar
                    month={calendarMonth}
                    value={selectedDay}
                    counts={calendarCounts}
                    onChange={handleSelectDay}
                  />
                  <Text tone="muted">
                    {filterByDay
                      ? `已筛选 ${selectedDay}（共 ${calendarCounts[selectedDay] || 0} 次浇水，再次点击该日期可取消筛选）`
                      : `点击日历日期可按天查看浇水记录（今日共 ${calendarCounts[todayKey] || 0} 次）`}
                  </Text>
                </Stack>
              }
              right={
                <Stack>
                  <Select
                    label="按植物筛选历史"
                    value={historyPlantId}
                    onChange={setHistoryPlantId}
                    options={historyPlantOptions}
                  />
                  {filteredHistory.length === 0 ? (
                    <Empty>
                      {store.history.length === 0
                        ? '暂无浇水历史，点击任意植物的「已浇水」即可生成记录。'
                        : '当前筛选条件下暂无浇水记录。'}
                    </Empty>
                  ) : (
                    <Table columns={['浇水时间', '植物名称', '浇水间隔', '操作']} rows={historyRows} />
                  )}
                </Stack>
              }
            />
          </Section>
        </Stack>
      )}

      {editingPlant && (
        <Modal title={`调整植物：${editingPlant.name}`} onClose={closeEditModal}>
          <Stack>
            <Input
              label="植物名称"
              value={editName}
              onChange={value => {
                setEditName(value)
                if (editError) setEditError('')
              }}
              placeholder="输入植物名称"
            />
            <Select
              label="浇水间隔"
              value={editInterval}
              onChange={setEditInterval}
              options={INTERVAL_OPTIONS}
            />
            <Input
              label="位置或备注（可选）"
              value={editNote}
              onChange={setEditNote}
              placeholder="例如：南阳台、多晒太阳"
            />
            {editError && <Text tone="danger">{editError}</Text>}
            <Row>
              <Button variant="primary" onClick={handleSaveEdit}>
                保存修改
              </Button>
              <Button variant="quiet" onClick={closeEditModal}>
                取消
              </Button>
              <Button variant="danger" onClick={handleDeletePlant}>
                删除植物
              </Button>
            </Row>
          </Stack>
        </Modal>
      )}
    </Page>
  )
}
