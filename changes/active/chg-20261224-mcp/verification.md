# 工具连接 · 开发自检与新手路径走查

**2026-12-24，chg-20261224-mcp 修订 1，V3 开发自检。** [按步骤看实际窗口](view.html) · [任务进度](TODO.md) · [场景原文](ExampleMapping.md) · [设计约束](design.md)

已有项目时，进入「设置 → 工具连接 (MCP)」，选 Microsoft Learn 的「连接」，保留当前项目，点「确认并连接」，再点「查看从图片中复制文字的方法」。三次点击就能看到微软提供的中文内容。无需终端、密钥或已配置的模型。选择「去聊天试用」会再多一次点击，示例可改、可删，不自动发送。

我在隔离的 Electron 应用中按新手路径实际操作，逐屏查看了结果，修复后复跑。**初次接通免登录工具这一步比较顺畅。** 想连接私有资料或本机程序时，用户仍需要服务方说明，才能判断应授予哪些账号权限、安装哪个程序。没有邀请独立的新手参与，无法推断真实用户成功率。

## 实测范围

| 对象 | 实际动作与证据 | 边界 |
| --- | --- | --- |
| Microsoft Learn | 通过 `microsoft_docs_fetch` 获取 PowerToys 从图中提取文本的[中文步骤](screenshots/mcp-04-result.png) | 只读取固定公开文档，未上传图片 |
| DeepWiki | 通过 `read_wiki_structure` 读取 facebook/react 的公开文档目录 | 未访问私人仓库 |
| AWS Knowledge | 通过 `aws___list_regions` 取回区域列表 | 未访问云账户 |
| Cloudflare Docs | 通过 `search_cloudflare_documentation` 搜索 Cloudflare Pages | 未访问项目或站点 |
| Notion、GitHub | 向各自正式端点发出匿名请求，均返回 401，识别到认证元数据。[认证检查](evidence/gates.json) | 未登录真实账号、未发送私人令牌，未核验服务方是否允许本客户端完成注册 |
| 授权与刷新 | 本机回环 HTTP 服务走完授权码、回调校验、续期、拒绝、退出及手填令牌修复。[主进程记录](evidence/production.json) | 系统密钥存储、浏览器及文件夹选择器使用测试替身。未写入个人钥匙串 |
| 聊天 | 实际打开[可编辑草稿](screenshots/mcp-05-chat.png)，窗口记录中发送次数为 0。本机 Claude Code 调用本机 stdio 工具并验证拒绝。[CLI 记录](evidence/claude-cli.txt) | 模型应答由本机测试服务提供。未发真实模型消息。应用配置的外部 MCP 目前只接入 Claude Code |

四个公开服务均在用户点击后取得工具列表，随后实际调用了固定的只读示例。公开请求仅涉及示例参数。详见[窗口检查结果](evidence/desktop.json)。[完整应用的试用页面](screenshots/production-guide.png)也核对了未配置模型时的下一步。

## 按任务核对

以下 11 项均完成实现与开发自检。AC 编号对应修订 1 的验收场景，DI 编号对应设计约束。证据按命令表的编号列出，复用的测试不重复计数。

### AC-001

**AC-MCP-001 · P0 · DI-2、DI-3**　打开设置、预览、返回或重开不会执行保存的命令。检查[确认前的本地程序](screenshots/mcp-07-trust.png)。明确确认后才启动，取消或离开项目面板后检查进程已退出，迟到结果未写入。协议测试覆盖超时。见 T1、W1、W2。

### AC-002

**AC-MCP-002 · P0 · DI-2、DI-5**　核对当前项目、多选项目、全部和未来项目、单项目停用、全局停用及重新打开。旧服务重名迁移后仍分属原项目，无法识别的旧配置停用并允许修复，过期改动被拒绝。见 T1、W1、W2、W3。

### AC-003

**AC-MCP-003 · P0 · DI-2、DI-3**　用测试凭据查看配置、回读结果与测试缓存，检查加密不可用、旧数据迁移、签名地址、参数与服务回显。改名保留身份，改来源、切换账号、删除后同名重建均不能继承之前的额外授权。复制不带隐藏值。见 T1、W1、W2。未实测系统钥匙串。

