// Shared by the project picker, the local generator and the host's trusted-entry check.
export const pages = [
  { slug: 'today', name: '今天', library: 'agent', initialUrl: '/today' },
  { slug: 'reports', name: '日报', library: 'agent' },
  { slug: 'quote', name: '金句', library: 'agent', initialUrl: '/library/quote' },
  { slug: 'research', name: '研究', library: 'agent', initialUrl: '/research' },
  { slug: 'attention', name: '关注', library: 'agent', initialUrl: '/attention' },
  { slug: 'novelty', name: '发现', library: 'agent', initialUrl: '/novelty' },
  { slug: 'trend', name: '趋势', library: 'agent', initialUrl: '/library/trend' },
  { slug: 'worldstate', name: '世界状态', library: 'knowledge', initialUrl: '/worldState' },
  { slug: 'future', name: '未来', library: 'agent', initialUrl: '/library/future' },
  { slug: 'need', name: '痛点库', library: 'agent', initialUrl: '/library/need' },
  { slug: 'opportunity', name: '机会', library: 'agent', initialUrl: '/library/opportunity' },
  { slug: 'ontology', name: '本体', library: 'knowledge', initialUrl: '/Ontology' },
  { slug: 'hci', name: 'HCI', library: 'hci', initialUrl: '/hci' },
  { slug: 'pitches', name: '选题', library: 'agent', initialUrl: '/pitches' },
  { slug: 'calendar', name: '运行日历', library: 'agent' },
  { slug: 'note', name: '读书笔记', library: 'agent', initialUrl: '/library/note' },
  { slug: 'desk', name: '书桌', library: 'agent', initialUrl: '/desk' },
  { slug: 'decisions', name: '我的判断', library: 'agent', initialUrl: '/decisions' },
  { slug: 'followers', name: '粉丝看板', library: 'agent', initialUrl: '/followers' },
  { slug: 'people', name: '人物', library: 'agent', initialUrl: '/people' },
  { slug: 'deep', name: '深读原文库', library: 'agent', initialUrl: '/deep' },
  { slug: 'monthly', name: '月度分析', library: 'agent', initialUrl: '/monthly' },
  { slug: 'inspiration', name: '创意库', library: 'agent', initialUrl: '/library/inspiration' },
  { slug: 'writing', name: '写作', library: 'agent' },
]

export function nativeEntry(slug) {
  const page = pages.find(item => item.slug === slug)
  if (!page) throw Error('未登记的项目入口')
  const component = slug === 'writing' ? 'Writing' : 'Reader'
  const module = page.initialUrl ? '"@agentos/ui";' : "'@agentos/ui'"
  const props = component === 'Writing' ? '' : page.initialUrl
    ? ' page="reports" initialUrl=' + JSON.stringify(page.initialUrl) : ' page="' + slug + '"'
  return 'import { ' + component + ' } from ' + module + '\n\nexport default function App() {\n  return <' +
    component + props + ' />' + (page.initialUrl ? ';' : '') + '\n}\n'
}

// The installer and the compiler use exactly the same two-file snapshot.
// Keep manifest bytes here as even a formatting edit needs the normal compiler.
export function nativeFiles(slug) {
  const page = pages.find(item => item.slug === slug)
  if (!page) throw Error('未登记的项目入口')
  const manifest = {
    id: 'intelligent.' + slug, name: page.name, api: 1, version: '1.0.0',
    permissions: slug === 'writing' ? ['reading', 'writing'] : ['reading'],
  }
  return { 'agentos.json': JSON.stringify(manifest, null, 2) + '\n', 'client/App.tsx': nativeEntry(slug) }
}
