import { useReaderHost } from '../../host'
import { Refresh, usePage, useSectionLinks } from '../world/ui/shared'
import { hciUrl, hciNeedsUrl } from './routes'

const tabs: [string, string, string][] = [
  ['', '探索', hciUrl()],
  ['papers', '论文', hciUrl({ tab: 'papers' })],
  ['people', '学者与机构', hciUrl({ tab: 'people' })],
  ['needs', '痛点与需求', hciNeedsUrl()],
]

export function HciNavigation({ active }: { active: string }) {
  const { sourceSelector } = useReaderHost()
  const { hasOrigin, goBack, returnLabel } = usePage()
  const tabLink = useSectionLinks('hci', active)
  return (
    <nav className="localNav" aria-label="HCI 栏目">
      {hasOrigin && (
        <button type="button" data-reader-back data-mm-label={returnLabel || '返回上页'} onClick={() => goBack()}>
          ← {returnLabel || '返回上页'}
        </button>
      )}
      {tabs.map(([id, label, initial]) => (
        <a
          key={id}
          data-mm-label={label}
          href={tabLink(id, initial)}
          aria-current={id === active ? 'page' : undefined}
        >
          {label}
        </a>
      ))}
      {sourceSelector}
      <Refresh />
    </nav>
  )
}
