import { useReaderNavigation } from '../../ui/runtime/client-router'
import { readQuery } from '../../ui/runtime/client-query'
import { useReaderHost } from '../../host'

export function query<T>(method: string, args: unknown[] = []) {
  return readQuery<T>('columnResearch.' + method, args)
}

export function usePage() {
  const { sourceSelector } = useReaderHost()
  const { push, goBack, hasOrigin } = useReaderNavigation()
  return { sourceSelector, push, back: goBack, hasOrigin }
}
