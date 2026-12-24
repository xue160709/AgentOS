import type { ChatModelPick } from '../../claude-chat-types'
import { backendDisplayName, modelPickFromRow, modelRowForPick, sameModelPick } from '../../model-pick'
import type { Destination, Mode } from '../../collaboration'
import { useThreadChatSelector } from '../chat/thread-chat-state-store'
import type { ThreadMetadata, WorkspaceProject } from '../types'
import { useLabels } from './labels'
import { ModelSelect, type Catalog } from './models'
import { empty, type EditProps } from './fields'

export function DiscussionForm({
  threadId,
  projectId,
  model,
  catalog,
  editor,
  fields,
  patch,
  pending,
  projects,
  threads,
  start,
}: EditProps & {
  projectId: string
  projects: WorkspaceProject[]
  threads: ThreadMetadata[]
  start: () => Promise<void>
}) {
  const label = useLabels()
  const mode = fields.mode
  const duplicate = fields.targets.some(
    (t, i) =>
      'threadId' in t &&
      !!t.threadId &&
      fields.targets.slice(0, i).some((p) => 'threadId' in p && p.threadId === t.threadId),
  )
  const chooseMode = (mode: Mode) => {
    const targets = fields.targets.slice(0, mode === 'team' ? 3 : 1)
    if (mode === 'team' && targets.length < 2) targets.push(empty(projectId))
    patch({ mode, targets })
  }
  const block =
    duplicate ||
    fields.targets.some((d) =>
      'threadId' in d
        ? !threads.some((t) => t.id === d.threadId && t.projectId === d.projectId && !t.purpose && !t.archivedAt)
        : !d.title.trim() || !modelRowForPick(catalog?.rows ?? [], d.pick),
    )
  const buttonLabel = mode === 'mail' ? 'deliver' : mode === 'ask' ? 'authorize' : 'launch'
  return (
    <div className="discussion-form">
      <div className="discussion-modes">
        {(['mail', 'ask', 'team'] as const).map((m) => (
          <button
            data-mm-label={label(m)}
            key={m}
            data-testid={'mode-' + m}
            aria-pressed={mode === m}
            onClick={() => chooseMode(m)}
          >
            {label(m)}
          </button>
        ))}
      </div>
      <p>{label(mode + 'Note')}</p>
      <textarea
        data-mm-label={label(mode === 'mail' ? 'body' : 'goal')}
        data-mm-sensitive="true"
        maxLength={6000}
        data-testid="discussion-goal"
        ref={editor}
        placeholder={label(mode === 'mail' ? 'body' : 'goal')}
        value={fields.goal}
        onChange={(e) => patch({ goal: e.target.value })}
      />
      {fields.targets.map((d, i) => (
        <Target
          key={i}
          index={i}
          value={d}
          projects={projects}
          threads={threads}
          id={threadId}
          catalog={catalog}
          change={(v) => patch({ targets: fields.targets.map((t, j) => (i === j ? v : t)) })}
          remove={
            fields.targets.length > 2 ? () => patch({ targets: fields.targets.filter((_, j) => i !== j) }) : undefined
          }
        />
      ))}
      {duplicate && <p role="alert">{label('invalid')}</p>}
      {mode === 'team' && fields.targets.length < 3 && (
        <button data-mm-label={label('add')} onClick={() => patch({ targets: [...fields.targets, empty(projectId)] })}>
          + {label('add')}
        </button>
      )}
      {mode !== 'mail' && (
        <>
          <div className="discussion-row">
            <label>
              {label('budgetLabel')}
              <select
                data-mm-label={label('budgetLabel')}
                value={fields.budget}
                onChange={(e) => patch({ budget: +e.target.value })}
              >
                {[50000, 120000, 250000].map((n) => (
                  <option key={n} value={n}>
                    {n.toLocaleString()}
                  </option>
                ))}
              </select>
            </label>
            {mode === 'team' && (
              <label>
                {label('rounds')}
                <select
                  data-mm-label={label('rounds')}
                  value={fields.revisions}
                  onChange={(e) => patch({ revisions: +e.target.value })}
                >
                  {[0, 1, 2].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <small>{label('cap')}</small>
          <p>{label('scope')}</p>
          {model ? (
            <small>
              {label('host')} · {pickDescription(model)}
            </small>
          ) : (
            <p role="alert">{label('unavailableOwner')}</p>
          )}
        </>
      )}
      <button
        data-mm-label={label(buttonLabel)}
        data-mm-sensitive="true"
        className="discussion-main"
        data-testid="discussion-start"
        disabled={pending || block || !fields.goal.trim() || (mode !== 'mail' && !model)}
        onClick={() => void start()}
      >
        {label(buttonLabel)}
      </button>
    </div>
  )
}

function pickDescription(pick: ChatModelPick) {
  return [backendDisplayName(pick.backendId), pick.anthropicModel, pick.reasoningEffort].filter(Boolean).join(' · ')
}

function Target({
  value,
  index,
  change,
  projects,
  threads,
  id,
  catalog,
  remove,
}: {
  value: Destination
  index: number
  change: (v: Destination) => void
  projects: WorkspaceProject[]
  threads: ThreadMetadata[]
  id: string
  catalog?: Catalog
  remove?: () => void
}) {
  const label = useLabels()
  const selected = 'threadId' in value ? value.threadId : undefined
  const model = useThreadChatSelector(selected, (state) => state.modelPick, sameModelPick)
  const options = threads.filter((t) => t.projectId === value.projectId && t.id !== id && !t.archivedAt && !t.purpose)
  return (
    <fieldset className="discussion-target">
      <legend>
        {label('sources')} {index + 1}
      </legend>
      <div className="discussion-row">
        <select
          data-mm-label={label('project')}
          data-mm-sensitive="true"
          data-testid="target-project"
          aria-label={label('project')}
          value={value.projectId}
          onChange={(e) => change(empty(e.target.value))}
        >
          {projects
            .filter((p) => !p.pathMissing)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
        {remove && (
          <button data-mm-label={label('remove')} aria-label={label('remove')} onClick={remove}>
            ×
          </button>
        )}
      </div>
      <select
        data-mm-label={label('thread')}
        data-mm-sensitive="true"
        data-testid="target-thread"
        aria-label={label('thread')}
        value={'threadId' in value ? value.threadId : '__new'}
        onChange={(e) => {
          const id = e.target.value
          if (id === '__new' && catalog?.rows.length)
            change({ projectId: value.projectId, pick: modelPickFromRow(catalog.rows[0]), title: '' })
          else change({ projectId: value.projectId, threadId: id })
        }}
      >
        <option value="" disabled>
          {label('select')}
        </option>
        <option value="__new" disabled={!catalog?.rows.length}>
          + {label('newThread')}
        </option>
        {options.map((t) => (
          <option key={t.id} value={t.id}>
            {t.title}
          </option>
        ))}
      </select>
      {selected && <small data-testid="target-model">{model ? pickDescription(model) : label('unbound')}</small>}
      {'pick' in value && (
        <>
          <input
            data-mm-label={label('name')}
            data-mm-sensitive="true"
            data-testid="target-title"
            placeholder={label('name')}
            maxLength={100}
            value={value.title}
            onChange={(e) => change({ ...value, title: e.target.value })}
          />
          <ModelSelect value={value.pick} catalog={catalog} change={(pick) => change({ ...value, pick })} />
        </>
      )}
    </fieldset>
  )
}
