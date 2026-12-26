import { useEffect } from 'react'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { Section } from '../../ui/components/Section'
import Board from './board'
import Choices from './choices'
import Today from './today'
import './board.css'
import './choices.css'

function TodayGroup({group}: {group:string}) {
  const {replace} = useReaderNavigation()
  const target = '/library/topic?group=' + encodeURIComponent(group.slice(0,200))
  useEffect(() => { replace(target) },[replace,target])
  return <Section compact><a href={target}>查看此组选题 ↗</a></Section>
}

export default function ResearchColumn({ url }: { url: URL }) {
  if (url.pathname.startsWith('/today')) {
    const group = url.searchParams.get('group')?.trim()
    return group ? <TodayGroup group={group}/> : <Today url={url}/>
  }
  return <Section compact>{url.pathname.startsWith('/decisions')
    ? <Choices url={url} />
    : <Board url={url} />}</Section>
}
