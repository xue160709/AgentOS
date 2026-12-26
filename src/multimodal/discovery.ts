import { navigationRoutes } from './catalog-routes.mjs'
import type { VoiceContext } from './voice-session'

// Only the app's compiled routes can select executors or parameters.
export const resolveDiscoveredNavigation: NonNullable<VoiceContext['resolveNavigation']> =
  async (_text, { requestId, live }) => {
    if (live || !window.desktop?.resolveOmniNavigation) return
    const id = await window.desktop.resolveOmniNavigation(requestId)
    if (id === undefined) return
    if (id && typeof id === 'object') return { purpose: id.purpose }
    const route = navigationRoutes.find(item => item.id === id)
    if (!route) return 'blocked'
    return { actionId: route.action, params: { ...route.params } }
  }
