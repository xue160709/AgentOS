// This module is packaged by the host and resolved against the app's own React.
import { useEffect, useState } from 'react'
import { agent, project } from '@agentos/sdk'
import { ChatPanelView } from '../../../src/project-app/ChatPanel'

export function ChatPanel(props) {
  const [locale, setLocale] = useState()
  useEffect(() => {
    let live = true
    project.get().then(info => { if (live) setLocale(info.locale) }, () => {})
    return () => { live = false }
  }, [])
  return <ChatPanelView {...props} agent={agent} locale={locale} />
}
