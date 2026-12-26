import { LibraryBody } from '../../columns/library/Reading'
import { previousDirection } from '../../columns/library/renumber'
import { ArticleConcepts } from '../../columns/ontology/ArticleConcepts'
import { StudyLinks } from '../../columns/hci/Related'
import { PitchActions } from '../../columns/pitches/PitchActions'
import { ArticleChoice } from '../../columns/research/decision-controls'
import { ArticleReview, IntoResearch, useReview } from '../../columns/review'
import { BoundSourceLinks } from './SourceView'
import { ArrowUpRight } from 'lucide-react'
import { crossLabels, href, labels, route, shortItem } from '../../shared/catalog.js'
import { reportBody, reportPending } from '../../shared/format.js'
import { detail, neighbours, sameWebpage, sourceFiles } from '../client/data'
import { readingMaterials } from '../client/research'
import type { ViewProps } from '../client/types'
import { Body, SharedWebpage } from '../components/Article'
import { ReaderTools, Save } from '../components/DeskTools'
import { LocalLink } from '../components/ListParts'
import { ReaderRail, Related, suggestions } from '../components/References'
import { Section } from '../components/Section'
import { LibraryLinks } from '../links/LibraryLinks'
import { iso } from '../model/research/records-shared'
import { useReaderNavigation } from '../runtime/client-router'
import { warmQueries, type QueryRequest } from '../runtime/client-query'
import { notFound } from '../runtime/navigation'

