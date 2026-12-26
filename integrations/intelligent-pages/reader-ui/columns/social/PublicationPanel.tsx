import { useState } from 'react'
import { writingURL } from '../../../writing-ui/writing/routes'
import { useResolved } from '../../../writing-ui/agentos/ui/links/client'
import { channelName, dayDelta, validPublicationDay } from '../../../writing-ui/agentos/ui/links/feedback'
import { pinKey, type Publication } from '../../../writing-ui/agentos/ui/links/types'
import { RecordLabel, Retry, ShelfWarning } from '../../ui/links/LibraryLinks'
import { ALL_PLATFORM_IDS } from './platforms'
import type { FollowersData, PlatformId } from './types'

export function publishedRows(posts: Publication[], selected: readonly PlatformId[], focus: string, day: string) {
  // 直达文章时严格按发布编号匹配。官网也可回查，仅六个平台计算净增。
  return posts.filter(post => post?.state === 'published' && !!post.id && typeof post.doc?.id === 'string' &&
    !!post.doc.id && typeof post.doc.name === 'string' && Array.isArray(post.sources) &&
    validPublicationDay(post.day) && (focus ? post.id === focus :
      (!day || post.day === day) && (selected.length === ALL_PLATFORM_IDS.length || selected.some(id=>post.platform === id))))
    .sort((a,b)=>b.day.localeCompare(a.day))
}

function PostSources({post}: {post:Publication}) {
  const {result,failed,retry} = useResolved(post.sources)
  return <div className="lk-group">
    {failed && <Retry retry={retry}/>}
    {post.sources.map((pin,i)=><RecordLabel key={pinKey(pin)} pin={pin} current={result?.[i]}/>)}
  </div>
}

function Post({post,data,focused}: {post:Publication;data:FollowersData;focused:boolean}) {
  const [open,show] = useState(focused)
  const delta = dayDelta(data,post)
  return <article className="ag-social-fl__post" data-post={post.id}>
    <div className="lk-row">
      <div className="lk-label">
        <small>{post.day} · {channelName(post.platform)} {post.account}</small>
        <a href={writingURL(post.doc.id)} data-mm-label={'打开当前稿 '+post.doc.name}>{post.doc.name} · 打开当前稿 ↗</a>
        {focused && <a href={writingURL(post.doc.id) + '&post=' + encodeURIComponent(post.id)} data-mm-label="返回这次发布">
          返回这次发布 ↗
        </a>}
        <small>阅读或播放 {post.views ?? '—'}　互动 {post.interactions ?? '—'}
          {post.platform!=='website' && '　平台当日净增 ' + (delta==null ? '—' : (delta>0?'+':'')+delta)}
        </small>
      </div>
      {post.sources.length>0 && <button type="button" aria-expanded={open} onClick={()=>show(!open)}>
        {open?'收起来源':'选题与来源 · '+post.sources.length}</button>}
    </div>
    {open && !!post.sources.length && <PostSources post={post}/>}
  </article>
}

export function PublicationPanel({rows,data,focus,day,reset}: {
  rows:Publication[];data:FollowersData;focus:string;day:string;reset:()=>void
}) {
  const [limit, more] = useState(10)
  return <section className="ag-social-fl__panel lk" id="publication-log" aria-label="发布与反馈">
    <div className="ag-social-fl__panel-header">
      <h2 className="ag-social-fl__panel-title">{!focus && day && day+' · '}发布与反馈 · {rows.length}</h2>
      {(day || focus) && <button type="button" className="ag-social-fl__btn" onClick={reset}>查看全部发布</button>}
    </div>
    <ShelfWarning/>
    {!rows.length && <p>{focus?'这条发布记录已移除或暂不可用。':day?'当天没有符合筛选条件的发布记录。':
      '暂无符合条件的发布记录。可在写作的「发布与反馈」里登记文章、日期和平台。'}</p>}
    {rows.slice(0,limit).map(post=><Post key={post.id} post={post} data={data} focused={focus===post.id}/>)}
    {rows.length>limit && <button type="button" onClick={()=>more(limit+10)}>再看 10 条</button>}
    {!!rows.length && <small>净增取同一平台相邻两天的粉丝总数之差，缺数留空。同日多篇共用这一数值，不能据此将变化归因于某篇文章。</small>}
  </section>
}
