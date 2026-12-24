import { useCallback, useEffect, useState } from 'react'
import {
  Badge, Button, Empty, Grid, Input, ListItem, Loading, Notice, Page, Row, Section, Stack, Stat, Tabs, Text,
} from '@agentos/ui'
import { storage } from '@agentos/sdk'

type QuoteCard = { id: string; content: string; book: string; important: boolean; createdAt: string }
type FilterMode = 'all' | 'important'
type PendingSave = { next: QuoteCard[]; clearForm: boolean }

const STORAGE_KEY = 'reading-quotes:v1'
const FILTER_OPTIONS = [{ value: 'all', label: '全部摘录' }, { value: 'important', label: '仅看重点' }]

function formatTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function parseQuotes(raw: unknown): QuoteCard[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap(item => {
    if (!item || typeof item !== 'object') return []
    const r = item as Record<string, unknown>
    if (typeof r.id !== 'string' || typeof r.content !== 'string') return []
    return [{
      id: r.id,
      content: r.content,
      book: typeof r.book === 'string' ? r.book : '',
      important: Boolean(r.important),
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
    }]
  })
}

function toErrorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? `${fallback}：${err.message}` : fallback
}

export default function App() {
  const [quotes, setQuotes] = useState<QuoteCard[]>([])
  const [content, setContent] = useState('')
  const [book, setBook] = useState('')
  const [filter, setFilter] = useState<FilterMode>('all')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [hint, setHint] = useState('')
  const [pendingSave, setPendingSave] = useState<PendingSave | null>(null)

  const loadQuotes = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      setQuotes(parseQuotes(await storage.get<unknown>(STORAGE_KEY)))
    } catch (err) {
      setLoadError(toErrorText(err, '读取摘录失败'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void loadQuotes() }, [loadQuotes])

  const persistQuotes = async (next: QuoteCard[], clearForm: boolean) => {
    setSaving(true)
    setSaveError('')
    try {
      await storage.set(STORAGE_KEY, next)
      setQuotes(next)
      setPendingSave(null)
      if (clearForm) {
        setContent('')
        setBook('')
        setFilter('all')
      }
    } catch (err) {
      setPendingSave({ next, clearForm })
      setSaveError(toErrorText(err, '保存摘录失败'))
    } finally {
      setSaving(false)
    }
  }

  const handleAdd = () => {
    const trimmed = content.trim()
    if (!trimmed) {
      setHint('请先输入摘录内容后再收藏。')
      return
    }
    setHint('')
    const card: QuoteCard = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      content: trimmed,
      book: book.trim(),
      important: false,
      createdAt: formatTime(new Date()),
    }
    void persistQuotes([card, ...quotes], true)
  }

  const handleToggleImportant = (id: string) => {
    const next = quotes.map(item => (item.id === id ? { ...item, important: !item.important } : item))
    void persistQuotes(next, false)
  }

  const importantCount = quotes.filter(item => item.important).length
  const visibleQuotes = filter === 'important' ? quotes.filter(item => item.important) : quotes

  return (
    <Page
      title="读书摘录卡片"
      subtitle="记录触动你的句子，随时标记与筛选重点摘录"
      actions={<Button variant="quiet" onClick={() => void loadQuotes()} disabled={loading || saving}>刷新</Button>}
    >
      <Stack>
        <Grid columns={2}>
          <Stat label="全部摘录" value={quotes.length} note="自动保存至本地存储" />
          <Stat label="重点摘录" value={importantCount} note={quotes.length ? `占比 ${Math.round((importantCount / quotes.length) * 100)}%` : '暂无重点'} />
        </Grid>
        <Section title="新增摘录">
          <Stack>
            <Input label="摘录内容" value={content} onChange={v => { setContent(v); if (hint) setHint('') }} placeholder="输入一句喜欢的读书摘录..." />
            <Input label="书名（选填）" value={book} onChange={setBook} placeholder="选填，例如：人类简史" />
            {hint && <Notice tone="muted">{hint}</Notice>}
            <Row>
              <Button variant="primary" onClick={handleAdd} disabled={loading || saving || Boolean(loadError)}>
                {saving ? '保存中...' : '收藏摘录'}
              </Button>
              <Text tone="muted">只填摘录内容即可收藏，书名可留空。</Text>
            </Row>
          </Stack>
        </Section>
        {loadError && <Notice tone="danger"><Row><Text tone="danger">{loadError}</Text><Button onClick={() => void loadQuotes()} disabled={loading}>重试加载</Button></Row></Notice>}
        {saveError && <Notice tone="danger"><Row><Text tone="danger">{saveError}</Text>{pendingSave && <Button onClick={() => void persistQuotes(pendingSave.next, pendingSave.clearForm)} disabled={saving}>重试保存</Button>}</Row></Notice>}
        <Section
          title={filter === 'important' ? `重点摘录（${visibleQuotes.length}）` : `全部摘录（${visibleQuotes.length}）`}
          actions={<Tabs value={filter} options={FILTER_OPTIONS} onChange={v => setFilter(v === 'important' ? 'important' : 'all')} />}
        >
          {loading ? <Loading>正在加载摘录卡片...</Loading>
            : loadError && quotes.length === 0 ? <Empty>加载失败，请点击上方「重试加载」恢复数据。</Empty>
            : quotes.length === 0 ? <Empty>还没有收藏摘录，在上方输入摘录内容开始记录吧。</Empty>
            : visibleQuotes.length === 0 ? <Empty>还没有重点摘录，可在「全部摘录」中点击「标为重点」。</Empty>
            : (
              <Stack>
                {visibleQuotes.map(item => (
                  <ListItem
                    key={item.id}
                    title={item.content}
                    subtitle={`${item.book ? `《${item.book}》` : '未填书名'}${item.createdAt ? ` · ${item.createdAt}` : ''}`}
                    selected={item.important}
                    trailing={
                      <Row>
                        {item.important && <Badge>重点</Badge>}
                        <Button variant={item.important ? 'primary' : 'quiet'} onClick={() => handleToggleImportant(item.id)} disabled={saving}>
                          {item.important ? '取消重点' : '标为重点'}
                        </Button>
                      </Row>
                    }
                  />
                ))}
              </Stack>
            )}
        </Section>
      </Stack>
    </Page>
  )
}
