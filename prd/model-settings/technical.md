# 模型设置技术说明

## 选择与提交复核

`src/model-pick.ts` 区分项目默认、全局默认及对话绑定。`ProjectSettingsDialog.tsx` 在确认目录后才落盘，保留原值与显式清空使用不同操作。`electron/chat-model-projection.ts` 过滤不可用选项，`electron/chat-preflight.ts` 提交时复核工具和账号，工具自带登录的状态只影响对应来源。

[工具探测](../../electron/agent-backend-settings.ts)在版本命令或 Antigravity 型号枚举超时时终止对应的探测进程。执行阶段由[聊天提示映射](../../src/chat-recovery.ts)区分安装、版本过旧、登录失效、已有运行占用、工具中断和投递未确认，用户可以按原选择继续处理。不能因重连错误自动换账号或重放已交给工具的正文。

## 助手复用模型目录

`src/components/bots/editor.ts` 根据已有目录筛选可选项，保留后端、提供方和型号的完整引用。保存资料、绑定、实际发送和群聊调度均复查模型。普通设置与助手资料分开写入，账号和凭据不复制到助手文件。

## 职责与入口

| 位置 | 职责 |
| --- | --- |
| [工具页](../../src/components/setting/AgentBackendsSettingsPage.tsx)、[账号列表](../../src/components/setting/ClaudeAgentSettingsPage.tsx)、[账号表单](../../src/components/setting/ModelAccountForm.tsx) | 工具开关、旧账号兼容、添加与编辑流程。用户确认提交时重新读取最新列表，按账号 ID 合并 |
| [预设](../../src/model-provider-presets.json)、[共享规则](../../src/shared-models.ts)、[模型选择](../../src/model-pick.ts) | 预设填充、协议和型号校验、兼容性、来源、候选及图片能力 |
| [连接验证](../../electron/model-connection.ts)、[配置仓库](../../electron/claude-agent-settings.ts) | 查询已知目录、逐型号验证、取消、凭据绑定、持久化及运行时解析 |
| [主进程](../../electron/main.ts)、[预加载桥](../../electron/preload.ts) | 保护设置操作、读取绑定影响、通知模型目录更新。项目及 Runtime 窗口只使用筛选后的目录 |
| [发送检查](../../electron/chat-preflight.ts)、[模型传输](../../electron/agent-backends/model-transport.ts) | 复核绑定，按当前请求创建本地转发，离开作用域时关闭 |
| [Claude Code](../../electron/agent-backends/claude-code/adapter.ts)、[Codex](../../electron/agent-backends/codex/adapter.ts)、[DeepSeek Harness](../../electron/agent-backends/deepseek-harness/adapter.ts) | 将所选型号、接口和会话交给相应工具。工具自带账号继续使用原生路径 |

## 本机 Token 统计

[用量组件](../../src/components/setting/TokenUsageSection.tsx) 仅在加载结束、无错误、无记录且没有部分或未知数据时显示空状态，保留时间范围和刷新操作。

`TokenUsageSection` 通过主窗口专用的 `getTokenOverview` 读取汇总。聊天用 `getThreadTokens` 读取可归属的逐轮与累计数字。两者共用 `electron/activity` 工作线程和本地时区。刷新、数据变化和延迟响应由查询状态统一处理。

- 运行适配器将回执交给主进程。用量收据 `token-receipts.jsonl` 在应用数据目录追加写入，保留计量字段与归属标识。统计缓存 `local-activity-v2.json` 可从本机记录重建，不保存对话正文。
- 原生解析按工具处理会话、累计计数、增量、重复快照、分支基线和子任务。Claude Code 已包含子代理的收据只计一次。Codex 的缓存属于输入。各工具的推理拆分不再次叠加到总数。
- 同一会话出现倒序的累计计数时，较小的旧采样不能降低后续计量基线。统计或收据写入异常与模型输出分别处理。应用退出时给已开始的用量读取留出收尾时间，不再接收新查询。
- 原生记录与应用收据交叉校验，按会话与请求归并。无法归属日期的历史累计只进全部时间。汇总保留缺失字段与已知下限，避免把未知计为零。
- `electron/cli-activity.test.mjs` 覆盖损坏来源、去重、分支、跨日及来源隔离。[独立复核](../../changes/archive/2026/chg-20261224-recent-usage/verification.md)覆盖真实文件与生产窗口。

