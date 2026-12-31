# AgentOS

[项目页面插件](prd/project-app/page-plugins.md) · 页面默认放在项目的 `.agentos/pages/`，也可绑定其他本地目录。

**默认中文 / English version: [README_EN.md](./README_EN.md)**

![AgentOS 界面预览](images/introduction_cn.png)

AgentOS 是一款用于个人对话和本地项目的桌面应用。打开就可以写下问题。需要围绕文件工作时，添加项目文件夹，即可在项目里使用对话、技能、可视化卡片、任务编排和项目记忆。

AgentOS 通过本机安装的 **Claude Code、Codex、DeepSeek Harness 或 Antigravity** 执行任务。Electron 主进程管理流式消息、会话恢复、权限和工具调用。启动时自动查找这些工具。连接其中一个就能发送消息。

我们的愿景是让每个项目都拥有自己的 Agent 操作系统。用户不需要先理解复杂的 Agent 框架，也不需要把项目资料搬到云端；只要选择一个本地文件夹，AgentOS 就可以围绕这个文件夹建立上下文、沉淀记忆、运行 Skills、展示数据面板，并逐步形成一个可以长期协作的智能工作区。

## 界面预览
![AgentOS 界面预览](images/image1.png)
![界面预览 2](images/image2.png)
![界面预览 3](images/image3.png)
![界面预览 4](images/image4.png)
![界面预览 5](images/image5.png)

## 目录

