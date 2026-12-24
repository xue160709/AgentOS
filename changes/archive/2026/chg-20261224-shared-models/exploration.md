# 探索记录

## 1 目标
手里的同一份 API Key 可用于不同工具。
## 2 依据
用户要求保留内置模型，第一批仅 CC、Codex、DSH。
## 3 范围
既有全局设置、模型菜单、项目和 Skill。
## 4 问题
原有 CLI 仅使用模型名，发送预检还要求厂商 ID 等于工具 ID。
## 5 用户证据
本次对话确认新手流程，未进行真人可用性测试。
## 6 方案
沿用应用设置列表、原生对话框和聊天菜单，按账号配置，按兼容关系展示。选择器保留账号名区分同名模型。
## 7 交互风险
验证中取消、密钥替换、删除正在使用的绑定、同名模型切换均须检查。

## 8 接口依据

- DeepSeek 官方公开 [Messages](https://api-docs.deepseek.com/guides/anthropic_api/) 和 [Responses](https://api-docs.deepseek.com/guides/responses_api/) 两个入口。预设按[官方型号](https://api-docs.deepseek.com/quick_start/pricing/)填写，用户实际可用范围由逐个型号的短请求决定。
- OpenRouter 有 [Claude Code](https://openrouter.ai/docs/cookbook/coding-agents/claude-code-integration) 和 [Codex](https://openrouter.ai/blog/tutorials/codex-cli-openrouter/) 的接入说明。双接口独立验证，保留部分成功的型号。
- 本机 agy 1.6.3 的帮助提供模型选择和 Google 登录，ACP 帮助的 cloud_code_endpoint 指向 CCPA。未找到与这三种接口等价的个人密钥参数，保留原有 Antigravity 使用方式。这里仅描述本机版本。
