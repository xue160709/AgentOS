import { href, labels, route, shortItem } from '../../shared/catalog.js'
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
  const x = detail(params.id)
  if (!x) notFound()
  const { id, title, grp, kind, day } = x
  const report = kind === 'report'
  const batch: QueryRequest[] = [['data.sourceFiles', [id]], ['research.readingMaterials', [id]]]
  if (['report','fresh','story','new'].includes(kind)) batch.push(['data.sameWebpage', [{ id, kind, day }]])
  if (['report','digest','weekly'].includes(kind)) batch.push(['data.neighbours', [{ id, kind, grp, day, filename: x.filename }]])
  if (report) batch.push(['data.issueCards', [{ id, kind }]])
  if (report && grp === '情报日报') batch.push(['research.dailyEntries', [day]])
  if (['case','product','tech'].includes(kind)) batch.push(['data.citedBy', [{ id, kind, day }]])
  if (kind === 'product') batch.push(['data.mentionedLater', [{ id, kind, day }]])
  warmQueries(batch)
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
  return <Section kind={kind}>
    <div className="crumb">
      <button data-reader-back data-mm-label={nav.returnLabel || '返回日报'} type="button" onClick={() => nav.goBack()}>← {nav.returnLabel || '返回日报'}</button>
      <span>/</span>
      <a data-mm-label="日报与周刊" href={kind === 'thread' ? '/library/thread' : '/library/report'}>{kind === 'thread' ? labels.thread : labels.report}</a>
      {report && <><span>/</span><a data-mm-label={grp} href={series}>{grp}</a></>}
      <Save full item={shortItem(x)} />
    </div>
    <div className={'reading ' + (!rail ? 'solo' : '')}>
      <article className="story" data-kind={kind} id="content">
        <div className="eyebrow">{[grp || labels[kind], x.code, day].filter(Boolean).join('　/　')}</div>
        <h1>{title}</h1>
        {kind !== 'archive' && <LibraryLinks key={id} target={{ space: 'read', id, title, kind, day, hash: x.linkHash }} />}
        {(prev || next) && <nav className="issues" aria-label="翻阅同栏往期">
          {prev && <a data-mm-label={'上一期' + prev.day} href={route(prev.id)}>← 上一期　{prev.day}</a>}
          {next && <a data-mm-label={'下一期' + next.day} href={route(next.id)}>下一期　{next.day} →</a>}
        </nav>}
        {report && (iso(day) || x.filename) && <div className="handLinks">
          {iso(day) && <>
            <a data-mm-label="核对本期交付" href={href('/research', { view:'methods', day })}>核对交付</a>
            <a data-mm-label="回到当日运行" href={href('/runs', { day })}>当日运行</a>
          </>}
          {x.filename && <a data-mm-label="阅读本地原稿" href={href('/library/report', { view:'local', issue: x.filename.replace(/^daily-reports\//, '') })}>本地原稿</a>}
        </div>}
        {linked.length > 0 && <div className="handLinks">
          {linked.map(link => <a key={link.id} data-mm-label={link.title} href={route(link.id)}>{link.title} ↗</a>)}
        </div>}
        {report && reportPending(x.md || '') && <div className="notice">本期存档只有生成提示，未收录正文。
          <a data-mm-label="查看其他期次" href={series}>查看其他期次 →</a></div>}
        {headings.length > 1 && <details className="mobileToc">
          <summary data-mm-label="本篇目录">本篇目录 · {headings.length} 节</summary>
          {headings.map(([line, heading]) => <a data-mm-label={heading} href={'#part-' + line} key={line}>{heading}</a>)}
        </details>}
        <SharedWebpage rows={shared} report={report} />
        <ReaderTools item={x} source={x.md || [title, x.lead, ...x.blocks.map(block => [block.title,block.body,block.quote].filter(Boolean).join('\n'))].filter(Boolean).join('\n\n')}>
          <Body x={x} md={md} sources={sources} shared={shared} />
        </ReaderTools>
        {(materials.length > 0 || (report && sources.length > 0)) && <details id="sources" className="relatedGroup">
          <summary data-mm-label="核对原件">材料与原件 · {new Set([...sources, ...materials.map(m => m.path)]).size}</summary>
          <div className="sourceActions">{sources.map((file, index) =>
            <LocalLink key={file} id={id} n={index}>{file}</LocalLink>)}
            {materials.filter(material => !sources.includes(material.path)).map(material =>
              <span key={material.path}>{material.title || material.path}</span>)}
          </div>
        </details>}
        <Related x={x} />
        <div className="endLinks">
          <a data-mm-label="检索相近内容" href={href('/library/report',{q:Array.from(title).slice(0,8).join('')})}>检索相近内容 ↗</a>
          <a data-mm-label="回到开头" href="#content">回到开头 ↑</a>
        </div>
      </article>
      {rail && <ReaderRail x={x} headings={headings} additional={extra}/>}
    </div>
  </Section>
}
