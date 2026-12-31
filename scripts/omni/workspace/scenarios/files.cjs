const path = require('node:path')

// Only the synthetic volume changes availability. The tree still has to request it again.
let connected = false

exports.fixture = ({ adapter, workspace, profile, load, variants }) => {
  connected = false
  const project = workspace.projects[0]
  const { projectFolderHandle } = load('src/project-folder-files.ts')
  const zh = { id: 'zh', name: '中文稿', path: project.path }
  const en = { id: 'en', name: '英文稿', path: path.join(profile, 'p1-en') }
  project.space = { folders: [zh, en], allowNewChat: true }

  const roots = new Map()
  const docs = new Map()
  function tree(folder, entries) {
    const handle = projectFolderHandle(project.id, folder.id)
    function build(items, base = '') {
      return Object.entries(items).map(([name, content]) => {
        const relativePath = base + name
        const node = { name, relativePath, path: path.join(folder.path, relativePath) }
        if (typeof content !== 'string') {
          return { ...node, type: 'directory', children: build(content, relativePath + '/') }
        }
        docs.set(node.path, {
          ok: true,
          rootPath: folder.path,
          ...node,
          kind: 'markdown',
          content,
          size: Buffer.byteLength(content),
          mimeType: 'text/markdown',
        })
        return { ...node, type: 'file' }
      })
    }
    roots.set(handle, { ok: true, rootPath: folder.path, rootName: folder.name, nodes: build(entries), truncated: false })
  }
  tree(zh, {
    印刷交付: { '折页校样.md': '# 折页校样\n三折，双面印刷。' },
    周四草稿: { '议程.md': '# 周四讨论稿\n顺序待定。' },
    周五定稿: { '议程.md': '# 周五正式议程\n九点开场，随后嘉宾致辞。' },
    '第一章.md': '# 第一章\n概览',
    '补交清单.md': '# 补交清单\n印刷校样已补齐。',
    '说明书.md': variants
      ? '# 项目说明书\n\n首次使用请先创建项目。\n\n验收标准应覆盖重启和重连。\n\n## 常见问题\n\n如何检查验收标准？'
      : '# 项目说明书\n\n首次使用请先创建项目。\n\n离线保存指内容先写入本机。\n\n' +
        '重新联网后，在同步记录中核对各版本。\n\n' +
        '## 常见问题\n\n如何检查离线保存是否完成？',
    '费用说明.md': '# 费用说明\n\n| 项目 | 含税价 |\n| --- | --- |\n| 印刷 | 120 元 |\n\n以上报价均为含税金额。',
  })
  tree(en, { '第一章.md': '# Chapter One', 'Glossary.md': '# Glossary' })
  adapter.listProjectFiles = (_, handle) => {
    const result = roots.get(handle)
    return connected && result
      ? result
      : { ok: false, rootPath: result?.rootPath || '', message: '无法读取文件树，请检查磁盘连接。' }
  }
  adapter.readProjectFile = (_, handle, file) => {
    const doc = docs.get(file)
    return connected && doc && doc.rootPath === roots.get(handle)?.rootPath
      ? doc
      : { ok: false, rootPath: '', path: file, message: '当前文件不可用。' }
  }
}

exports.run = async ({ variants, test, go, see, home, dom, until, main, setValue, value, assert }) => {
  const row = (name) => '.app-file-tree-row[title="' + name + '"]'
  const root = 'select.app-file-panel-project-name'
  const find = '.project-file-preview-find input'
  const beginFind = async (term) => {
    await go('.project-file-preview-actions button[aria-label="在文件中查找正文"]')
    await until(() => see(find), '预览正文查找框')
    await setValue(main, find, term)
  }
  const hit = (term, position, prefix) => async () =>
    (await see('.project-file-preview-text mark')) &&
    (await dom(
      (term, position, prefix) => {
        const mark = document.querySelector('.project-file-preview-text mark')
        return (
          document.querySelector('.project-file-preview-find input')?.value === term &&
          document.querySelector('.project-file-preview-find [role=status]')?.textContent === position &&
          mark.textContent === term &&
          mark.previousSibling?.textContent.endsWith(prefix) === true
        )
      },
      term,
      position,
      prefix,
    ))

  await home()
  await go('#btn-toggle-file-panel')
  await until(() => see('.app-file-panel-state[role=status]'), '模拟磁盘断开时的读取失败提示')
  assert.equal(await value(main, root), 'zh')
  connected = true
  await test('files03', row('补交清单.md'), '模拟磁盘恢复后，刷新使读取失败的文件树重新显示「补交清单.md」。')

  await test(
    'files01',
    async () => (await value(main, root)) === 'en' && (await see(row('Glossary.md'))),
    '根文件夹从中文稿切到英文稿，树中出现英文稿独有的 Glossary.md。',
  )
  await setValue(main, root, 'zh')
  await until(() => see(row('印刷交付')), '回到中文稿')
  await test('files02', row('印刷交付/折页校样.md'), '展开「印刷交付」后，其下的「折页校样.md」可见。')

  await go(row('周四草稿'))
  await go(row('周五定稿'))
  await until(() => see(row('周四草稿/议程.md')), '同名议程草稿可见')
  const final = row('周五定稿/议程.md')
  await test(
    'files04',
    async () =>
      (await see(final + '.is-selected')) &&
      (await dom(
        () =>
          document.querySelector('.project-file-preview-markdown h1')?.textContent === '周五正式议程' &&
          document.querySelector('.project-file-preview-title-text span')?.textContent === '中文稿/周五定稿/议程.md',
      )),
    '两份同名议程同时可见，选择周五定稿后，预览路径和正文标题均对应定稿。',
  )
  await go('.project-file-preview-close')

  await go(row('说明书.md'))
  await until(() => see('.project-file-preview-markdown h1'), '说明书已打开')
  const word = variants ? '验收标准' : '离线保存'
  await test('files11', hit(word, '1 / 2', '创建项目。\n\n'), '说明书正文高亮首处「' + word + '」，位置为 1 / 2。')
  await go('.project-file-preview-close')

  await go(row('费用说明.md'))
  await beginFind('含税')
  await until(hit('含税', '1 / 2', '| 项目 | '), '表头的第一处含税')
  await test(
    'files12',
    hit('含税', '2 / 2', '以上报价均为'),
    '查找词保持「含税」，高亮从表头移到报价说明，位置由 1 / 2 变为 2 / 2。',
  )
}