export default function ReadingView({ params }: ViewProps) {
  const nav = useReaderNavigation()
  const prior = previousDirection(params.id)
  const x = detail(params.id) ?? (prior && detail(prior.id))
  if (!x) notFound()
  if (x.prior) return <Section><div className="notice">这条每日追题已退出当日选读。原选题仍可查看。
    <a data-mm-label="查看原选题" href={route(x.prior.id)}>查看原选题 →</a>
    <button type="button" data-mm-label="返回选读" onClick={() => nav.goBack()}>返回选读</button>
  </div></Section>
  const { id, title, grp, kind, day } = x
  const report = kind === 'report'
  const pitch = ['topic', 'innovation', 'story', 'new', 'fresh', 'angle', 'old'].includes(kind)
  const batch: QueryRequest[] = [['data.sourceFiles', [id]], ['research.readingMaterials', [id]]]
  if (['report','fresh','story','new'].includes(kind)) batch.push(['data.sameWebpage', [{ id, kind, day }]])
  if (['report','digest','weekly'].includes(kind)) batch.push(['data.neighbours', [{ id, kind, grp, day, filename: x.filename }]])
  if (report) batch.push(['data.issueCards', [{ id, kind }]])
  if (report && grp === '情报日报') batch.push(['research.dailyEntries', [day]])
  if (['case','product','tech'].includes(kind)) batch.push(['data.citedBy', [{ id, kind, day }]])
  if (kind === 'product') batch.push(['data.mentionedLater', [{ id, kind, day }]])
  batch.push(['columnStatus.sources', [id]])
  if (pitch) batch.push(['columnPitches.item', [id]])
  warmQueries(batch)
  const review = useReview(x)
  const sources = sourceFiles(id)
  const materials = readingMaterials(id)
  const shared = sameWebpage(x)
  const [prev, next] = neighbours(x)
  const md = x.md ? reportBody(x.md) : ''
  const headings: [number, string][] = md.split('\n').flatMap((line, i) =>
    line.startsWith('## ') ? [[i+1, line.slice(3).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*\x60]/g, '')]] : [])
  const series = href('/library/report', { group: grp })
  const extra = report && <a data-mm-label="查看本栏往期" className="railJump" href={series}>查看本栏往期 →</a>
  const rail = x.links.length > 0 || headings.length > 1 || report
  const linked = suggestions(x)
  const sourceCount = new Set([...sources, ...materials.map(m => m.path)]).size
  const hasSources = materials.length > 0 || (report && sources.length > 0)
  const jumps: { key: string; label: string; mmLabel: string; to: string }[] = []
  if (report && iso(day)) {
    jumps.push(
      { key: 'selected', label: '回看当日选读', mmLabel: '回看当日选读', to: href('/', { day }) },
      { key: 'research', label: '当日研究', mmLabel: '当日研究', to: href('/research', { view: 'board', day }) },
      { key: 'methods', label: '核对交付', mmLabel: '核对本期交付', to: href('/research', { view: 'methods', day }) },
      { key: 'runs', label: '当日运行', mmLabel: '回到当日运行', to: href('/runs', { day }) },
    )
  }
  if (report && x.filename) {
    jumps.push({
      key: 'local',
      label: '本地原稿',
      mmLabel: '阅读本地原稿',
      to: href('/library/report', { view: 'local', issue: x.filename.replace(/^daily-reports\//, '') }),
    })
  }
  if (hasSources) jumps.push({ key: 'sources', label: '材料与原件 ' + sourceCount, mmLabel: '材料与原件 ' + sourceCount, to: '#sources' })
  if (x.links.length > 0 && kind !== 'weekly') jumps.push({ key: 'related', label: '关联材料 ' + x.links.length, mmLabel: '关联材料 ' + x.links.length, to: '#related' })
  if (x.materials?.length > 0) jumps.push({ key: 'history', label: '历史资料 ' + x.materials.length, mmLabel: '历史资料', to: '#history' })
  jumps.push({ key: 'review', label: '问题回查', mmLabel: '问题回查', to: '#review' })
  if (review?.participation_allowed && !review.is_private_reading) jumps.push({ key: 'participate', label: '提问与质疑', mmLabel: '提问与质疑', to: '#participate' })
  const parentKind = Object.hasOwn(labels, kind) ? kind : 'report'
  const parentLabel = labels[parentKind]
  const parentHref = parentKind === 'novelty' ? '/novelty' : '/library/' + parentKind
  const similarTerm = Array.from(title.replace(/^\d{4}-\d\d-\d\d\s*[·\-—:：/]*\s*/, '') || title).slice(0, 8).join('')
  return <Section kind={kind}>
    <div className="crumb">
      <button data-reader-back data-mm-label={nav.returnLabel || '返回日报'} type="button" onClick={() => nav.goBack()}>← {nav.returnLabel || '返回日报'}</button>
      <span>/</span>
      <a data-mm-label={parentLabel} href={parentHref}>{parentLabel}</a>
      {report && <><span>/</span><a data-mm-label={grp} href={series}>{grp}</a></>}
      <Save full item={shortItem(x)} />
    </div>
    <div className={'reading ' + (!rail ? 'solo' : '')}>
      <article className="story" data-kind={kind} id="content">
        <div className="eyebrow">{[grp || labels[kind], x.code, day].filter(Boolean).join('　/　')}</div>
        <h1>{title}</h1>
        {x.linkHash && kind !== 'archive' && <LibraryLinks key={id} target={{ space: 'read', id, title, kind, day, hash: x.linkHash }} />}
        <ArticleConcepts id={id} />
        <StudyLinks id={id} kind={kind} />
        <IntoResearch item={x} />
        {(prev || next) && <nav className="issues" aria-label="翻阅同栏往期">
          {prev && <a data-mm-label={'上一期' + prev.day} href={route(prev.id)}>← 上一期　{prev.day}</a>}
          {next && <a data-mm-label={'下一期' + next.day} href={route(next.id)}>下一期　{next.day} →</a>}
        </nav>}
        {jumps.length > 0 && <nav className="jumps" aria-label="跳到本文段落">
          {jumps.map(item => <a key={item.key} data-mm-label={item.mmLabel} href={item.to}>{item.label}</a>)}
        </nav>}
        {linked.length > 0 && <div className="handLinks">
          <section className="along" aria-label="延伸阅读">
            {linked.slice(0, 3).map(link => {
              const tip = [link.editorial || link.reason, link.title].filter(Boolean).join(' · ')
              return <a key={link.id} data-mm-label={tip} title={tip} href={route(link.id)}>
                <b>{crossLabels[link.kind] || labels[link.kind]}</b>
                <span>{link.title}</span>
                <ArrowUpRight size={14} />
              </a>
            })}
          </section>
        </div>}
        {report && reportPending(x.md || '') && <div className="notice">本期存档只有生成提示，未收录正文。
          <a data-mm-label="查看其他期次" href={series}>查看其他期次 →</a></div>}
        {['story', 'new', 'fresh'].includes(kind) && <div className="notice">自动整理的采写线索，仍需核对来源和适用范围。</div>}
        {headings.length > 1 && <details className="mobileToc">
          <summary data-mm-label={'本篇目录 ·' + headings.length + '节'}>本篇目录 · {headings.length} 节</summary>
          {headings.map(([line, heading]) => <a data-mm-label={heading} href={'#part-' + line} key={line}>{heading}</a>)}
        </details>}
        <SharedWebpage rows={shared} report={report} />
        <ReaderTools item={x} source={x.md || [title, x.lead, ...x.blocks.map(block => [block.title,block.body,block.quote].filter(Boolean).join('\n'))].filter(Boolean).join('\n\n')}>
          <LibraryBody x={x} md={md} sources={sources} shared={shared}>
            <Body x={x} md={md} sources={sources} shared={shared} />
          </LibraryBody>
        </ReaderTools>
        {pitch ? <PitchActions item={x}/> : <ArticleChoice item={x}/>}
        {hasSources && <details id="sources" className="relatedGroup">
          <summary data-mm-label="核对原件">材料与原件 · {sourceCount}</summary>
          <p className="tip">打开已登记的本地原件时，将重新核对路径和完整文件摘要。</p>
          <div className="sourceActions">{sources.map((file, index) =>
            <LocalLink key={file} id={id} n={index}>{file}</LocalLink>)}
            {materials.filter(material => !sources.includes(material.path)).map(material =>
              <span key={material.path}>{material.title || material.path}</span>)}
          </div>
        </details>}
        <Related x={x} />
        <ArticleReview item={x}><BoundSourceLinks id={id} /></ArticleReview>
        <div className="endLinks">
          <a data-mm-label="检索相近内容" href={href(parentHref, { q: similarTerm })}>检索相近内容 ↗</a>
          <a data-mm-label="回到开头" href="#content">回到开头 ↑</a>
        </div>
      </article>
      {rail && <ReaderRail x={x} headings={headings} additional={extra}/>}
    </div>
  </Section>
}
