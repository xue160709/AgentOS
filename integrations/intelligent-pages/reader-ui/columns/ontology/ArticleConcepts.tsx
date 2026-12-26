import type { Ref } from '../world/types'
import { Block, Chips } from '../world/ui/shared'

// Only the source path and SHA-256 verified by the reading service can add a
// concept. The article title or URL alone never identifies a source version.
export function ArticleConcepts({ id }: { id: string }) {
  return (
    <Block<Ref[]> method="columnOntology.article" args={[id]} quiet>
      {(items) => items.length ? (
        <div className="ks ks-article">
          <span className="ks-meta">原文关联概念</span>
          <Chips items={items} limit={5} />
        </div>
      ) : null}
    </Block>
  )
}
