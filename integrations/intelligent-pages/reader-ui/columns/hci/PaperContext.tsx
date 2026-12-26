import { Block, Fold, Warnings, worldUrl } from '../world/ui/shared'
type Conditions = {
  warnings: string[]
  items: number
  caps: { id: string; name: string; measurements: number }[]
  tests: { id: string; title: string }[]
  pending: { item: string; kind: string }[]
}
export function PaperContext({ doi }: { doi: string }) {
  return (
    <Block<Conditions | null> method="columnHci.conditions" args={[doi]}>
      {(ctx) =>
        ctx && (
          <div className="hc-conditions">
            <Warnings items={ctx.warnings} />
            <div className="ks-line">
              {ctx.items > 0 && (
                <a
                  className="ks-link"
                  data-mm-label="去世界状态核对"
                  href={worldUrl({ tab: 'research', part: 'papers', q: doi })}
                >
                  世界状态 · 核对 {ctx.items} 条未来工作或未实现项 →
                </a>
              )}
              {ctx.tests.map((t) => (
                <a
                  className="ks-chip"
                  key={t.id}
                  data-mm-label={'核对判据' + t.title}
                  href={worldUrl({ tab: 'research', part: 'conditions', criterion: t.id })}
                >
                  {t.title}
                </a>
              ))}
            </div>
            {!!ctx.caps.length && (
              <div className="ks-line">
                <span className="ks-meta">相关技术</span>
                {ctx.caps.map((c) => (
                  <a
                    key={c.id}
                    data-mm-label={c.name}
                    className="ks-chip"
                    href={worldUrl({ tab: 'research', part: 'papers', cap: c.id })}
                  >
                    {c.name} · {c.measurements ? c.measurements + ' 组观测' : '暂无观测'}
                  </a>
                ))}
              </div>
            )}
            {!!ctx.pending.length && (
              <Fold title="查看论文提出的条件">
                <span className="ks-caption">论文中的设想和限制需结合当前任务、测量协议另行验证。</span>
                {ctx.pending.map((t, i) => (
                  <p key={i}>
                    {t.kind === 'future_work' ? '未来工作' : '未实现或模拟'} · {t.item}
                  </p>
                ))}
              </Fold>
            )}
          </div>
        )
      }
    </Block>
  )
}