### AC-004

**AC-MCP-004 · P0 · DI-3、DI-4**　流式 HTTP、旧 SSE、stdio 均协商并读取多页工具。测试与实际调用使用相同工作目录。导入时提示所需变量，[缺少变量](screenshots/mcp-11-variable.png)时不外发请求。见 T1、W1、W2、C1。

### AC-005

**AC-MCP-005 · P0 · DI-2、DI-4**　测试带时间，实际会话异常优先。通过注入会话状态检查[加载失败与最近测试成功](screenshots/mcp-13-status.png)并列展示，切换到[不支持的后端](screenshots/mcp-12-backend.png)时隐藏聊天试用并引导模型设置。见 T1、W1。

### AC-006

**AC-MCP-006 · P0 · DI-3、DI-4**　从连接详情进入[项目权限](screenshots/mcp-09-permissions.png)，禁止后回读。无法为未经核验的工具设定永久允许。使用本机 Claude Code、模拟模型和真实本地工具，验证一次审批只出现一次，旧放行记录和跳过审批模式不会让已拒绝的未知工具执行。见 T1、W1、C1。

### AC-007

**AC-MCP-007 · P1 · DI-1、DI-5**　[从用途选择](screenshots/mcp-01-start.png)，[确认来源和范围](screenshots/mcp-02-confirm.png)，[测试通过后试用](screenshots/mcp-03-connected.png)。推荐 6 个，4 个公开服务实查成功，另外 2 个仅核实匿名访问的认证要求。见 W1、W2、N1。

### AC-008

**AC-MCP-008 · P1 · DI-1、DI-3、DI-5**　链接预览保留输入，[JSON 出错](screenshots/mcp-06-invalid.png)可改正。校验导入字段、同名冲突、选择后批量保存，即使批量预览中只勾一项也不执行。检查手动配置、编辑、复制和取消或确认删除。见 T1、W1、W2。

### AC-009

**AC-MCP-009 · P1 · DI-3、DI-5**　使用本机服务核对动态注册、PKCE、回调状态、授权取消、续期、过期授权不可写回与退出。[登录前](screenshots/production-login.png) · [授权后](screenshots/production-authorized.png) · [更新令牌](screenshots/production-repair.png)。修正原先更新令牌进入请求头编辑的问题，填写新令牌后重新连通。见 T1、W2、N1。真实账号和系统钥匙串仍待复核。

### AC-010

**AC-MCP-010 · P1 · DI-1、DI-4、DI-5**　实际取得固定查询结果，试用仅写草稿。未配置模型时仍能阅读结果并转到模型设置。核对[找不到本机程序](screenshots/mcp-10-recovery.png)、缺少变量和鉴权失败时的修复入口。见 T1、W1、W2。

### AC-011

**AC-MCP-011 · P1 · DI-1、DI-4、DI-5**　检查 1100 × 720 和 1120 × 740 的浅色界面与 [770 × 690 深色窄窗](screenshots/mcp-08-narrow.png)，核对重开和[没有项目](screenshots/production-empty.png)的入口。取消选择仍留在本页，选择后[返回工具列表](screenshots/production-selected.png)，未发起自动连接。[八处卡点与处理](view.html)。见 W1、W2、W3。本项是开发者本人实际走查。

## 复跑与原始结果

macOS · Node 26.8.1 · Electron 30.5.1 · Vite 5.4.21 · MCP SDK 1.32.3。以下命令从项目根目录或复制了源文件及依赖的隔离目录执行，窗口使用临时项目、临时用户数据和独立输出目录。表中所有最终命令退出码均为 0。W1、W2 的 `--live-mcp` 和 N1 需要联网，去掉前两项的该参数即可仅做本机复跑。复跑时请给 `VOICE_TEST_OUTPUT` 和 `MCP_EVIDENCE` 分配不同的临时输出目录。