## 本机发现与真实试发

[候选解析](../../src/model-pick.ts)按对话绑定、草稿、项目及全局明确选择解析。缺少偏好时按已确认的自带工具去重，同一工具的多个型号算一个候选。检测未确认的账号可以手动选择。明确选择不可用时不回退到其他账号。

[连接测试](../../electron/chat-connection-test.ts)只接收目标选择。主进程复核主窗口、程序与账号，弹出用量确认，再次核对目标，经过发送前检查后，在独立临时目录以纯文本请求一次固定短回复。测试中拒绝并发试发。取消或配置变更不复用结果，完成后不写入对话。

## 本机工具的发现和维护

- 账号检查与发行站点分开。使用当前选定程序的只读状态命令和握手，主进程只返回状态枚举，切换路径后丢弃旧响应，登录返回后复查。DeepSeek Harness 仅报告配置方式。
- Codex 使用 model/list 和本机 models_cache.json 的可见型号，Antigravity 读取 agy models。发现项按程序路径保留在内存中，合并到公开目录、思考强度与提交前校验。单独保存用户选择，不批量回写发现项。

- [配置仓库](../../electron/agent-backend-settings.ts) 将四个工具的启用偏好、指定路径和候选保存在 `agent-backend-settings.json`。[程序解析](../../electron/agent-backends/cli-env.ts) 复用于检测、更新和运行。显式路径无效时停止，交给用户修改或清除。四个工具未设置时都参与本机发现，明确停用保持关闭。损坏的设置不自动启用工具。
- [主进程管理器](../../electron/cli-tools/manager.ts) 只接受主窗口发出的固定操作和工具标识。每个工具各自串行处理，界面按序号读取进度。版本信息存于 `cli-release-checks.json`，有效期 24 小时。启动和每小时检查到期项，手动检查绕过缓存。缺失时不查远端版本。只检查版本不会安装或更新。
- Claude Code 测试连接和实际运行使用相同的必需启动参数。不能识别参数时，返回固定更新提示和实际路径。检测版本号成功不代表握手成功。
- [发行来源](../../electron/cli-tools/releases.ts) 固定 Claude Code 官方下载、Codex 官方 GitHub Release、DeepSeek Harness 官方 npm 包、Antigravity 官方清单。直接下载校验 SHA-256 或 SHA-512。已识别的 npm、Homebrew 和官方原生安装跟随原渠道。可核对包、入口、管理器和全局安装目录的 pnpm、Bun、Yarn 交由原管理器更新。只有路径线索的启动脚本、其他应用内的程序和未知安装只提供指引。
- [备用源校验清单](../../electron/cli-tools/download-pins.json)与 [DSH 锁文件](../../electron/cli-tools/dsh-lock.json) 由 [生成脚本](../../scripts/refresh-cli-pins.mjs) 读取官方 npm 锁文件和 Node LTS 摘要生成。仅在网络错误后经确认使用，固定版本不能降级。Electron 使用系统网络栈逐跳检查直接下载，DSH 使用独立 npm 配置和锁文件安装，禁用依赖脚本。
- [安装器](../../electron/cli-tools/installation.ts) 在用户目录分阶段准备新版本。AgentOS 管理的安装放在 `~/.local/share/agentos/cli/<工具>/current`。macOS 在 `~/.local/bin` 建立入口，写入设置前再次核对实际版本。仅允许修复带本工具标记的残留目录。托管安装需要 Node.js 而本机环境不兼容时使用独立 LTS。外部 npm 安装缺兼容运行环境时提示用户处理。
- [并发保护](../../electron/cli-tools/usage.ts) 让更新等待该工具在 AgentOS 中的运行和审批结束，期间阻止同一工具开启新任务。写入前复核程序、版本、路径和最新设置。托管、原生及 npm 切换失败时尝试恢复旧文件。Homebrew 升级由原包管理器处理，执行期间不能强制取消。应用无法替其他程序管理其运行中的任务。

