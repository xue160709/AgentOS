import { useState } from 'react'
import { hciDoi } from '../../hci/routes'
import type { Gap, Quote } from '../types'
import {
  Block,
  usePage,
  doiUrl,
  Empty,
  External,
  Filter,
  Fold,
  MoreResults,
  ResultList,
  SearchBox,
  worldUrl,
} from './shared'

type Item = {
  id: string
  title: string
  doi: string
  hci?: boolean
  year: number
  text: string
  kind?: string
  index?: number
  refs: string[]
  caps?: string[]
}
type Props = {
  namespace?: string
  node?: string
  cap?: string
  criterion?: string
  query?: string
  searchAll?: boolean
  caps?: string[]
  catalog?: Gap[]
}
export function HciReading({ paper }: { paper: { doi?: string; hci?: boolean } }) {
  if (!paper.hci || !paper.doi || !doiUrl(paper.doi)) return null
  return (
    <a className="ks-link" data-mm-label="打开 HCI 精读" href={hciDoi(paper.doi)}>
      打开 HCI 精读 →
    </a>
  )
}

export function Quotes({ items }: { items: Quote[] }) {
  return items.length ? (
    <>
      {items.map((r, i) => (
        <div className="ks-stack" key={i}>
          <span className="ks-meta">
            {r.locator} · {r.id}
          </span>
          <blockquote>{r.quote}</blockquote>
        </div>
      ))}
    </>
  ) : (
    <Empty>未找到这条引用的原文。</Empty>
  )
}
export function Papers({ catalog, ...props }: Props) {
  const { selection, url } = usePage()
  const key = 'knowledge:papers:' + JSON.stringify([url, props.node, props.cap, props.criterion])
  const [kind, setKind] = useState(selection?.get(key + ':kind') || '')
  const [q, setQ] = useState(selection?.get(key + ':q') ?? props.query ?? '')
  return (
    <div className="ks-stack">
      <div className="ks-line">
        {props.cap && (
          <Filter
            label="条目"
            value={kind}
            options={[
              ['', '全部条目'],
              ['unimplemented_or_mocked', '未实现或模拟'],
              ['future_work', '未来工作'],
            ]}
            onChange={(v) => {
              selection?.set(key + ':kind', v)
              setKind(v)
            }}
          />
        )}
        {!props.searchAll && (
          <SearchBox
            label="搜索关联论文"
            placeholder="论文题名、DOI 或条目"
            value={q}
            onSearch={(v) => {
              selection?.set(key + ':q', v)
              setQ(v)
            }}
          />
        )}
      </div>
      <ResultList<{ total: number; items: Item[] }>
        method="columnWorld.papers"
        request={(start) => [{ ...props, q, start, kind }]}
        field="items"
        size={15}
      >
        {(r) => (
          <>
            <div className="ks-meta">
              {r.total} {props.node ? '篇关联论文' : '条论文记录，含同一论文的不同条目'}
            </div>
            <div className="ks-list">
              {r.items.map((p, i) => (
                <div className="ks-row" key={p.id + '-' + i + '-' + p.index + '-' + p.kind}>
                  <div className="ks-meta">
                    {p.year}{' '}
                    {p.kind &&
                      ' · ' +
                        (p.kind === 'future_work'
                          ? '未来工作'
                          : p.kind === 'unimplemented_or_mocked'
                            ? '未实现或模拟'
                            : '研究前提')}
                  </div>
                  <h3>
                    <External url={doiUrl(p.doi)}>{p.title}</External>
                  </h3>
                  <HciReading paper={p} />
                  <p>{p.text}</p>
                  {!!p.caps?.length && (
                    <div className="ks-line">
                      {p.caps.map((id) => {
                        const name = catalog?.find((g) => g.id === id)?.name
                        return (
                          name && (
                            <a
                              data-mm-label={name}
                              key={id}
                              className="ks-chip"
                              href={worldUrl({ tab: 'research', part: 'papers', cap: id })}
                            >
                              {name} →
                            </a>
                          )
                        )
                      })}
                    </div>
                  )}
                  {!!p.refs?.length && (
                    <Fold title={'论文原句 · ' + p.refs.length}>
                      <Block<Quote[]> method="columnWorld.paperEvidence" args={[p.id]}>
                        {(rows) => <Quotes items={rows.filter((t) => p.refs.includes(t.id))} />}
                      </Block>
                    </Fold>
                  )}
                </div>
              ))}
            </div>
            {!r.items.length && <Empty>未找到符合条件的论文。</Empty>}
            <MoreResults />
          </>
        )}
      </ResultList>
    </div>
  )
}