- [项目愿景](#项目愿景)
- [项目分支](#项目分支)
- [项目特点](#项目特点)
- [当前功能](#当前功能)
- [下载安装](#下载安装)
- [开发运行](#开发运行)
- [项目约定](#项目约定)
- [作者](#作者)
- [联系方式](#联系方式)

## 项目愿景

AgentOS 想解决的问题是：Agent 不应该只存在于一次性的聊天里。

真正有用的 Agent 需要知道它正在服务哪个项目，需要记得项目里的约定，需要能把运行结果变成可读、可点、可继续操作的界面，也需要能把多个技能按顺序或按时间执行。AgentOS 因此把 Agent 的边界放回到用户最熟悉的地方：文件夹。

在 AgentOS 里，一个文件夹可以逐渐长出自己的指令、记忆、技能、任务卡片、数据卡片和会话历史。你可以把它当作一个个人助手，也可以把它当作开发自己 Agent 产品的框架基础。

## 项目分支

这个项目有三个定位不同的分支：

| 分支 | 定位 | 适合谁 |
| --- | --- | --- |
| `main` | 产品分支。这里会持续加入更多人性化、面向普通用户的功能，稳定版本会通过 GitHub Releases 发布。 | 想直接安装和使用 AgentOS 的用户。 |
| `AgentOS-Framework` | 框架分支。这里保留更清晰的框架结构，适合基于 AgentOS 的桌面框架开发自己的 Agent 产品。 | 想二次开发、改造成自己产品的开发者。 |
| `AgentOS-Experimental` | 实验分支。这里会更激进地探索人机协作、Agent 记忆、可视化交互和自动化编排的可能性。 | 想关注早期实验、参与共创的人。 |

如果你只是想使用产品，请优先下载 `main` 分支发布的 Release。  
如果你想研究代码或做自己的产品，请从 `AgentOS-Framework` 开始。  
如果你想看最新想法和不稳定实验，可以关注 `AgentOS-Experimental`。

## 项目特点

### 直接聊天，按需添加项目

第一次打开就能写问题。没有可用工具时，输入框里的「连接 AI」会提供安装和登录入口。多个工具可用时，应用优先保留已有选择。没有默认工具时，由你决定用哪个账号。

需要让 Agent 了解项目时，在侧栏添加本地文件夹。项目里的指令、记忆、技能和任务计划会成为后续协作的上下文。个人对话和草稿仍留在原处。

### Agent = Chat + 数据可视化 + 可交互内容 + 记忆

在 AgentOS 里，Agent 不只是会回复文字：

- **Chat**：通过对话理解需求、执行任务、解释过程。
- **数据可视化**：通过 Home Plugin 和 A2UI 卡片展示项目状态、数据结果、任务进度和自定义面板。
- **可交互内容**：卡片可以带按钮、状态、刷新、打开文件、执行任务等交互。
- **记忆**：通过项目级指令、记忆文件和每日记忆目录，让 Agent 逐渐理解项目背景和协作方式。

这也是 AgentOS 与普通聊天工具最大的区别：它关心 Agent 如何长期住在一个项目里，而不只是完成一次问答。

## 当前功能

### 1. 多 Agent / 多项目 / 多会话

- 支持添加多个本地项目文件夹，每个文件夹都可以成为独立 Agent 工作区。
- 支持每个项目下创建多个会话线程。
- 支持会话置顶、归档、排序和持久化。
- 支持用已保存的会话标识继续对话。工具不可用时仍可查看历史，重新安装、启用或改选后可以继续发送。
- 侧边栏会按项目组织会话，并可显示项目级 Skills。

### 2. 多 Skills 定时 / 循环编排

- 支持扫描项目中的 `.agents/skills/`、`.claude/skills/` 等 Skill 目录。
- 支持在侧边栏直接运行项目 Skill。
- 支持通过任务卡片选择「基于当前 Agent.md 运行」或「编排多个 Skills」。
- Skill 编排可以重复运行，当前支持最多 100 次。
- 支持定时执行和循环执行，间隔包含 1 小时、2 小时、3 小时、6 小时、12 小时和 1 天。
- 任务运行会映射到独立会话线程，并可以在运行中停止。

说明：当前定时任务依赖 Electron 进程存活，不是系统级后台守护进程。

### 3. 内容可视化

- 项目首页支持 Home Plugin 卡片系统。
- 支持数据卡片和任务卡片两类卡片。
- 卡片输出使用 A2UI v0.9，可展示结构化、可交互的内容。
- 支持 small / medium / large 三种卡片尺寸。
- 支持卡片排序、尺寸调整、刷新和单卡片编辑。
- 支持从卡片动作打开项目文件、刷新内容、执行任务或停止任务。

### 4. Agent Mode 项目脚手架

- 可为项目自动生成或补齐 `CLAUDE.md`、`AGENT.md`、`SOUL.md`、`MEMORY.md`、`memory/`。
- 可开启 TODO 模式，生成并维护 `TODO.md`。
- 支持在设置中编辑项目级 USER / IDENTITY 文案，让 Agent 更明确地理解用户和自身角色。
- Agent Mode 的上下文会被注入到 Agent 运行环境中。

### 5. 本地文件上下文

- 支持选择本地项目目录。
- 支持项目文件树浏览、展开、刷新和文件预览。
- 支持预览 Markdown、JSON、普通文本和图片。
- 输入框支持 `@` 搜索并引用项目文件、文件夹或子 Agent。
- 输入框支持添加文本附件和图片附件，图片能力会根据当前模型配置判断是否可用。

### 6. Slash Commands、Skills 与子 Agent

- 输入 `/` 可以唤起内置命令、项目 Skills、项目 Commands。
- 支持全局和项目级上下文来源，包括 `.claude`、`.agent`、`.agents`、`.cursor`。
- 支持读取 `AGENT.md` / `AGENTS.md` 作为项目指令。
- 支持发现子 Agent 定义，并在输入框中通过 `@` 引用。

### 7. Agent 运行过程可见

- 对话时间线会展示模型响应、工具调用、thinking、活动状态和运行耗时。
- 支持权限模式选择，包括 Plan、Auto、Default、Accept Edits、Bypass Permissions。
- Agent 需要用户确认或补充信息时，会在界面中弹出交互式确认。
- 支持展示文件变更 diff，并提供文件回滚入口。

### 8. 模型配置与应用体验

- 在「模型与工具」检测、安装、启停和更新四个工具。检查更新只查询版本，确认更新后会等待该工具在 AgentOS 的任务结束。自定义安装可查看原渠道的更新方式。
- 一个 API 账号可以在兼容的 Claude Code、Codex 和 DeepSeek Harness 中使用。Antigravity 沿用自己的登录和模型。
- 支持通过聊天输入框旁的模型菜单切换当前对话使用的配置。
- 支持中文 / English 双语界面，默认中文。
- 支持 macOS 隐藏标题栏、侧栏 vibrancy、托盘菜单、关闭到托盘和开机启动偏好。
- 支持 GitHub Releases 应用内更新检查、下载和安装。

## 下载安装

### 普通用户

1. 打开 [AgentOS Releases](https://github.com/xue160709/AgentOS/releases)。
2. 下载适合你系统的安装包：
   - macOS：`AgentOS-Mac-x.y.z-Installer.dmg`
   - Windows：`AgentOS-Windows-x.y.z-Setup.exe`
   - Linux：`AgentOS-Linux-x.y.z.AppImage`，如果当前 Release 提供该文件
3. 安装并启动 AgentOS。
4. 在「个人对话」中输入问题。没有默认选择且只有一个工具已启用并确认登录时，应用会预选它。若有多个候选，选择本次使用的模型。
5. 如果暂时无法发送，点输入框的「连接 AI」或提示的修复操作。可按已有账号安装工具、登录，或添加兼容的 API 账号。返回后核对原稿再发送。需要使用项目文件时，再从侧栏添加文件夹。

打开桌面应用前无需安装 Node.js、npm 或 Git。选中的工具需要额外环境时，应用会在你确认安装后准备专用版本。启动检测不会请求模型回复。想先试一下，可在输入框的模型菜单点「测试连接」。确认后会发一条固定短消息，可能消耗额度。测试不会附带草稿、聊天历史或项目文件。

### Gemini Live 实时通话

在「全局设置 → 常规 → 实时语音 · Gemini Live」粘贴个人 [Google AI Studio API Key](https://aistudio.google.com/apikey) 并保存。密钥由系统加密保存在本机，所有项目共用。按命令窗口快捷键（默认 `⌥ Space`），点「实时通话 → 开始通话」。首次使用也能从小窗口跳到密钥输入框。

通话会把麦克风音频和你输入的文字发送给 Google，可能产生 API 费用。收起后可以继续交谈、静音或挂断，隐藏或关闭窗口会结束通话。本机听写无需配置密钥。

默认不共享项目。勾选「本次通话允许访问当前项目」后，可以问「当前任务完成了吗」，或让 Gemini 把任务交给当前 Agent。执行操作和分享对话正文前，小窗口会分别请你核对。挂断后，已经提交的任务会继续运行。

### 开发者

本机记忆使用 `MixLabPro/userbank-core` 的新版 `cli/`。检出同级 `userbank-core` 或设置 `USERBANK_CORE_DIR`。AgentOS 校验锁定版本后，与[桌面适配器](native/memory/README.md)一起构建和打包。开发机需要 Rust 1.89 以上、Cargo 和平台 C/C++ 编译器。运行 `npm run dev` 会构建调试版，`npm run build:local` 构建随包分发的发布版。安装用户无需 Rust 或旧 UserBank。使用 `npm run test:memory` 在合成库验证。旧系统切换须先独立验收。

如果你想基于 AgentOS 框架开发自己的产品，建议使用 `AgentOS-Framework` 分支：

```bash
git clone https://github.com/xue160709/AgentOS.git
cd AgentOS
git checkout AgentOS-Framework
npm install
npm run dev
```

如果你想体验产品分支：

```bash
git checkout main
npm install
npm run dev
```

如果你想查看实验分支：

```bash
git checkout AgentOS-Experimental
npm install
npm run dev
```

## 开发运行

### 环境要求

- Node.js 22+（含 OmniUI 界面目录生成与校验）
- npm

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动 Vite + Electron 开发环境 |
| `npm run typecheck` | 运行 TypeScript 类型检查 |
| `npm run test:electron` | 运行 Electron 相关测试 |
| `npm run test:home-plugin` | 校验 Home Plugin 结构 |
| `npm run build:local` | 本地打包，不发布到 GitHub |
| `npm run test:omni` | 在隔离数据上验证语音命令、确认、界面目录与 ASAR 读取 |
| `npm run verify:omni-discovery` | 构建后在后台回放模拟语音终稿，读回实际页面。[使用与验证](scripts/omni/README.md) |
| `npm run verify:omni-coverage` | 生产与开发夹具构建后，离屏验证导航、选区、确认与业务结果，生成私有覆盖报告 |
| `npm run build` | 构建并通过 electron-builder 打包 |
| `npm run release` | 构建并发布到 GitHub Releases |

### 模型环境变量

开发模式下可以复制 `.env.example`：

```bash
cp .env.example .env.local
```

常见变量：

| 变量 | 说明 |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude API Key |
| `ANTHROPIC_BASE_URL` | 兼容 Anthropic 的 API Base URL |
| `ANTHROPIC_MODEL` | 默认请求模型 |
| `ANTHROPIC_DEFAULT_HAIKU_MODEL` | Haiku 档位模型 |
| `ANTHROPIC_DEFAULT_SONNET_MODEL` | Sonnet 档位模型 |
| `ANTHROPIC_DEFAULT_OPUS_MODEL` | Opus 档位模型 |
| `ANTHROPIC_AUTH_TOKEN` | 可选鉴权 Token |

环境变量用于配置模型服务。使用 Claude Code 需安装并启用支持当前协议的本机版本。若程序不支持必需参数，可直接更新或在高级设置里指定新版路径。AgentOS 不附带 Claude Code 程序。详见[模型与工具](prd/model-settings/README.md)。

## 项目约定

AgentOS 会围绕项目目录读取和生成上下文。一个典型项目可以长这样：

```text
your-project/
├── CLAUDE.md                 # Claude 原生入口，指向 AgentOS 上下文
├── AGENT.md                  # 项目 Agent 指令
├── SOUL.md                   # 项目愿景、价值观、长期身份
├── MEMORY.md                 # 项目级记忆
├── TODO.md                   # TODO 模式任务文件
├── memory/                   # 每日记忆
├── .agents/
│   ├── skills/               # 项目 Skills
│   ├── agents/               # 项目子 Agent
│   └── home-plugins/         # 项目首页卡片
├── .claude/                  # Claude 原生上下文，可选
└── .cursor/                  # Cursor 规则或兼容上下文，可选
```

其中 `.agents/home-plugins/` 是项目首页卡片系统的核心目录。每张卡片可以读取项目文件、生成 A2UI 输出，并在 AgentOS 首页渲染为数据卡片或任务卡片。

## 技术栈

- Electron
- React
- TypeScript
- Vite
- 本机 CLI 适配器与 Electron 进程通信
- A2UI
- electron-builder
- marked + DOMPurify

## 未来方向

### 产品分支

- 自动生成 SKILL 和 Agent。
- 预置更多模型厂商数据。

### 框架分支

- 融入记忆模块。
- 加强 Chat 和数据卡片的关联。
- 自主优化 SKILL。

### 实验分支

- 将所有 UI 组件重构，支持意图理解。

## 作者

- **作者**：xuezhirong
- **邮箱**：[xue160709@gmail.com](mailto:xue160709@gmail.com)
- **GitHub**：[@xue160709](https://github.com/xue160709)
- **微信**：xuezhirong233

## 联系方式

如果想交流想法、反馈问题或参与共创，可以通过上方作者信息联系，或加微信：**xuezhirong233**。

## 感谢清单

- 感谢 Anthropic 提供 Claude Code 的二进制文件，不然这个项目很难把本地 Agent 运行层真正落到桌面应用里。
- 感谢 歸藏 分享 chat 里交互式 UI 的技术方案，https://x.com/op7418/status/2033113845120807170，不然我们很难把对话里的互动体验做得这么顺。
- 感谢 OpenClaw 提供 SOUL.md、USER.md、Identify.md 的灵感，https://openclaw.ai/，不然我们很难把项目的身份、用户和边界梳理得这么清楚。
- 感谢 Codex APP 在 UI 框架设计上给了很多参考和启发，让这个桌面壳的布局、层级和交互更顺手。

## 许可证

[MIT](LICENSE)