| 编号 | 命令 | 最后一次结果 |
| --- | --- | --- |
| T1 | `node --test electron/agent-mode-settings-store.test.mjs electron/mcp-connections.test.mjs electron/mcp-protocol.test.mjs` | [28/28](evidence/targeted-tests.txt)，含设置存储、旧数据、权限和协议 |
| T2 | `node --test --test-concurrency=4 --test-timeout=45000 electron/*.test.mjs` | [717/717](evidence/regression.txt)，含 T1，跳过 0 |
| B1 | `npm run typecheck`、`npm run audit:omni-controls`、`./node_modules/.bin/vite build` | [检查与构建](evidence/regression.txt)通过。原生 365/365、自定义 76/76。构建提示部分前端分块超过 500 kB |
| W1 | `./node_modules/.bin/electron scripts/verify-voice-window.cjs --mcp --live-mcp` | [15/15](evidence/desktop.json)，含 4 次公开实查。最终构建又跑了[离线 11/11](evidence/desktop-offline.json) |
| W2 | `./node_modules/.bin/electron scripts/verify-mcp-main.cjs --live-mcp` | [编译后的应用主进程](evidence/production.json)，含本机登录和真实微软指南。[最终离线复查](evidence/production-offline.json)通过 |
| W3 | `./node_modules/.bin/electron scripts/verify-mcp-main.cjs --empty-project` | [无项目入口、取消与返回](evidence/empty.json)通过 |
| C1 | `node scripts/verify-claude-cli.mjs` | [本机 Claude Code](evidence/claude-cli.txt)通过，保留脱敏摘要 |
| N1 | `node changes/active/chg-20261224-mcp/evidence/anonymous-check.cjs` | [两次未带凭据的 401](evidence/gates.json)，满足本项预期 |
| D1 | `check_example_map.py`、`check_view.py`、`git diff --check`、离线 Electron 页面检查 | [报告在 1100 与 390 像素宽度](evidence/view-check.json)均可切换 4 步，方向键、8 个展开项与图片加载通过，无横向溢出 |

**回归波动。** 早期全并发运行中本地应用运行时检查有超时。后续一次 4 并发运行中外部任务重试用例失败，该文件单跑 8/8。一次串行运行在静态预览取消用例读到了上一轮的失败状态，期望为构建中。该断言后子进程未退出，已仅终止该测试子进程，该文件单跑 23/23。两次中间结果均为 716/717，最后 4 并发运行 717/717。未改这两组断言或预览实现。详见[回归输出摘要](evidence/regression.txt)。

## 改动与版本

- 设置与项目入口涉及 `McpSettingsPage.tsx`、`McpConnectionForm.tsx`、`src/mcp-connections.ts`、设置路由、项目主页、聊天状态、样式和中英文资源。
- 主进程涉及 `agent-mode-settings-store.ts`、`mcp-service.ts`、`mcp-secrets.ts`、`mcp-oauth.ts`、`mcp-client.ts`、`mcp-example.ts`、主进程与预加载接口。引入官方 MCP SDK，测试和 Claude Code 共享同一套连接及工具发现逻辑。
- 运行与保护涉及 Claude Code 适配器、进程与工具调用转发、IPC 类型和相关回归测试。开发过程中的只读风险审查覆盖旧配置、配置变化、授权继承、取消与状态，不计作独立桌面验收。
- 开发走查从 `1493afc` 开始，期间其他提交也涉及共用源码与 SDK 依赖。此前 47 个相关文件的[工作区快照](evidence/dev-checksums.txt)和[构建入口校验值](evidence/build.sha256)留作开发走查记录。
- 实测分阶段进行，公开查询后又调整了令牌修复和异常旧配置处理，随后做了离线复验。

## 提交前复查

以 `8a601897161f4561c1dd834b24c8348bb7431e22` 为基线隔离出本次改动。共享文件仅选取与工具连接相关的部分，已排除其他任务的文案、测试和模型选项改动。[本次提交的源码校验表](evidence/SHA256SUMS)包含 47 个相关文件，也包括基线中已有的依赖。在本次提交的干净副本中执行 `shasum -a 256 -c changes/active/chg-20261224-mcp/evidence/SHA256SUMS` 即可核对。

