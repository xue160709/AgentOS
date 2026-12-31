const requests = []
const names = ['示例数据.json', '封面终稿.png']
exports.fixture = ({ ipcMain, adapter, workspace }) => {
  const rootPath = workspace.projects[0].path
  const nodes = names.map((name) => ({ name, type: 'file', relativePath: name, path: rootPath + '/' + name }))
  adapter.listProjectFiles = () => ({ ok: true, rootPath, rootName: '项目甲', nodes, truncated: false })
  adapter.readProjectFile = (_, _root, file) => {
    const item = nodes.find((n) => n.path === file)
    if (!item) return { ok: false, message: '请选择一个合成文件' }
    const data =
      item.name === names[0]
        ? { kind: 'text', content: '{"example": 128}', mimeType: 'application/json' }
        : {
            kind: 'image',
            mimeType: 'image/png',
            dataUrl:
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          }
    return { ok: true, rootPath, ...item, ...data, size: 116 }
  }
  ipcMain.handle('side:file-action', (_, p, target, action) => {
    requests.push({ p, target, action })
    return true
  })
}
exports.run = async ({ go, test, see, until, home, ctx }) => {
  await home()
  await go('#btn-toggle-file-panel')
  for (let j = 0; j < 2; j++) {
    const name = names[j],
      action = j ? 'reveal' : 'copy'
    const button = '.project-file-preview-header [data-file-action=' + action + ']'
    await go('.app-file-tree-row[title="' + name + '"]')
    await until(() => see(button), 'preview for ' + name, 3000)
    await test(
      j ? 'files06' : 'files05',
      async () =>
        requests.length === j + 1 &&
        requests[j].action === action &&
        requests[j].target.source === ctx.getWorkspace().projects[0].path + '/' + name,
      j
        ? '预览封面终稿.png 时，定位请求指向这张图。文件管理器由模拟服务替代。'
        : '确认复制文件路径，模拟服务收到当前示例数据.json 的完整路径。未写系统剪贴板。',
    )
    await go('.project-file-preview-close')
  }
}
