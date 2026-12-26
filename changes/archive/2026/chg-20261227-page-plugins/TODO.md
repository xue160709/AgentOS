# 项目页面插件 · 独立验收

## 初始项

- [x] AC-01 两个插件和 23 个栏目均可发现，未运行插件。[发现记录](evidence/plugins.json)
- [x] AC-02 任意外部目录、更新、停用、重启恢复及异常隔离。[加载](evidence/external.json) · [重启](evidence/resume.json)
- [x] AC-03 AI 开发入口生成项目内独立页面并保留旧文件。[开发窗口](evidence/create.json)
- [x] AC-04 宿主独立构建，逐栏打开，编辑后草稿恢复。[页面](evidence/plugins.json)
- [x] AC-05 旧对话、收藏、笔记、草稿和目录范围保留，引用后可回到原文。[迁移](evidence/migrate.json)
- [x] AC-06 拒绝、目录离线、损坏更新与保留旧版。[故障](evidence/external.json)

## 新发现

修正多目录时图谱来源选择，按菜单使用优先资料源。加载阶段等待页面完成后再执行内容断言。

## 证据

2026-12-27 · macOS · 独立 Electron GUI 自动化。临时验证仓库提交 `0f2b7ab73e8c934c43fbbacbf8432eaf37a08d16`，与工作仓库提交分开。[宿主文件摘要](implementation.sha256) · [插件摘要](evidence/plugins.sha256) · 两插件合并 SHA-256 `173b6ee19eb9911fd0fb23db99f254552cba38134063139ac0d1628c07846ea4`。

使用预填 npm 缓存的隔离目录执行 git archive、vite build、node seed.mjs，随后 node run.cjs <临时目录> 分别运行 external、resume、create、plugins、migrate，各退出 0。使用真实 Electron 与独立配置、合成资料、模拟目录选择和授权应答。未调用付费模型、未向外发布、未修改实际业务库。构建和测试脚本及预览截图保存在 evidence。

开发自检包括 153 项测试、Vite 生产构建、临时 ASAR 运行资源检查（未制作签名安装包）、TypeScript、Chrome 项目设置与 QuickJS 宿主、[回归](evidence/finaltest.txt)、[模板及工作区](evidence/shell.txt)、运行目录软链接边界。独立验收只覆盖上述快照。共享工作区后续出现的语音控件标注、状态回执等并行改动不在该快照内。
