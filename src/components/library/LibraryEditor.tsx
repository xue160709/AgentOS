import { useRef, useState } from 'react'
import type { LibraryApi, LibraryEdit, LibraryGroup, LibrarySnapshot, LibrarySource } from '../../library-contract'
import { CloudNote, Control, Modal, problem, scope, status, useLanguage } from './common'
import { DescriptionDraft } from './DescriptionDraft'
import { pathLines } from './model'

export type Editor =
  | { kind: 'group'; group?: LibraryGroup }
  | { kind: 'source'; source: LibrarySource }
  | { kind: 'add'; groupId?: string; paths?: string[] }
  | { kind: 'access' }

type Props = {
  api: LibraryApi
  editor: Editor
  data: LibrarySnapshot
  save: (edit: LibraryEdit) => Promise<LibrarySnapshot>
  close: (selectedGroup?: string) => void
}

function toggle(items: string[], key: string) {
  return items.includes(key) ? items.filter(id => id !== key) : [...items, key]
}

export function LibraryEditor({ api, editor, data, save, close }: Props) {
  const tr = useLanguage()
  const group = editor.kind === 'group' ? editor.group : undefined
  const source = editor.kind === 'source' ? editor.source : undefined
  const [groups, setGroups] = useState(
    source?.groupIds ?? (editor.kind === 'add' && editor.groupId ? [editor.groupId] : []),
  )
  const [groupForm, showGroupForm] = useState(editor.kind === 'group')
  const [name, setName] = useState(group?.name ?? '')
  const [description, setDescription] = useState(group?.description ?? '')
  const [access, setAccess] = useState(group?.access ?? 'manual')
  const [projects, setProjects] = useState(group?.projectIds ?? [])
  const [enabled, setEnabled] = useState(data.enabled)
  const [typed, setTyped] = useState('')
  const [picked, setPicked] = useState(editor.kind === 'add' ? (editor.paths ?? []) : [])
  const [remove, setRemove] = useState(false)
  const [newPath, setNewPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const alert = useRef<HTMLParagraphElement>(null)
  const linked = [...new Set([...picked, ...pathLines(typed)])]
  const validProjects = projects.filter(id => data.projects.some(project => project.id === id))
  const auto = data.groups.filter(g => g.access !== 'manual' && groups.includes(g.id))
  const activated = data.groups.filter(g => g.access !== 'manual')
  const maySubmit =
    remove ||
    (groupForm
      ? name.trim() && (access !== 'projects' || (validProjects.length > 0 && validProjects.length <= 256))
      : editor.kind === 'add'
        ? linked.length && linked.length <= 256
        : true)

  function cancel() {
    if (running.current) return
    setError('')
    if (remove) setRemove(false)
    else if (newPath) setNewPath('')
    else if (groupForm && editor.kind !== 'group') showGroupForm(false)
    else close()
  }

  async function run(action: () => Promise<void>) {
    if (running.current) return
    setBusy(true)
    running.current = true
    setError('')
    try {
      await action()
    } catch (e) {
      setError(problem(e, tr))
      requestAnimationFrame(() => alert.current?.scrollIntoView({ block: 'nearest' }))
    } finally {
      setBusy(false)
      running.current = false
    }
  }

  async function apply() {
    if (!maySubmit) return
    if (remove && (source || group)) {
      await save(group ? { op: 'removeGroup', id: group.id } : { op: 'remove', id: source!.id })
      close(group ? '' : undefined)
    } else if (groupForm) {
      const next = await save({
        op: 'saveGroup',
        group: {
          id: group?.id,
          name: name.trim(),
          description: description.trim(),
          access,
          projectIds: access === 'projects' ? validProjects : [],
        },
      })
      const id = group?.id ?? next.groups.find(g => !data.groups.some(old => old.id === g.id))?.id
      if (editor.kind === 'group') close(id)
      else {
        if (id) setGroups(items => [...items, id])
        setName('')
        setDescription('')
        setProjects([])
        setAccess('manual')
        showGroupForm(false)
      }
    } else {
      if (source)
        await save(
          newPath ? { op: 'relink', id: source.id, path: newPath } : { op: 'assign', id: source.id, groupIds: groups },
        )
      else if (editor.kind === 'access') await save({ op: 'enable', enabled })
      else await save({ op: 'add', paths: linked, groupIds: groups })
      close()
    }
  }

  const add = (kind: 'file' | 'folder') =>
    run(async () => {
      const paths = await api.pick(kind)
      setPicked(items => [...new Set([...items, ...paths])])
    })
  const title = remove
    ? group
      ? tr('删除分组', 'Delete group')
      : tr('移除来源', 'Remove source')
    : groupForm
      ? group
        ? tr('编辑分组', 'Edit group')
        : tr('新建分组', 'New group')
      : newPath
        ? tr('重新定位来源', 'Relink source')
        : source
          ? tr('管理来源', 'Manage source')
          : editor.kind === 'access'
            ? tr('AI 主动查阅', 'AI lookup')
            : tr('添加资料', 'Add sources')
  const primary =
    remove || newPath
      ? title
      : groupForm && !group
        ? tr('创建分组', 'Create group')
        : !groupForm && editor.kind === 'add'
          ? tr('添加', 'Add') + (linked.length ? ' (' + linked.length + ')' : '')
          : tr('保存', 'Save')

  return (
    <Modal key={title} title={title} close={cancel} busy={busy}>
      <form
        onChange={() => setError('')}
        onSubmit={e => {
          e.preventDefault()
          void run(apply)
        }}
      >
        <div className="lib-form-scroll">
          <fieldset disabled={busy} className="lib-fields">
            {remove ? (
              <>
                <b>{group?.name ?? source?.name}</b>
                <p>
                  {group
                    ? tr(
                        '该分组的主动查阅授权会一并移除，已发送给模型的内容无法撤回。来源仍保留在「全部资料」，其他分组不受影响。',
                        'This removes the group and its lookup permission. Content already sent cannot be withdrawn. Sources remain in All materials and other groups.',
                      )
                    : tr(
                        '从资料库和所有分组中移除此链接，电脑上的原文件保持不变。其他来源覆盖的文件仍可查阅。',
                        'This unlinks the source from every group without deleting local files. Documents linked through another source remain available.',
                      )}
                </p>
              </>
            ) : groupForm ? (
              <>
                <label>
                  {tr('分组名称', 'Group name')}
                  <input
                    data-mm-sensitive="true"
                    data-start=""
                    data-testid="library-input-group"
                    maxLength={80}
                    required
                    placeholder={tr('例如，交互设计研究', 'For example, Interaction design')}
                    value={name}
                    onChange={e => setName(e.target.value)}
                  />
                </label>
                <label>
                  {tr('简介', 'Description')}
                  <textarea
                    data-mm-sensitive="true"
                    data-testid="library-input-description"
                    rows={3}
                    maxLength={1000}
                    value={description}
                    onChange={e => setDescription(e.target.value)}
                    placeholder={tr(
                      '可选。说明资料主题，帮助 AI 判断何时查阅。',
                      'Optional. Describe when AI should consult this group.',
                    )}
                  />
                </label>
                {group && <DescriptionDraft api={api} groupId={group.id} apply={setDescription}
                  documents={data.documents.filter(doc => doc.groupIds.includes(group.id))}/>}
                <label>
                  {tr('允许 AI 主动查阅的范围', 'Automatic lookup')}
                  <select
                    data-mm-sensitive="true"
                    data-testid="library-select-access"
                    value={access}
                    onChange={e => setAccess(e.target.value as LibraryGroup['access'])}
                  >
                    <option value="manual">{tr('仅手动引用', 'Manual references only')}</option>
                    <option value="projects">{tr('指定项目', 'Selected projects')}</option>
                    <option value="all">{tr('所有项目', 'All projects')}</option>
                  </select>
                </label>
                {access === 'projects' && (
                  <div className="lib-options">
                    {data.projects.map(project => (
                      <label key={project.id}>
                        <input
                          type="checkbox"
                          data-testid={'library-project-' + project.id}
                          checked={projects.includes(project.id)}
                          data-mm-sensitive="true"
                          onChange={() => setProjects(ids => toggle(ids, project.id))}
                        />
                        {project.name}
                      </label>
                    ))}
                    {validProjects.length > 256 && (
                      <p>{tr('每个分组最多授权 256 个项目。', 'Select up to 256 projects per group.')}</p>
                    )}
                    {projects.length > validProjects.length && (
                      <p>
                        {tr(
                          '部分项目已移除或位置已变，保存时将移除失效授权。',
                          'Some projects have moved or were removed. Saving will drop outdated permissions.',
                        )}
                      </p>
                    )}
                    {!validProjects.length && (
                      <p>
                        {data.projects.length
                          ? tr('请至少选择一个项目。', 'Select at least one project.')
                          : tr('创建项目后可设置此范围。', 'Create a project to use this scope.')}
                      </p>
                    )}
                  </div>
                )}
                {access === 'manual' ? (
                  <>
                    <p>
                      {tr(
                        '使用 @ 或「询问 AI」时，本轮对话才能读取这组资料。同一文件也可能从其他分组获准查阅。',
                        'Use @ or Ask AI to share this group for one turn. Other groups may also grant access to the same files.',
                      )}
                    </p>
                    {group && group.access !== 'manual' && (
                      <p className="lib-note">
                        {tr(
                          '改为手动后，已发送给模型的内容无法撤回。',
                          'Switching to manual lookup cannot retract content already sent to a model.',
                        )}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <CloudNote />
                    {!data.enabled && (
                      <p>
                        {tr(
                          '主动查阅已暂停。恢复后生效。',
                          'Automatic lookup is paused. This setting takes effect when resumed.',
                        )}
                      </p>
                    )}
                  </>
                )}
              </>
            ) : newPath ? (
              <>
                <p>{tr('新位置', 'New location')}</p>
                <code>{newPath}</code>
                <p>
                  {tr(
                    '将替换原链接，保留手动分组，并从已授权主动查阅的分组移出。原文件保持不变。',
                    'The new link keeps manual groups only. Automatic groups are removed. The original file stays in place.',
                  )}
                </p>
              </>
            ) : editor.kind === 'access' ? (
              <>
                <label className="lib-inline">
                  <input
                    type="checkbox"
                    data-start=""
                    data-mm-sensitive="true"
                    data-testid="library-input-enabled"
                    checked={enabled}
                    onChange={e => setEnabled(e.target.checked)}
                  />
                  {tr('允许 AI 主动查阅已授权分组', 'Allow automatic lookup of authorized groups')}
                </label>
                <p>
                  {tr(
                    '暂停后仍可手动 @ 引用，已发送给模型的内容无法撤回。',
                    'Manual @ references remain available while paused. Content already sent to a model cannot be withdrawn.',
                  )}
                </p>
                {activated.length ? (
                  <div className="lib-options">
                    {activated.map(g => (
                      <div className="lib-summary" key={g.id}>
                        <span>{g.name}</span>
                        <small>{scope(g, tr)}</small>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p>
                    {tr(
                      '还没有授权分组。编辑分组可指定项目。',
                      'No groups are authorized yet. Edit a group to select projects.',
                    )}
                  </p>
                )}
                {enabled && <CloudNote />}
              </>
            ) : (
              <>
                {source ? (
                  <>
                    <b>{source.name}</b>
                    <code>{source.path}</code>
                    {source.kind === 'folder' && (
                      <p>
                        {tr(
                          '分组设置适用于整个文件夹，包括将来新增的支持文件。',
                          'Group changes apply to the entire folder, including future supported files.',
                        )}
                      </p>
                    )}
                    {source.status !== 'ready' && (
                      <p className="lib-note">
                        {status(source, tr)} · {tr('请确认位置和读取权限。', 'Check the location and permissions.')}
                      </p>
                    )}
                    <div className="lib-buttons">
                      <Control
                        data-mm-label={tr('在文件管理器中显示', 'Show in file manager')}
                        icon="folder"
                        onClick={() => run(() => api.reveal(source.id))}
                      >
                        {tr('显示原位置', 'Show location')}
                      </Control>
                      <Control
                        data-mm-label={tr('重新定位', 'Relink')}
                        icon="link"
                        data-testid="library-btn-relink"
                        onClick={() =>
                          run(async () => {
                            const [replacement] = await api.pick(source.kind, true)
                            if (replacement) setNewPath(replacement)
                          })
                        }
                      >
                        {tr('重新定位', 'Relink')}
                      </Control>
                    </div>
                  </>
                ) : (
                  <>
                    <p>
                      {tr(
                        '原文件留在原处，本机建立搜索索引。文件夹会包含后来新增的支持文件，移除链接保留原件。',
                        'Files are indexed locally and stay in place. Linked folders include future supported files. Unlinking keeps the originals.',
                      )}
                    </p>
                    <div className="lib-buttons">
                      <Control
                        data-testid="library-btn-files"
                        data-start=""
                        icon="files"
                        data-mm-label={tr('选择文件', 'Choose files')}
                        onClick={() => add('file')}
                      >
                        {tr('选择文件', 'Choose files')}
                      </Control>
                      <Control
                        data-testid="library-btn-folders"
                        icon="folder"
                        data-mm-label={tr('选择文件夹', 'Choose folders')}
                        onClick={() => add('folder')}
                      >
                        {tr('选择文件夹', 'Choose folders')}
                      </Control>
                    </div>
                    {picked.length > 0 && (
                      <div className="lib-options">
                        {picked.map(path => (
                          <div key={path} className="lib-summary">
                            <code>{path}</code>
                            <Control
                              icon="x"
                              data-mm-label={tr('取消选择', 'Unselect')}
                              onClick={() => setPicked(paths => paths.filter(item => item !== path))}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                    <label>
                      {tr('或粘贴本地路径，每行一个', 'Or paste local paths, one per line')}
                      <textarea
                        data-testid="library-input-path"
                        data-mm-sensitive="true"
                        className="lib-path"
                        rows={2}
                        value={typed}
                        onChange={e => setTyped(e.target.value)}
                      />
                    </label>
                    <p>
                      {linked.length > 256
                        ? tr('一次最多添加 256 个来源。', 'Add up to 256 sources at once.')
                        : tr(
                            '支持 Markdown、TXT、CSV 等文本（4 MiB）、PDF（64 MiB）及 PNG、JPEG、GIF、WebP（预览 10 MiB，发送给 AI 每张 5 MiB）。图片按文件名检索。',
                            'Text up to 4 MiB (Markdown, TXT, CSV), PDF up to 64 MiB. PNG, JPEG, GIF and WebP are searchable by name. Preview up to 10 MiB and send up to 5 MiB per image to AI.',
                          )}
                    </p>
                  </>
                )}
                <div className="lib-summary">
                  <b>{tr('加入分组', 'Groups')}</b>
                  <Control
                    data-testid="library-btn-add-group"
                    icon="plus"
                    variant="plain"
                    data-mm-label={tr('新建分组', 'New group')}
                    onClick={() => {
                      setError('')
                      showGroupForm(true)
                    }}
                  >
                    {tr('新建分组', 'New group')}
                  </Control>
                </div>
                {data.groups.length > 0 && (
                  <div className="lib-options">
                    {data.groups.map(item => (
                      <label key={item.id}>
                        <input
                          type="checkbox"
                          data-mm-sensitive="true"
                          data-testid={'library-membership-' + item.id}
                          checked={groups.includes(item.id)}
                          onChange={() => setGroups(items => toggle(items, item.id))}
                        />
                        <span>{item.name}</span>
                        <small>{scope(item, tr)}</small>
                      </label>
                    ))}
                  </div>
                )}
                {auto.length ? (
                  <>
                    <CloudNote />
                    {!data.enabled && <p>{tr('恢复主动查阅后生效。', 'Takes effect when lookup resumes.')}</p>}
                  </>
                ) : (
                  <p>
                    {tr(
                      '未分组的来源只能手动引用。相同资料也可能通过其他链接获得授权。',
                      'Ungrouped sources require manual references. Other links may grant access to the same documents.',
                    )}
                  </p>
                )}
              </>
            )}
            {error && (
              <p ref={alert} className="lib-error" role="alert">
                {error}
              </p>
            )}
          </fieldset>
        </div>
        <footer>
          {!newPath && !remove && (group || (source && !groupForm)) && (
            <Control
              variant="plain"
              icon="trash"
              className="lib-delete"
              data-testid="library-btn-remove"
              disabled={busy}
              data-mm-label={group ? tr('删除分组', 'Delete group') : tr('移除来源', 'Remove source')}
              onClick={() => {
                setError('')
                setRemove(true)
              }}
            >
              {group ? tr('删除分组', 'Delete group') : tr('移除来源', 'Remove source')}
            </Control>
          )}
          <Control data-mm-label={tr('取消', 'Cancel')} disabled={busy} onClick={cancel}>
            {tr('取消', 'Cancel')}
          </Control>
          <Control
            data-mm-label={primary}
            type="submit"
            variant={remove ? 'danger' : 'primary'}
            disabled={busy || !maySubmit}
            data-testid="library-btn-save"
          >
            {busy ? tr('处理中…', 'Working…') : primary}
          </Control>
        </footer>
      </form>
    </Modal>
  )
}
