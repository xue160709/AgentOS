import type { ReactNode } from 'react'
import { IconInline } from '../icon-inline'
import type { WebsiteBindingPublic } from '../project-chat-contract'

/** Show the verified address independently of the site's self-reported name. */
export function WebsiteIdentity({ site, children }: {
  site: Pick<WebsiteBindingPublic, 'displayName' | 'origin'>
  children?: ReactNode
}) {
  return (
    <div className="website-identity">
      <IconInline name="globe" className="website-identity__icon" />
      <div className="website-identity__text">
        <strong><bdi>{site.displayName}</bdi></strong>
        <code dir="ltr">{site.origin}</code>
      </div>
      {children}
    </div>
  )
}
