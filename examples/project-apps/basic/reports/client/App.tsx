import { useEffect, useState } from 'react'
import { files, project } from '@agentos/sdk'
import {
  Badge, Button, Empty, Icon, Input, ListItem, Loading, Markdown, Notice,
  Page, Row, Section, Select, Split, Stack, Tabs, Text,
} from '@agentos/ui'

const library = 'daily-reports'
type Issue = { name: string; date: string; title: string }
type Article = { path: string; text?: string; reason?: string }

export default function App() {
  const [folder, setFolder] = useState('')
  const [groups, setGroups] = useState<string[]>([])
  const [group, setGroup] = useState('')
  const [issues, setIssues] = useState<Issue[]>([])
  const [chosen, setChosen] = useState('')
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState('阅读')
  const [article, setArticle] = useState<Article>()
  const [retry, setRetry] = useState(0)
  const [pending, setPending] = useState(true)
  const [error, setError] = useState('')

  // 只列出栏目和当前栏的文件名，选中后才读取正文。
  useEffect(() => {
    let active = true
    async function list() {
      const source = (await project.get()).folders.find(item => item.primary)
      if (!source?.available) throw new Error('主文件夹不可用，请检查项目设置。')
      const entries = await files.list(source.id, library)
      if (!active) return
      const series = entries.filter(item => item.directory && !item.name.startsWith('.') && !/^en$/i.test(item.name))
        .map(item => item.name).sort((a, b) => a.localeCompare(b, 'zh'))
      const current = series.includes(group) ? group : series.includes('今日主线') ? '今日主线' : series[0] || ''
      setGroups(series)
      setFolder(source.id)
      if (group !== current) {
        setGroup(current)
        return
      }
      const records = current ? await files.list(source.id, library + '/' + current) : []
      if (!active) return
      const index: Issue[] = []
      for (const item of records) {
        const match = item.name.match(/^(\d{4}-(?:\d{2}(?:-\d{2})?|W\d{2}))[\s_-]*(.*)\.md$/i)
        if (!item.directory && match) index.push({ name: item.name, date: match[1], title: match[2] || current })
      }
      setIssues(index.sort((a, b) => b.name.localeCompare(a.name, 'zh')))
      setPending(false)
    }
    setPending(true)
    setIssues([])
    setError('')
    list().catch(e => {
      if (active) { setPending(false); setError(String(e)) }
    })
    return () => { active = false }
  }, [group, retry])

  const filtered = issues.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()))
  const selected = filtered.find(item => item.name === chosen) || filtered[0]
  const path = selected && !pending ? library + '/' + group + '/' + selected.name : ''

  useEffect(() => {
    if (!path) return
    let active = true
    setArticle(undefined)
    files.readText(folder, path).then(text => {
      if (active) setArticle({ path, text })
    }).catch(e => { if (active) setArticle({ path, reason: String(e) }) })
    return () => { active = false }
  }, [folder, path, retry])

  function chooseGroup(value: string) {
    setPending(true)
    setGroup(value)
    setQuery('')
    setChosen('')
  }

  function refresh() {
    setPending(true)
    setRetry(n => n + 1)
  }

  const body = article?.path === path ? article.text || '' : ''
  // 围栏比原稿里的连续波浪号长，避免正文中的示例结束代码块。
  let width = 3
  if (mode === '源码') {
    for (const line of body.matchAll(/^ {0,3}(~+)/gm)) width = Math.max(width, line[1].length + 1)
  }
  const fence = '~'.repeat(width)
  return <Page title="日报原稿" subtitle="本地 Markdown 样例 · 未核对发布状态" actions={
    <Button label="刷新" disabled={pending} onClick={refresh}><Icon name="refresh" />刷新</Button>
  }>
    <Split left={<Section title="按期翻阅" actions={<Badge>{filtered.length} 篇</Badge>}>
      <Stack>
        {groups.length > 0 && <Select label="原稿栏目" options={groups} value={group} onChange={chooseGroup} />}
        <Input type="search" label="筛选原稿" placeholder="搜索标题或日期" value={query} onChange={setQuery} />
        {pending ? <Loading>正在获取目录…</Loading> : error ? <Notice tone="danger">{error}</Notice> :
         !groups.length ? <Empty>daily-reports 下暂无栏目。</Empty> :
         !issues.length ? <Empty>本栏还没有带日期的 Markdown 原稿。</Empty> :
         !filtered.length ? <Button onClick={() => setQuery('')}>清空筛选</Button> :
         filtered.map(issue => <ListItem key={issue.name} title={issue.title} subtitle={issue.date}
           selected={selected.name === issue.name} onClick={() => setChosen(issue.name)} />)}
      </Stack>
    </Section>} right={<Section title={group || '本地原稿'} actions={
      <Tabs value={mode} onChange={setMode} options={['阅读', '源码']} />
    }>
      {pending ? <Loading /> : !path ? <Empty>{query ? '没有符合条件的期次。' : '选择一份本地原稿。'}</Empty> :
       article?.path !== path ? <Loading>正在读取正文…</Loading> :
       article.reason ? <Stack><Notice tone="danger">{article.reason}</Notice><Button onClick={refresh}>重新读取</Button></Stack> :
       !body.trim() ? <Empty>本期尚无正文。</Empty> :
       <Stack>
         <Row><Text tone="muted">{selected.date}</Text><Badge>{body.replace(/\s/g, '').length} 字符</Badge></Row>
         <Markdown text={mode === '源码' ? fence + 'markdown\n' + body + '\n' + fence : body} />
         <Text tone="muted">{path}</Text>
       </Stack>}
    </Section>} />
  </Page>
}
