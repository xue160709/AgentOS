import { Block, fmt, Warnings } from '../world/ui/shared'
import { hciPapers, hciTopic, needsUrl } from './routes'

type Summary = {
  id: string
  family: string
  n: number
  counts: { n: number; needs: number; pains: number }
  top: { id: string; name: string; n: number }[]
}
export function ConceptResearch({ namespace, id }: { namespace: string; id: string }) {
  return (
    <Block<{ summary: Summary | null; direct: number; warnings: string[] } | null>
      quiet
      method="columnHci.concept"
      args={[namespace, id]}
    >
      {(data) => {
        if (!data) return null
        const { summary: r, direct } = data
        return (
          <section className="ks-section ks-stack hc-concept">
            <div className="ks-split">
              <h2>HCI 研究</h2>
              {r && (
                <a className="ks-link" data-mm-label="查看 HCI 研究" href={hciTopic(r.family, id)}>
                  查看研究全景 →
                </a>
              )}
            </div>
            <Warnings items={data.warnings || []} />
            {r && (
              <>
                <div className="ks-line">
                  <a className="ks-link" href={hciPapers(id)} data-mm-label="HCI 核心论文">
                    {fmt(r.n)} 篇核心论文
                  </a>
                  <a className="ks-link" href={needsUrl({ topic: id })} data-mm-label="查看相关痛点">
                    {fmt(r.counts.n)} 条痛点记录
                  </a>
                  <span className="ks-meta">
                    {r.counts.pains} 类痛点 · {r.counts.needs} 类需求
                  </span>
                </div>
                {r.top.length > 0 && (
                  <div className="ks-line">
                    <span className="ks-meta">常见需求</span>
                    {r.top.map((t) => (
                      <a
                        key={t.id}
                        className="ks-chip"
                        data-mm-label={t.name}
                        href={needsUrl({ topic: id, need: t.id })}
                      >
                        {t.name} · {fmt(t.n)}
                      </a>
                    ))}
                  </div>
                )}
                <span className="ks-caption">
                  按 HCI 核心标签统计论文及其痛点。同一篇可有多条记录，具体人群和情境见原文。
                </span>
              </>
            )}
            {direct > 0 && (
              <a
                className="ks-link"
                data-mm-label="直接标注的痛点"
                href={needsUrl({ ns: namespace, node: id })}
              >
                直接标注此概念的痛点 · {fmt(direct)} 条 →
              </a>
            )}
          </section>
        )
      }}
    </Block>
  )
}
