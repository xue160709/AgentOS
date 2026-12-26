# 开发清单
- [x] AC-1 / DI-1 自动加载和轮内刷新
- [x] AC-2 / DI-2 授权检索与来源
- [x] AC-3 / DI-3 协作与回执

## 2026-12-26 开发自检
覆盖 AC-1 至 AC-3，保留 DI-1 至 DI-3。工作树基于 8ffb04d，下列 206 项为含其他开发改动的工作区结果。
- `node_modules/.bin/tsc --noEmit --pretty false` 退出 0。
- `node --test electron/{project-chat-broker,agent-backend-routing,agent-backends-cli,collaboration,project-chat-ipc,project-chat-contract}.test.mjs` 193/193，退出 0。四后端使用模拟适配器和协议进程。
- `node --test electron/project-awareness.test.mjs electron/library-cli.test.mjs` 13/13，退出 0。合成工作区、真实临时本机套接字、模拟确认与协作回执。覆盖项目变化、隔离、拒绝、取消和排队期间撤销。
- Codex 优先使用原生工具。临时命令依赖后端允许执行本机命令。未运行真实模型、桌面确认框或独立验收，未打包发布。

## 提交前隔离复核
以 8ffb04d 为基线，仅提取项目认知、共用命令传输及打包入口。files.sha256 对应本次提交的源码与测试。未包含其他开发中的资料库、导航和 Bot 功能。
- `node_modules/.bin/tsc --noEmit --pretty false` 退出 0。
- `node --test electron/{project-awareness,project-chat-broker,agent-backend-routing,agent-backends-cli,collaboration,project-chat-ipc,project-chat-contract}.test.mjs` 182/182，退出 0。与工作区回归范围有重叠，不累加。
