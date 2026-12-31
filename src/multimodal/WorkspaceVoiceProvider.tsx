import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useInteractionActions } from '@xue160709/omni-ui-react'
import type { DomainActionSpec } from '@xue160709/omni-ui-core'
import { useI18n } from '../i18n/i18n'
import { WorkspaceBindings } from './workspace-bindings'
import { workspaceCommands, type WorkspaceOp } from './workspace-commands'
import { activeModal, WorkspaceContext } from './workspace-voice'

function WorkspaceActions({ store }: { store: WorkspaceBindings }) {
  const { t, locale } = useI18n()
  const signature = useSyncExternalStore(store.subscribe, store.snapshot)
  const actions = useMemo(() => {
    const actions: Record<string, DomainActionSpec> = {}
    for (const op of signature.split(',').filter(Boolean) as WorkspaceOp[]) {
      const phrase = workspaceCommands[op]
      actions['workspace.' + op] = {
        title: phrase[locale], attachTo: { role: 'page' }, executeScope: 'page',
        voiceCallable: true, modelCallable: false, stalePolicy: { mode: 'strict' },
        // A modal has its own owner. The registry rejects every other owner
        // before staging a confirmation and again immediately before execution.
        allowWhenModalOpen: true, risk: phrase.confirm ? 'medium' : 'low',
        confirmation: { required: phrase.confirm, expiresInMs: 30_000 },
        paramsSchema: { safeParse(input) {
          return input && typeof input === 'object' && Object.keys(input).length === 1 &&
            'token' in input && typeof input.token === 'string' && input.token.length === 36
            ? { success: true, data: { token: input.token } }
            : { success: false, error: 'Expected a local workspace reference.' }
        } },
        execute: (payload, context) => store.execute(op, payload.token, context, locale, t),
      }
    }
    return actions
  }, [store, signature, locale, t])
  useInteractionActions({ namespace: 'workspace', actions })
  return null
}

export function WorkspaceVoiceProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => new WorkspaceBindings(activeModal))
  return <WorkspaceContext.Provider value={store}>
    <WorkspaceActions store={store} />
    {children}
  </WorkspaceContext.Provider>
}