## 选择与持久化

- `ChatModelPick` 延用 `backendId`、`providerId` 和 `anthropicModel`。旧记录省略工具时按 Claude Code 解析。CLI 的自带模型沿用工具 ID，Claude Code 自带项使用 `@claude-code`。全局默认标识 `@tool-default` 表示没有选择需要自动使用的个人账号。
- 账号保存已勾选的 `sharedModels` 和通过验证但未选中的 `unselectedModels`。每个型号保留通过的协议及图片开关。没有共享目录的旧账号仍按 Claude 主型号和档位读取。空共享目录不会退回旧档位。
- 设置仓库将文件写入应用 userData 下的 claude-agent-settings.json。系统安全存储通过 Electron safeStorage 注入。凭据密文绑定账号 ID、认证方式、协议和完整服务地址，临时文件以 0600 权限创建后原子替换。旧明文配置在下一次保存时迁移。安全存储不可用或原密文不可读时禁止不安全覆盖。
- 设置快照清空密钥字段，仅带已保存标志。主进程以相同目标校验保存和连接测试，地址兼容字段也参与校验。新增接口需要重新输入密钥。项目和 Runtime 目录移除私有地址及未勾选型号。MCP、WebSearch 凭据按各自设置独立处理。

## 连接与执行

预设候选可由 DeepSeek 或 OpenAI 的官方目录更新。手动填写最多 8 个型号，每个最多 180 字符。每个型号的每种协议单独发送短文本，验证响应结构。并发最多 3 个，单次请求超时 18 秒，目录查询限时 4 秒。取消时停止在途与待发验证。只接受 HTTPS 或本机回环 HTTP，拒绝包含用户信息、查询或片段的地址，不跟随重定向。

| 执行工具 | 个人模型调用 |
| --- | --- |
| Claude Code | 本机 CLI 使用本次请求的回环地址和令牌，Messages 按设置选择 API Key 或 Bearer。档位只允许勾选且可用的型号 |
| Codex | app-server 使用进程级 provider 参数和临时令牌，请求 Responses |
| DeepSeek Harness | SDK 模式加载临时补丁，按已验证的 Messages、Responses、Chat Completions 顺序选择一种协议，退出时删除补丁 |

共享账号的上游密钥由主进程添加。转发只接受带本次随机令牌的允许路径、方法和型号，屏蔽服务商错误正文，结束或取消后关闭连接。工具配置文件不写入共享密钥。工具自带模型仍由自己的登录或本机配置提供。显式绑定失效时中止，不自动使用另一账号。

## 本地回归

在仓库根目录运行。窗口脚本使用 Vite 构建的界面与预加载桥。对话脚本需要本机已安装的 Claude Code、Codex 和 DeepSeek Harness。脚本创建隔离用户目录和模拟服务。将临时目录设在仓库外可避免 Codex 写入项目可信状态。

```sh
npm run typecheck
npm run test:electron
node scripts/verify-claude-cli.mjs
node scripts/verify-shared-models.mjs
node_modules/.bin/vite build
VOICE_TEST_OUTPUT="$(mktemp -d)" node_modules/.bin/electron scripts/verify-voice-window.cjs --cli-tools --project-chat
VOICE_TEST_OUTPUT="$(mktemp -d)" node_modules/.bin/electron scripts/verify-voice-window.cjs --shared-models --project-chat
```
