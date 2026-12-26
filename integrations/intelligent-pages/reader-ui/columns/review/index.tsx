import type { ReactNode } from 'react'
import { BookOpen } from 'lucide-react'
import { href, route } from '../../shared/catalog.js'
import type { Article, Attributes } from '../../ui/client/types'
import { readQuery, ReaderUnavailableError } from '../../ui/runtime/client-query'
import { ParticipationPanel } from '../research/participation'
import { QuestionReview } from './question-review'
import './review.css'

const mapKinds = new Set(['topic','need','voice','tech','product','future','case','opinion','interview','thread',
  'trend','judgment','fresh','pulse','new','report','review'])

// The same query key is shared by the links below the title and the full review.
export function useReview(item: Article) {
  try {
    return readQuery<Attributes | null>('columnReview.inspect',[item.id, item.linkHash ?? null])
  } catch (error) {
    if (!(error instanceof Error) || error instanceof ReaderUnavailableError) throw error
    return null
  }
}

export function IntoResearch({ item }: { item: Article }) {
  const review = useReview(item)
  if (!review || review.is_private_reading || review.reader_id !== item.id) return null
  const { reader_id:id, kind, day, direct, anchored, selections } = review
  const links: [string, string][] = []
  for (const story of selections) links.push([href('/today',{day:story.day,story:story.id}), '选读 · ' + story.title])
  if (anchored) links.push([href('/research/judgment-' + anchored.id, {v:anchored.version}), '同源判断 · ' + anchored.title])
  if (direct) links.push(['/research/judgment-' + direct, kind === 'review' ? '最新判断与版本' : '判断版本和反证'])
  if (kind === 'future' && /^future-\d{2,}$/.test(id))
    links.push([href('/research',{view:'changes',direction:id}), '方向下的判断与研究'])
  if (kind === 'report' && day)
    links.push([href('/research',{view:'questions',from:day}),'当天登记的问题'], [href('/today',{day}),'回看当日选读'])
  if (mapKinds.has(kind)) links.push([href('/research',{view:'map',item:id}),'在研究中查看关联地图'])
  if (!links.length) return null
  return (
    <nav aria-label="沿研究继续" className="article-research-links">
      <BookOpen size={16} aria-hidden="true" />
      {links.map(([to,label]) => <a key={to} href={to}>{label} ↗</a>)}
    </nav>
  )
}

export function ArticleReview({ item, children }: { item: Article; children?: ReactNode }) {
  const review = useReview(item)
  if (!review || (!review.is_private_reading && review.reader_id !== item.id)) return (
    <div id="review" className="article-review">
      <p className="reviewMissing" role="status">暂时无法核对当前阅读版本，请刷新后重试。</p>
    </div>
  )
  return (
    <>
      <div id="review" className="article-review">
        <QuestionReview review={review} relations={review.relation_groups || {}} />
        {!review.is_private_reading && children}
      </div>
      {!review.is_private_reading && review.participation_allowed && (
        <ParticipationPanel readerId={item.id} title={item.title} href={route(item.id)} initialState={review}
          linkedJudgments={review.summary.judgment_versions} />
      )}
    </>
  )
}
