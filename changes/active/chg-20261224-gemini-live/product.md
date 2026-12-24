---
change_id: chg-20261224-gemini-live
revision: 1
change_type: product
status: implementing
aligned_at: 2026-12-24T17:03:50+08:00
confirmation_source: 用户要求在当前 AgentOS 项目完成 Gemini Live 小窗口开发，并在全局设置提供 API Key 入口
verify_policy: blocking
---
# 在命令窗口与 Gemini Live 对话

用户能在全局设置管理个人密钥，按快捷键打开命令窗口后主动开始、打断、静音和结束实时通话。保留已有本机听写、聊天和命令。通过当前项目已选 Agent 运行用户核对过的任务。通话可以独立于任务结束。

本次实施选择：每次通话单独授权项目上下文，分享对话片段前展示具体内容。断线采取显式重试，避免重复派发。详见 [场景](ExampleMapping.md)。