隔离版类型检查、控件审计与生产构建通过，W1 离线 11 项、W2 离线主进程和 W3 空项目窗口均通过。首次与构建同时进行的回归中，工作台慢启动用例超时。单独复跑该文件 28/28，通过后以 `node --test --test-concurrency=3 --test-timeout=45000 electron/*.test.mjs` 重跑，717/717 通过。见[提交前结果](evidence/commit-checks.txt)。

这些记录属于开发自检。修订 1 的正式桌面验收按 `project-verify` 单独绑定完整实现提交。本次未安装应用、发布或改动个人项目配置。

<a id="mcp-current-connection"></a>

## 2026-12-26 · 当前对话能否使用 MCP

**开发自检，覆盖 AC-MCP-005、010、011。** 用户截图中的 `chrome-dev` 上次测试发现 38 个工具。测试结束会关闭临时连接，聊天也会在每轮回复结束后关闭连接。原页面没有单独显示此刻的状态。

| 在窗口中做的操作 | 实际结果 |
| --- | --- |
| [打开设置](screenshots/mcp-14-idle.png) | 工具名旁显示「未连接」，下方说明发消息时自动连接、回复结束后断开。另列上次测试、工具数和时间。 |
| [等待连接](screenshots/mcp-19-connecting.png) → [连接成功](screenshots/mcp-15-active.png) | 蓝色「连接中」自动切换到绿色「已连接」。本轮加载 3 个工具，上次测试有 38 个。另核对本轮明确为 0 个时会说明暂无可用工具，服务未报告数量时不虚填 0。[管理页](screenshots/mcp-16-active-details.png)也注明工具清单来自测试。 |
| 读取中断、更换配置、结束聊天 | 尚未收到本轮结果或配置版本不同，显示「状态待确认」。收到本轮成功结果才恢复绿色。回复结束后恢复「未连接」。 |
| [本轮加载失败](screenshots/mcp-17-failed.png) | 当前状态显示失败，历史测试通过仍单独保留。需要登录、Agent 不支持和项目未启用均有对应说明。 |
| [在列表里测试和取消](screenshots/mcp-18-testing.png) | 本机命令先确认。拒绝后未改动上次记录。确认后用临时 Node 服务核对时间更新和取消时的进程退出。[失败详情](screenshots/mcp-status-recovery.png)直接给出修复办法。 |
| [深色窄窗口](screenshots/mcp-status-narrow.png)和[英文界面](screenshots/mcp-20-english.png) | 770 × 690 窗口按钮移到下一行，1100 × 720 英文窗口显示完整的状态、历史和操作。检查了截图和水平溢出。 |

在 `4169ab2` 的隔离副本中仅复制本次涉及的 12 个源码和测试文件。使用临时项目、账号和服务，未执行用户保存的 `chrome-dev` 命令。聊天状态由测试数据驱动，另用本机替身进程验证 Claude Code 适配器与命令行之间的实际通信。未向真实模型发消息，未登录第三方。

- 先复现了结束后沿用旧的已连接状态、查询失败后仍然亮绿灯。修复后两条回归均通过。窗口初验发现失败详情仍指向「管理」，已改为在当前页直接展示原因。
- `npm run typecheck`、`npm run audit:omni-controls`、`./node_modules/.bin/vite build` 通过。MCP、Claude Code 适配器和桌面接口专项 49 项通过。
- `./node_modules/.bin/electron scripts/verify-voice-window.cjs --mcp` 离线 17 项通过。隔离窗口没有注册微信的 IPC 处理程序，启动日志有对应提示。另用 `scripts/verify-mcp-main.cjs` 启动完整主进程，常规及 `--empty-project` 两个流程均通过，覆盖授权、取消、重开和空项目。
- 首次 Electron 全量并发回归 956/957，失败项为开发服务器 Next 锁检查。该用例所在文件在并发期间单跑仍失败。锁查询限时 1 秒，另测同机 `lsof` 读取临时文件耗时 1.25 至 1.52 秒。空闲后该文件 28/28，`node --test --test-concurrency=1 --test-timeout=45000 electron/*.test.mjs` 串行回归 957/957。未改动锁检测及其断言。最后调整状态文字对比度、零工具和模型提示后，重新通过类型检查、控件审计、构建、49 项专项、17 项窗口检查与两条主进程流程。
