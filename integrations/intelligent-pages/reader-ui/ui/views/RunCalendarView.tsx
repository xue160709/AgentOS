import type { ViewProps } from '../client/types'
import { Section } from '../components/Section'
import { useReaderHost } from '../../host'
import { calendar } from '../client/runs'
import { useReaderNavigation } from '../runtime/client-router'
import Dashboard from '../components/Calendar'

export const metadata = { title: '运行日历' }
export default function RunCalendarView({ searchParams }: ViewProps) {
  const { day } = searchParams || {}
  const { sourceSelector } = useReaderHost()
  const { hasOrigin, returnLabel, goBack } = useReaderNavigation()
  const days = calendar()
  return (
    <Section kind="runs">
      {hasOrigin && <div className="crumb">
        <button type="button" data-reader-back data-mm-label={returnLabel} onClick={() => goBack()}>← {returnLabel}</button>
      </div>}
      {days.length ? (
        <Dashboard days={days} selectedDay={typeof day === 'string' ? day : ''} />
      ) : (
        <>{sourceSelector}<p>该文件夹没有可用的运行统计。请选用含运行统计库的项目文件夹。</p></>
      )}
    </Section>
  )
}
