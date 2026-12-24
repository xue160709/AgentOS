# 模型设置技术说明

## 职责与入口

| 位置 | 职责 |
| --- | --- |
| [工具页](../../src/components/setting/AgentBackendsSettingsPage.tsx)、[账号列表](../../src/components/setting/ClaudeAgentSettingsPage.tsx)、[账号表单](../../src/components/setting/ModelAccountForm.tsx) | 工具开关、旧账号兼容、添加与编辑流程。用户确认提交时重新读取最新列表，按账号 ID 合并 |
| [预设](../../src/model-provider-presets.json)、[共享规则](../../src/shared-models.ts)、[模型选择](../../src/model-pick.ts) | 预设填充、协议和型号校验、兼容性、来源、候选及图片能力 |
| [连接验证](../../electron/model-connection.ts)、[配置仓库](../../electron/claude-agent-settings.ts) | 查询已知目录、逐型号验证、取消、凭据绑定、持久化及运行时解析 |
| [主进程](../../electron/main.ts)、[预加载桥](../../electron/preload.ts) | 保护设置操作、读取绑定影响、通知模型目录更新。项目及 Runtime 窗口只使用筛选后的目录 |
| [发送检查](../../electron/chat-preflight.ts)、[模型传输](../../electron/agent-backends/model-transport.ts) | 复核绑定，按当前请求创建本地转发，离开作用域时关闭 |
| [Claude Code](../../electron/agent-backends/claude-code/adapter.ts)、[Codex](../../electron/agent-backends/codex/adapter.ts)、[DeepSeek Harness](../../electron/agent-backends/deepseek-harness/adapter.ts) | 将所选型号、接口和会话交给相应工具。工具自带账号继续使用原生路径 |

## 选择与持久化

- `ChatModelPick` 延用 `backendId`、`providerId` 和 `anthropicModel`。旧记录省略工具时按 Claude Code 解析。CLI 的自带模型沿用工具 ID，Claude Code 自带项使用 `@claude-code`。全局默认标识 `@tool-default` 表示没有选择需要自动使用的个人账号。
- 账号保存已勾选的 `sharedModels` 和通过验证但未选中的 `unselectedModels`。每个型号保留通过的协议及图片开关。没有共享目录的旧账号仍按 Claude 主型号和档位读取。空共享目录不会退回旧档位。
- 设置仓库将文件写入应用 userData 下的 claude-agent-settings.json。系统安全存储通过 Electron safeStorage 注入。凭据密文绑定账号 ID、认证方式、协议和完整服务地址，临时文件以 0600 权限创建后原子替换。旧明文配置在下一次保存时迁移。安全存储不可用或原密文不可读时禁止不安全覆盖。
- 设置快照清空密钥字段，仅带已保存标志。主进程以相同目标校验保存和连接测试，地址兼容字段也参与校验。新增接口需要重新输入密钥。项目和 Runtime 目录移除私有地址及未勾选型号。MCP、WebSearch 凭据按各自设置独立处理。

## 连接与执行

预设候选可由 DeepSeek 或 OpenAI 的官方目录更新。手动填写最多 8 个型号，每个最多 180 字符。每个型号的每种协议单独发送短文本，验证响应结构。并发最多 3 个，单次请求超时 18 秒，目录查询限时 4 秒。取消时停止在途与待发验证。只接受 HTTPS 或本机回环 HTTP，拒绝包含用户信息、查询或片段的地址，不跟随重定向。

| 执行工具 | 个人模型调用 |
| --- | --- |
| Claude Code | SDK 使用本次请求的回环地址和令牌，Messages 按设置选择 API Key 或 Bearer。档位只允许勾选且可用的型号 |
| Codex | app-server 使用进程级 provider 参数和临时令牌，请求 Responses |
| DeepSeek Harness | SDK 模式加载临时补丁，按已验证的 Messages、Responses、Chat Completions 顺序选择一种协议，退出时删除补丁 |

共享账号的上游密钥由主进程添加。转发只接受带本次随机令牌的允许路径、方法和型号，屏蔽服务商错误正文，结束或取消后关闭连接。工具配置文件不写入共享密钥。工具自带模型仍由自己的登录或本机配置提供。显式绑定失效时中止，不自动使用另一账号。

## 本地回归

在仓库根目录运行。窗口脚本使用 Vite 构建的界面与预加载桥。三工具脚本依赖可执行的 Codex、DeepSeek Harness 及 Claude Agent SDK，临时用户目录和模拟服务由脚本创建。

```sh
npm run typecheck
npm run test:electron
node scripts/verify-shared-models.mjs
node_modules/.bin/vite build
VOICE_TEST_OUTPUT="$(mktemp -d)" node_modules/.bin/electron scripts/verify-voice-window.cjs --shared-models --project-chat
```
