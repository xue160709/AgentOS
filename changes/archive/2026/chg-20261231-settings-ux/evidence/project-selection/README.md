# 在设置里新增项目

## 为什么会在选择目录后仍看到空页

首版界面验收后补测。在两个空页分别点「新增项目」，选已有临时目录「读书会」。当父目录包含 `CodeX-UI-Template` 时，工作区快照已经有新项目，设置却提示保存失败。这时返回重试解决不了问题。

第一次发布旧示例的提交 `b06c3ad` 与移除示例前的 `ffb3147^` 都在 `src/chat-workspace-persistence.ts` 中使用固定 ID `project-codex-ui-template`。旧的 `src/project-path.ts` 还会检查整个文件路径是否包含模板名。桌面端会在写入后读取工作区，过滤旧示例。此时新项目被过滤，`workspaceCommandApplied` 读不到刚创建的 ID，界面只能显示通用保存错误。

`51f03ae` 只按已知的旧示例 ID 清理它和所属对话。手动添加同名项目、子目录或名字只包含这段文字的项目，不会因此被当成示例。没有改动工作区文件格式和项目授权，没有主动改写已有资料。此前已从文件中消失的记录不会由本改动自动恢复。

## 桌面对照

应用从无项目状态进入全局设置。目录选择器第一次返回取消，第二次返回真实存在的临时目录。每次运行都用新的本机资料目录。项目创建、存储、重新读取和页面跳转均通过实际桌面应用完成。

| 入口 | 初次补测 · 旧规则 `01bf8d8` | 对照 · 同版本的普通绝对路径 | 修复后 · 模板子目录 `51f03ae` |
| --- | --- | --- | --- |
| 项目助手 | [误报失败](issue-agent.png) | [选取成功](ordinary-agent.png) · [分类](ordinary-agent.json) | [取消](cancel-agent.png) · [选取成功](returned-agent.png) · [分类](result-agent.json) · [读回](disk-agent.json) |
| 工具连接 | [误报失败](issue-mcp.png) | [选取成功](ordinary-mcp.png) · [分类](ordinary-mcp.json) | [取消](cancel-mcp.png) · [选取成功](returned-mcp.png) · [分类](result-mcp.json) · [读回](disk-mcp.json) |

“分类”包含自动检查时的路由及前 145 个字符，完整内容见对应截图。“读回”是对本轮合成数据的本地检查摘要。

## 回归依据

- 在初次固定版本上仅加入两条测试。[两条均复现](../path-before.log)。修复后[两条通过](../path-after.log)，保留自建项目、子目录、同名路径、Windows 风格路径、个人空间和关联对话，同时验证已迁移的旧示例不会重现。
- 从仓库根目录运行 `node --test electron/settings-project-path.test.mjs`。涉及存储的回归见 [工作区测试](../workspace.log)。
- [第二轮独立验收](../independent/verdict.md) 还检查了应用内重开和渲染器重载。未使用真实文件选取窗口或真实用户目录。
