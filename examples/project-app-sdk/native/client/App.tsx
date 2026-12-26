import type { AppRunInput } from '@agentos/sdk'
import {
  Badge, Button, ChatPanel, Grid, ListItem, Loading, Notice, Page, Row, Section,
  Select, Stack, Stat, Tabs, Text,
} from '@agentos/ui'
import { kinds, modes, useResult, useReview } from './review'

function Result({ input, stage }: { input: AppRunInput; stage: (text: string) => void }) {
  const { run, busy, running, matches, canStart, canAdopt, start, stop,
    refresh, adopt, error, status, notice } = useResult(input, stage)
  return <Stack>
    <Text tone="muted">只在这里查看本轮公开结果。授权仍由 AgentOS 确认。</Text>
    {error && <Notice tone="danger">{error}</Notice>}
    {status && <Text>{status}</Text>}
    {notice && <Notice>{notice}</Notice>}
    {run?.text && <Text>{run.text}</Text>}
    {run && !matches && <Notice>选区或原文已变化，无法采用这条建议。</Notice>}
    <Row>
      {running
        ? <Button onClick={stop} disabled={busy}>停止</Button>
        : canStart && <Button onClick={start} disabled={busy} variant="primary">{run ? '重新核查' : '开始核查'}</Button>}
      {(error || run) && <Button onClick={refresh} disabled={busy}>刷新进度</Button>}
      {canAdopt && <Button onClick={adopt} disabled={busy}>采用结果</Button>}
    </Row>
  </Stack>
}

export default function App() {
  const s = useReview()
  const row = s.active
  return <Page title="论文核查" subtitle="来源预览能缩短核查时间吗？ · 合成示例，实际调用会消耗模型额度">
    {s.error && <Notice tone="danger">{s.error}</Notice>}
    {s.loading ? <Loading>正在读取示例数据和可用助手…</Loading> : !row ? <Button onClick={s.retry}>重新读取</Button> :
      <Stack>
        <Section title="选择数据">
          <Tabs options={s.rows.map(r => ({label:r.label, value:r.id}))} value={row.id} onChange={s.select} />
          <Grid columns={3}>
            <Stat label="未提供预览" value={row.before + ' 秒'} />
            <Stat label="提供预览" value={row.after + ' 秒'} />
            <Stat label="用时降幅" value={row.reduction + '%'} note="由 Node.js 计算" />
          </Grid>
          <Text>{row.quote}</Text>
          {s.previous && !s.draft && <Row>
            <Text tone="muted">选区已变化。回到原段可查看对应的任务和建议。</Text>
            <Button variant="quiet" disabled={s.saving} onClick={() => s.select(s.previous!.id)}>返回「{s.previous.label}」</Button>
          </Row>}
          {s.note && <ListItem title="已保存的批注"><Text>{s.note}</Text></ListItem>}
        </Section>
        <Section title="核查方式" actions={<Button onClick={s.retry} variant="quiet">刷新助手</Button>}>
          <Row>
            <Select label="核查方式" options={kinds} value={s.kind} onChange={v => s.setKind(v as typeof s.kind)} />
            <Select label="呈现方式" options={modes} value={s.mode} onChange={v => s.setMode(v as typeof s.mode)} />
            {s.kind === 'bot' && <Select label="核查助手" value={s.botId} onChange={s.setBotId}
              options={[{label:'请选择 Bot', value:''}, ...s.bots.map(bot => ({label:bot.name, value:bot.id}))]} />}
          </Row>
          {s.kind === 'group' && <Stack>
            <Text tone="muted">选择 2 到 12 位许可候选。主持按议题选择 2 到 3 位参与。</Text>
            <Row>{s.bots.map(bot => <Button key={bot.id} onClick={() => s.toggle(bot.id)}
              disabled={!s.pool.includes(bot.id) && s.pool.length >= 12}
              variant={s.pool.includes(bot.id) ? 'primary' : 'quiet'}>{(s.pool.includes(bot.id) ? '✓ ' : '') + bot.name}</Button>)}</Row>
          </Stack>}
          {s.kind !== 'model' && !s.bots.length &&
            <Notice>暂时没有可用 Bot。可在「Bot 管理」中添加后刷新，也可选择直接问模型。</Notice>}
          {s.input && (s.mode === 'headless' ?
            <Result key={s.input.key} input={s.input} stage={s.stage} /> :
            <ChatPanel key={s.input.key} input={s.input} mode={s.mode}
              title={s.title} theme={s.theme} width={370} onResult={s.stage} />)}
        </Section>
        {s.draft && <Section title="确认保存批注">
          <Row><Badge>{s.draft.subject.label}</Badge><Text>{s.draft.subject.quote}</Text></Row>
          <Text>{s.draft.text}</Text>
          {!s.valid && <Notice>选区或原文已变化。请回到原段核对，或重新采用建议。</Notice>}
          <Row>
            <Button disabled={!s.valid || s.saving} onClick={s.save} variant="primary">
              {s.saving ? '保存中…' : s.draft.previous ? '确认替换批注' : '确认保存批注'}
            </Button>
            <Button disabled={s.saving} onClick={s.discard}>取消</Button>
          </Row>
        </Section>}
      </Stack>}
  </Page>
}
