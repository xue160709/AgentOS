const cardEvent = 'project-home:voice-card'

type CardRequest = {
  projectId: string
  action: 'open' | 'refresh'
  slug?: string
  respond: (result: boolean | Promise<boolean>) => void
}

// The home surface is not mounted on every route. An unhandled event is a
// rejection, and refresh waits for the actual plugin result.
export async function requestTaskCard(projectId: string, action: CardRequest['action'], slug?: string): Promise<boolean> {
  let response: boolean | Promise<boolean> = false
  window.dispatchEvent(new CustomEvent<CardRequest>(cardEvent, {
    detail: { projectId, action, slug, respond: (result) => { response = result } },
  }))
  return response
}

export function listenForTaskCard(projectId: string, handle: (action: CardRequest['action'], slug?: string) => boolean | Promise<boolean>) {
  const receive = (event: Event) => {
    const { detail } = event as CustomEvent<CardRequest>
    if (detail?.projectId === projectId && typeof detail.respond === 'function') detail.respond(handle(detail.action, detail.slug))
  }
  window.addEventListener(cardEvent, receive)
  return () => window.removeEventListener(cardEvent, receive)
}
