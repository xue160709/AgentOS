import { Block, conceptUrl, Empty, Filter, usePage } from '../../world/ui/shared'
import { clean, groupName } from './labels'

type ShapeNode = { id: string; name: string; definition: string }
type Shape = {
  layers: { name: string; question?: string; nodes: ShapeNode[] }[]
  edges: { from: string; to: string; relation: string; note?: string }[]
}
export function Structure() {
  const { get, go, link } = usePage()
  const choices = ['tech', 'human', 'org', 'policy']
  const namespace = choices.includes(get('ns')) ? get('ns') : 'tech'
  return (
    <>
      <div className="ks-tools">
        <Filter
          label="结构图"
          value={namespace}
          options={choices.map((ns) => [ns, groupName(ns) + '本体'])}
          onChange={(ns) => go({ ns, focus: null })}
        />
        <span className="ks-caption">选择对象查看定义和直接关系。连线表示本体中的定义关系。</span>
      </div>
      <Block<Shape | null> method="columnOntology.structure" args={[namespace]}>
        {(shape) => {
          if (!shape) return <Empty>该结构目录暂时不可用。</Empty>
          const all = shape.layers.flatMap((l) => l.nodes)
          const focus = all.find((n) => n.id === get('focus')) || all[0]
          if (!focus) return <Empty>暂无结构记录。</Empty>
          const neighbors = shape.edges
            .filter((e) => e.from === focus.id || e.to === focus.id)
            .map((e) => ({ ...e, node: all.find((n) => n.id === (e.from === focus.id ? e.to : e.from)) }))
          return (
            <div className="ont-structure">
              <div className="ks-stack">
                {shape.layers.map((l) => (
                  <section className="ks-tile ks-stack" key={l.name}>
                    <div className="ks-split">
                      <h3>{l.name}</h3>
                      <p className="ks-caption">{l.question}</p>
                    </div>
                    <div className="ks-chips">
                      {l.nodes.map((n) => (
                        <a
                          data-mm-label={n.name}
                          className="ks-chip"
                          key={n.id}
                          href={link({ focus: n.id })}
                          aria-current={n === focus ? 'true' : undefined}
                          data-adjacent={neighbors.some((t) => t.node === n) || undefined}
                        >
                          {n.name}
                        </a>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
              <aside className="ks-stack">
                <h2>{focus.name}</h2>
                <p>{clean(focus.definition)}</p>
                <a
                  data-mm-label="概念详情与资料"
                  className="ks-link"
                  href={conceptUrl({ namespace, id: focus.id })}
                >
                  概念详情与资料 →
                </a>
                {neighbors.map(
                  (e, i) =>
                    e.node && (
                      <a
                        data-mm-label={e.node.name}
                        className="ks-row"
                        href={link({ focus: e.node.id })}
                        key={i}
                      >
                        <h3>
                          {e.from === focus.id ? '→' : '←'} {e.node.name}
                        </h3>
                        <span className="ks-meta">{e.note || e.relation}</span>
                      </a>
                    ),
                )}
              </aside>
            </div>
          )
        }}
      </Block>
    </>
  )
}
