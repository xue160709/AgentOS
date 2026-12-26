import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { scaleLinear } from 'd3-scale'
import { ChatPanel } from '@agentos/ui'
import type { AppRunInput } from '@agentos/sdk'
import { kinds, modes, useResult, useReview } from './review'
import './study.css'

type Review = ReturnType<typeof useReview>

function Comparison({ rows, active, select, saving }: Review) {
  const scale = scaleLinear().domain([0, Math.max(...rows.map(r => Math.max(r.before, r.after)))]).range([0, 100])
  return <figure>
    <figcaption>
      <strong>来源预览对用时的影响</strong>
      <span className="legend"><span>未提供预览</span><span>提供预览</span></span>
    </figcaption>
    <div className="measurements" aria-label="单击数据行选择要核查的段落">
      {rows.map(r => <button key={r.id} className="measure" aria-pressed={r.id === active?.id}
        type="button" disabled={saving} onClick={() => select(r.id)}>
        <span className="measure-label">{r.label}</span>
        <span className="bars">{[r.before, r.after].map((value, i) =>
          <span className="bar" key={i}>
            <svg width="100%" height="9" aria-hidden="true">
              <rect width={scale(value) + '%'} height="9" rx="2" fill="currentColor" />
            </svg>
            <span>{value} 秒</span>
          </span>)}</span>
        <strong className="delta">−{r.reduction}%</strong>
      </button>)}
    </div>
    <small>选择数据行核查对应段落。降幅由 Node.js 计算，D3 以相同比例绘图。</small>
  </figure>
}

function Result({ input, stage }: { input: AppRunInput; stage: (text: string) => void }) {
  const { run, busy, running, matches, canStart, canAdopt, start, stop,
    refresh, adopt, error, status, notice } = useResult(input, stage)
  useEffect(() => {
    const resume = () => { if (!document.hidden) refresh() }
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [refresh])
  return <div className="custom">
    <small>直接返回本轮结果。授权仍由 AgentOS 确认。</small>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {notice && <p role="status">{notice}</p>}
    {run?.text && <p className="answer">{run.text}</p>}
    {run && !matches && <p role="alert">选区或原文已变化，无法采用这条建议。</p>}
    <div className="actions">
      {running ? <button onClick={stop} disabled={busy}>停止</button>
        : canStart && <button className="primary" onClick={start} disabled={busy}>{run ? '重新核查' : '开始核查'}</button>}
      {(error || run) && <button onClick={refresh} disabled={busy}>刷新进度</button>}
      {canAdopt && <button onClick={adopt} disabled={busy}>采用结果</button>}
    </div>
  </div>
}

function Options(s: Review) {
  return <section className="options" aria-label="核查设置">
    <div className="actions">
      <label>交给<select value={s.kind} onChange={e => s.setKind(e.target.value as typeof s.kind)}>
        {kinds.map(k => <option key={k.value} value={k.value}>{k.label}</option>)}
      </select></label>
      {s.kind === 'bot' && <label>助手<select value={s.botId} onChange={e => s.setBotId(e.target.value)}>
        <option value="">请选择 Bot</option>
        {s.bots.map(bot => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
      </select></label>}
      <label>展示<select value={s.mode} onChange={e => s.setMode(e.target.value as typeof s.mode)}>
        {modes.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
      </select></label>
      <button className="quiet" onClick={s.retry}>刷新助手</button>
    </div>
    {s.kind === 'group' && <fieldset>
      <legend>允许参与的 Bot · 选 2 到 12 位，主持按议题邀请其中 2 到 3 位</legend>
      {s.bots.map(bot => <label key={bot.id}><input type="checkbox" checked={s.pool.includes(bot.id)}
        disabled={!s.pool.includes(bot.id) && s.pool.length >= 12} onChange={() => s.toggle(bot.id)} />{bot.name}</label>)}
    </fieldset>}
    {s.kind !== 'model' && !s.bots.length &&
      <p role="status">暂无可用 Bot。可在「Bot 管理」中添加后刷新，也可选择直接问模型。</p>}
  </section>
}

function App() {
  const s = useReview()
  const row = s.active
  const panel = s.input && (s.mode === 'headless'
    ? <Result key={s.input.key} input={s.input} stage={s.stage} />
    : <ChatPanel key={s.input.key} mode={s.mode} input={s.input} title={s.title}
        width={370} theme={s.theme} onResult={s.stage} />)
  return <main className="paper-review" data-theme={s.theme}>
    <article>
      <header>
        <span>论文核查工作台</span><small>合成示例 · 实际调用会消耗模型额度</small>
        <h1>来源预览能缩短核查时间吗？</h1>
      </header>
      {s.error && <p role="alert">{s.error}</p>}
      {s.loading ? <p role="status">正在读取示例数据和可用助手…</p> : !row ? <button onClick={s.retry}>重新读取</button> :
        <div className="layout" data-mode={s.input ? s.mode : undefined}>
          <Comparison {...s} />
          <section className="passage">
            <h2>当前段落 · {row.label}</h2>
            <blockquote>{row.quote}</blockquote>
            {s.previous && !s.draft && <div className="actions">
              <small role="status">选区已变化。回到原段可查看对应的任务和建议。</small>
              <button disabled={s.saving} onClick={() => s.select(s.previous!.id)}>返回「{s.previous.label}」</button>
            </div>}
            {s.note && <aside><strong>已保存的批注</strong><p className="answer">{s.note}</p></aside>}
          </section>
          <Options {...s} />
          <div className="panel">{panel}</div>
          {s.draft && <section className="draft">
            <h2>批注预览 · {s.draft.subject.label}</h2>
            <small>{s.draft.subject.quote}</small>
            <p className="answer">{s.draft.text}</p>
            {!s.valid && <p role="status">选区或原文已变化。请回到原段核对，或重新采用建议。</p>}
            <div className="actions">
              <button className="primary" disabled={!s.valid || s.saving} onClick={s.save}>
                {s.saving ? '保存中…' : s.draft.previous ? '确认替换批注' : '确认保存批注'}
              </button>
              <button disabled={s.saving} onClick={s.discard}>取消</button>
            </div>
          </section>}
        </div>}
    </article>
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
