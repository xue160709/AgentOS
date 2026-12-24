# 写作页

从 IntelligentOS-APP 的写作模块移植，保留 [MIT 许可](LICENSE)。入口为 [index.tsx](index.tsx)，由上级 [Kit](../kit.tsx) 挂载到当前项目内。没有单独的网页导航栏。正文操作在文稿栏，导入在资料库，刷新在“管理文件夹”中。

## 宿主接口

- 每次挂载使用 `createPageSession(dispatch)` 创建同一个 `call`，交给阅读、写作及核对原文时的内嵌阅读页。切换项目或授权后卸载组件并释放 `session.dispose()`。同一渲染进程一次只激活一个这样的根会话。
- 每次编辑和撤销都向宿主发送最新的恢复稿或清除请求。宿主负责合并尚未落盘的中间版本，并在释放前完成最后一次保存。恢复稿不会自动覆盖原文。
- 只读稿件和发生冲突的稿件可另存到“我的草稿”或已经授权的写作目录。失败后手动“重试保存”沿用原版本号，宿主仍须校验文件版本及权限。
- 选段用原始站内 URL 返回阅读页。核对时检查实际正文、标题、记录及可用版本信息。无法核对时，用户可以明确选择带“待核对”标记的摘录。该操作不登记已核对来源。未建立索引的本地原稿只保留来源链接。
- 复制、导出、外链、文件、配图和发布通过宿主执行。配图要求单一主文件夹中的可写 Markdown 文稿及可用模型。发布设置见[写作操作说明](../writing-actions/README.md)。

## 开发自检

在仓库根目录执行以下命令。

```sh
node --test integrations/intelligent-pages/writing-ui/writing/tests/*.test.mjs
node integrations/intelligent-pages/writing-ui/writing/tests/browser.mjs
```

浏览器测试可用 `CHROME_BIN` 指定 Chrome，可加 `--screenshots` 保留临时截图。测试以合成文稿和模拟宿主运行真实编辑器，覆盖宿主同一 DOM 与受限 iframe 的浅色宽屏和深色窄屏。测试不会读用户文稿、写真实剪贴板、创建实际 PDF、调用模型或对外发布。
