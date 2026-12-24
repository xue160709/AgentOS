// Real workspace broker and coordinator, in-memory versioned workspace and synthetic projects.
// Callers explicitly provide an offline fixture or the live restricted text adapter.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export function groupHarness(api, host, turn) {
  const dir = mkdtempSync(join(tmpdir(), 'agentos-round-'))
  let state = {
    workspaceRevision: 0,
    activeProjectId: 'a',
    activeThreadId: 'main',
    projects: ['a', 'b'].map((id) => ({ id, name: id, path: dir, createdAt: 1, updatedAt: 1 })),
    threads: [
      {
        id: 'main',
        projectId: 'a',
        title: 'Demo',
        creationSource: { kind: 'user' },
        createdAt: 1,
        updatedAt: 1,
        chatState: { model: host.anthropicModel, modelPick: host, items: [] },
      },
    ],
    sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['a', 'b'] },
    runtimeDefinitions: [],
    workspaceTabs: [],
    activeWorkspaceTabId: '',
  }
  const submissions = []
  const runner = {
    submit(payload) {
      submissions.push(payload)
      return { requestId: randomUUID() }
    },
    resetThread: async () => {},
    setRuntimeEditHook() {},
  }
  const broker = new api.ProjectChatBroker({
    store: {
      read: () => state,
      save: async (next) => {
        state = next
        await delay(1)
        return next
      },
    },
    runner,
    broadcast: () => {},
  })
  const lookup = (id = 'main') => state.threads.find((t) => t.id === id)
  const create = () =>
    new api.Collaboration({
      dir,
      workspace: () => state,
      valid: (p) => !!p?.anthropicModel && p.anthropicModel !== 'unavailable',
      turn,
      changed: () => {},
      create: (source, seeds) => broker.createDiscussionThreads(source, seeds),
      commitGroup: (c) => broker.commitGroup(c),
      detach: (id) => broker.detachThread(id),
    })
  let service = create()
  const send = (c) => service.handle({ threadId: 'main', ...c })
  const wait = async (ready, interval = 5, limit = 4000) => {
    const end = Date.now() + limit
    while (!(await ready())) {
      if (Date.now() > end) throw Error('Timed out')
      await delay(interval)
    }
  }
  const idle = (id = 'main', live = false) =>
    wait(async () => !(await send({ kind: 'get', threadId: id })).group, live ? 200 : 5, live ? 640000 : 4000)
  const group = (targets, opts = {}) => ({
    kind: 'group',
    id: randomUUID(),
    text: 'Discuss the clock.',
    members: targets,
    targets,
    host: lookup(opts.threadId)?.chatState.modelPick ?? host,
    budget: 120000,
    revisions: 1,
    ...opts,
  })
  const restart = () => {
    service.close()
    state = api.normalizeChatWorkspaceState(JSON.parse(JSON.stringify(state)))
    service = create()
  }
  const close = () => {
    service.close()
    rmSync(dir, { recursive: true, force: true })
  }
  return {
    send,
    wait,
    idle,
    group,
    restart,
    close,
    lookup,
    broker,
    submissions,
    state: () => state,
    items: (id) => lookup(id).chatState.items,
  }
}
