import { Fold, labelOf } from '../world/ui/shared'

export type StudyDetail = {
  claims?: { statement: string; note: string; locations: string; verdict: string }[]
  designs?: { design: string; n?: number; task: string; limits: string; locations: string }[]
  missing?: { title: string; detail: string; locations: string }[]
  built?: string[]
}

const verdicts: Record<string, string> = {
  supported: '有证据支持',
  partially_supported: '部分支持',
  untested: '未经检验',
  unsupported: '证据不足',
  refuted: '有反证',
}

export function StudyBreakdown({ study: d }: { study: StudyDetail }) {
  return (
    <>
      {d.designs?.length ? (
        <Fold title={'研究设计与样本 · ' + d.designs.length}>
          {d.designs.map((s, i) => (
            <div key={i} className="hc-record">
              <strong>
                研究 {i + 1}
                {s.n ? ' · 样本量 ' + s.n : ''}
              </strong>
              {s.design && <p>{s.design}</p>}
              {s.task && <p>{s.task}</p>}
              {s.limits && <p>比较限制 · {s.limits}</p>}
              {s.locations && <small>{s.locations}</small>}
            </div>
          ))}
        </Fold>
      ) : null}
      {d.built?.length || d.missing?.length ? (
        <Fold title="实际完成了什么，还有哪些限制">
          {d.built?.map((b, i) => <p key={i}>已实现 · {b}</p>)}
          {d.missing?.map((m, i) => (
            <div key={i} className="hc-record">
              <strong>{m.title}</strong>
              <p>{m.detail}</p>
              {m.locations && <small>{m.locations}</small>}
            </div>
          ))}
        </Fold>
      ) : null}
      {d.claims?.length ? (
        <>
          <h2>结论与适用边界</h2>
          <div className="ks-caption">以下判定来自论文精读记录，适用范围以实验条件和样本为准。</div>
          {d.claims.map((c, i) => (
            <div className="hc-record" key={i}>
              <span className="hc-verdict" data-verdict={c.verdict}>
                {labelOf(verdicts, c.verdict) || '待核对'}
              </span>
              <strong>{c.statement}</strong>
              <p>{c.note}</p>
              {c.locations && <small>{c.locations}</small>}
            </div>
          ))}
        </>
      ) : null}
    </>
  )
}
