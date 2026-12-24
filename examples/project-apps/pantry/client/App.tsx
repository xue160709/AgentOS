import { useCallback, useEffect, useState } from 'react'
import {
  Badge, Button, Empty, Grid, Input, ListItem, Loading, Notice,
  Page, Row, Section, Select, Stack, Stat, Tabs, Text,
} from '@agentos/ui'
import { storage } from '@agentos/sdk'

type Zone = '冷藏' | '冷冻' | '常温' | '调料架'
type Filter = '全部' | '快用完' | Zone
type InventoryItem = { id: string; name: string; quantity: number; zone: Zone }

const STORAGE_KEY = 'kitchen_inventory_v1'
const ZONES: Zone[] = ['冷藏', '冷冻', '常温', '调料架']
const DEFAULT_QTY = 2
const LOW_LIMIT = 1

function parseInventory(raw: unknown): InventoryItem[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return []
    const r = entry as Record<string, unknown>
    if (typeof r.id !== 'string' || typeof r.name !== 'string') return []
    const quantity = typeof r.quantity === 'number' && Number.isFinite(r.quantity)
      ? Math.max(0, Math.floor(r.quantity))
      : DEFAULT_QTY
    const zone: Zone = typeof r.zone === 'string' && ZONES.includes(r.zone as Zone)
      ? (r.zone as Zone) : '冷藏'
    return [{ id: r.id, name: r.name, quantity, zone }]
  })
}

export default function App() {
  const [items, setItems] = useState<InventoryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [pendingSave, setPendingSave] = useState<InventoryItem[] | null>(null)
  const [name, setName] = useState('')
  const [qtyInput, setQtyInput] = useState(String(DEFAULT_QTY))
  const [zone, setZone] = useState<Zone>('冷藏')
  const [formError, setFormError] = useState('')
  const [filter, setFilter] = useState<Filter>('全部')

  const loadInventory = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      setItems(parseInventory(await storage.get<unknown>(STORAGE_KEY)))
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void loadInventory() }, [loadInventory])

  const persist = async (next: InventoryItem[]) => {
    setItems(next)
    setSaveError('')
    setPendingSave(next)
    try {
      await storage.set(STORAGE_KEY, next)
      setPendingSave(null)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleAdd = () => {
    const trimmed = name.trim()
    if (!trimmed) { setFormError('请输入食材名称'); return }
    const parsed = Number.parseInt(qtyInput, 10)
    const quantity = Number.isFinite(parsed) && parsed >= 1 ? parsed : DEFAULT_QTY
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setName('')
    setQtyInput(String(DEFAULT_QTY))
    setFormError('')
    setFilter('全部')
    void persist([{ id, name: trimmed, quantity, zone }, ...items])
  }

  const updateQty = (id: string, delta: number) => {
    void persist(items.map((item) =>
      item.id === id ? { ...item, quantity: Math.max(0, item.quantity + delta) } : item,
    ))
  }

  const totalPortions = items.reduce((sum, item) => sum + item.quantity, 0)
  const lowCount = items.filter((item) => item.quantity > 0 && item.quantity <= LOW_LIMIT).length
  const outCount = items.filter((item) => item.quantity === 0).length
  const attentionCount = lowCount + outCount
  const visibleItems = items.filter((item) =>
    filter === '全部' ? true : filter === '快用完' ? item.quantity <= LOW_LIMIT : item.zone === filter,
  )
  const filterOptions = [
    { value: '全部', label: `全部 (${items.length})` },
    { value: '快用完', label: `快用完 (${attentionCount})` },
    ...ZONES.map((z) => ({ value: z, label: `${z} (${items.filter((i) => i.zone === z).length})` })),
  ]

  return (
    <Page title="厨房库存" subtitle="记录食材数量、存放区域与余量提醒"
      actions={<Button variant="quiet" onClick={() => void loadInventory()} disabled={loading}>刷新</Button>}>
      <Stack>
        {loadError && (
          <Notice tone="danger"><Row>
            <Text tone="danger">加载失败：{loadError}</Text>
            <Button variant="quiet" onClick={() => void loadInventory()}>重试</Button>
          </Row></Notice>
        )}
        {saveError && pendingSave && (
          <Notice tone="danger"><Row>
            <Text tone="danger">保存失败：{saveError}</Text>
            <Button variant="quiet" onClick={() => void persist(pendingSave)}>重试保存</Button>
          </Row></Notice>
        )}
        <Section title="食材入库">
          <Stack>
            <Grid columns={3}>
              <Input label="食材名称" value={name} onChange={(v) => { setName(v); if (formError) setFormError('') }} placeholder="如：鸡蛋、西红柿" />
              <Input label="入库数量（份）" type="number" value={qtyInput} onChange={setQtyInput} placeholder="默认 2 份" />
              <Select label="存放区域" value={zone} options={ZONES} onChange={(v) => setZone(v as Zone)} />
            </Grid>
            <Row>
              <Button variant="primary" onClick={handleAdd} disabled={loading}>入库</Button>
              <Text tone="muted">仅填食材名称即可入库，默认 2 份</Text>
            </Row>
            {formError && <Notice tone="danger">{formError}</Notice>}
          </Stack>
        </Section>
        <Grid columns={3}>
          <Stat label="在库食材" value={`${items.length} 种`} note={`总计 ${totalPortions} 份`} />
          <Stat label="快用完" value={`${lowCount} 种`} note="剩余 1 份，建议补货" />
          <Stat label="已用完" value={`${outCount} 种`} note="剩余 0 份" />
        </Grid>
        <Section title="库存清单" actions={attentionCount > 0 ? <Badge>{`需补货 ${attentionCount} 项`}</Badge> : undefined}>
          <Stack>
            <Tabs value={filter} options={filterOptions} onChange={(v) => setFilter(v as Filter)} />
            {loading ? <Loading>正在加载厨房库存...</Loading>
              : items.length === 0 ? <Empty>暂无库存记录，填写食材名称后点击「入库」即可开始记录。</Empty>
              : visibleItems.length === 0 ? <Empty>当前分类下暂无食材。</Empty>
              : (
                <Stack>
                  {visibleItems.map((item) => {
                    const status = item.quantity === 0 ? '已用完' : item.quantity <= LOW_LIMIT ? '快用完' : '充足'
                    const low = item.quantity <= LOW_LIMIT
                    return (
                      <ListItem key={item.id} title={item.name} subtitle={`${item.zone} · 剩余 ${item.quantity} 份 · ${status}`} trailing={
                        <Row>
                          <Badge>{`${item.quantity} 份`}</Badge>
                          <Text tone={low ? 'danger' : 'muted'} strong={low}>{status}</Text>
                          <Button variant="quiet" onClick={() => updateQty(item.id, -1)} disabled={item.quantity <= 0}>取用</Button>
                          <Button variant="quiet" onClick={() => updateQty(item.id, 1)}>补货</Button>
                          <Button variant="danger" onClick={() => void persist(items.filter((i) => i.id !== item.id))}>删除</Button>
                        </Row>
                      } />
                    )
                  })}
                </Stack>
              )}
          </Stack>
        </Section>
      </Stack>
    </Page>
  )
}
