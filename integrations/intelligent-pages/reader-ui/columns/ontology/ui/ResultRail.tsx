import { useLayoutEffect, useRef } from 'react'
import type { Catalog } from '../types'
import { Block, usePage } from '../../world/ui/shared'
import { groupName, kindName } from './labels'
import { ConceptPage } from './Concept'

// Reuse the exact directory query, including its original offset. The detail
// has separate pagination and date filters for its statements.
export function ResultRail() {
  const { get, link, selectSibling } = usePage()
  const from = get('from'),
    start = Number(get('back')) || 0
  const namespace = from === 'all' ? '' : from
  const id = get('id'),
    ns = get('ns')
  const list = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const rail = list.current
    const active = rail?.querySelector<HTMLElement>('[aria-current]')
    if (!rail || !active) return
    const box = rail.getBoundingClientRect(),
      row = active.getBoundingClientRect()
    if (row.top < box.top + 36 || row.bottom > box.bottom)
      rail.scrollTop += row.top - box.top - (box.height - row.height) / 2
  }, [id, ns])
  return (
    <Block<Catalog>
      method="columnOntology.catalog"
      args={[
        {
          namespace,
          kind: get('kind'),
          used: get('used') === '1',
          hci: get('hci') === '1',
          q: get('q'),
          start,
        },
      ]}
    >
      {(data) => {
        const index = data.items.findIndex((n) => n.namespace === ns && n.id === id)
        const target = (n: Catalog['items'][number]) =>
          link({ ns: n.namespace, id: n.id, month: null, current: null })
        return (
          <div className="ont-reading">
            <nav className="ont-rail" ref={list} aria-label="同页概念">
              <div className="ks-meta">
                {namespace ? groupName(namespace) : '全部本体'} ·{' '}
                {index >= 0 ? start + index + 1 + ' / ' : ''}
                {data.total}
              </div>
              {data.items.map((n) => (
                <a
                  key={n.namespace + ':' + n.id}
                  data-mm-label={n.name}
                  onClick={selectSibling}
                  href={target(n)}
                  aria-current={n.namespace === ns && n.id === id ? 'page' : undefined}
                >
                  <strong>{n.name}</strong>
                  <span className="ks-meta">
                    {groupName(n.namespace)} · {kindName(n.kind)}
                  </span>
                </a>
              ))}
            </nav>
            <div className="ks-stack">
              <div className="ont-siblings ks-line">
                {index > 0 && (
                  <a className="ks-link" data-mm-label="上一个概念" onClick={selectSibling} href={target(data.items[index - 1])}>
                    ← 上一个
                  </a>
                )}
                {index >= 0 && index < data.items.length - 1 && (
                  <a className="ks-link" data-mm-label="下一个概念" onClick={selectSibling} href={target(data.items[index + 1])}>
                    下一个 →
                  </a>
                )}
              </div>
              <ConceptPage key={ns + ':' + id} />
            </div>
          </div>
        )
      }}
    </Block>
  )
}
