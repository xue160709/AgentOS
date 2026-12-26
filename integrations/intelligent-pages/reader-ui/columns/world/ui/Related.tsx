import type { Activity } from '../../ontology/types'
import { Chips, Empty, External, Fold, MoreResults, ResultList, Warnings } from './shared'

export function Related({ domain, event }: { domain?: string; event?: string }) {
  return (
    <Fold remember={'related:' + (event || domain)} title="同概念的近期资讯">
      <p className="ks-caption">
        以下陈述与{event ? '事件' : '领域'}共享本体标注，仅作延伸阅读。事件依据请查看原始引用。
      </p>
      <ResultList<Activity>
        method="columnOntology.activity"
        request={(start) => [{ domain, event, start, current: true }]}
        field="items"
        size={5}
      >
        {(r) => (
          <>
            <Warnings items={r.warnings} />
            {r.items.map((s) => (
              <div className="ks-row" key={s.id}>
                <div className="ks-meta">
                  {s.date}　<External url={s.url}>{s.title}</External>
                </div>
                <p>{s.text}</p>
                <Chips items={s.refs} />
                {s.links.length > 0 && (
                  <Fold remember={'source:' + (event || domain) + ':' + s.id} title="阅读站相关文章">
                    {s.links.map((l) => (
                      <a
                        data-mm-label={l.title}
                        key={l.id}
                        className="ks-link"
                        href={'/read/' + encodeURIComponent(l.id)}
                      >
                        {l.title} →
                      </a>
                    ))}
                  </Fold>
                )}
              </div>
            ))}
            {!r.items.length && <Empty>暂无同概念的已标注资讯。</Empty>}
            <MoreResults />
          </>
        )}
      </ResultList>
    </Fold>
  )
}
