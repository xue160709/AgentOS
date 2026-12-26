# 记忆与跨 CLI 接续 · 开发自检

## 0.5.1 本地增量 · 开发自检

- 目录和命令统一后复测通过 10 项 Rust、38 项记忆集成、9 项隔离 Electron 窗口检查及离线双仓打包。核对本机原文、历史、确认凭证与授权配置，更新四端已有托管接入。记忆模块单独类型检查通过，全仓检查受并行 Bot 模块未完成影响。本轮未重跑真实模型。

- Computer Use 在本机 AgentOS 开发版按已授权的标题逐条共享 12 个版本，核对原文一致。更新已接入的 Codex、Claude Code、agy Skill，安装 DSH Skill。未新增项目授权。未把画像正文、命令输出或聊天截图写入仓库。
- 同一未开启项目交接的项目，Claude Code 和 DeepSeek Harness 分别新建会话，输入「我是谁」。两端真实模型均回答了共享身份资料中的职业，未见 Bash 扫描或权限框。调整摘要长度后，再用 Claude Code 新会话询问「我是谁？」，保持智能询问模式，回答命中且无截断提示。Codex 和 agy 本轮通过合成事件核验，未做真实模型复测。
- TypeScript、10 项 Rust 测试、36 项记忆集成测试、53 项后端与窗口相关测试通过。双仓锁定版本 0.5.1 已核对。未发布或切换旧服务，独立验收仍待执行。

## 此前 0.5.0 记录（以下均为当时状态）

2026-12-26 · 修订 11 · **本机开发自检通过，尚未独立验收。** 未安装测试包、发布版本、修改真实客户端配置或切换旧服务。

[一页总览](view.html) · [开发与复测命令](../../../native/memory/README.md) · [执行清单](TODO.md) · [独立验收计划](ExampleMapping.md)

## 受测范围

- 提交后复核了 [UserBank Core 6a6f44c](https://github.com/MixLabPro/userbank-core/commit/6a6f44c582126a10f93cd3e64e539c4dfe84bfdb)。远端 main 已确认，单独导出该提交的 `cli/` 后，版本与内容摘要均匹配 AgentOS 的锁文件。远端 CI 和正式发布仍待验证。
- AgentOS 0.1.17 工作树基于 `e99cd25`，UserBank Core 工作树基于 `b90bd46`，另以原 UserBank 桌面工作树 `6348d4b` 为参考。三处均有本地变动。这里记录的是基线，不能用它们代替包含本次修改的受验提交。
- UserBank Core 负责独立重写的 `cli/`，保留旧 `engine/`。AgentOS 通过[版本锁](../../../native/memory/userbank.lock.json)取用 0.5.0。源文件与本轮暂存构建输入的 SHA-256 均为 `1bf80e8a824b7dffe10e549018f8b5c258f6f909c71cfcb7ae0210401947debe`。
- macOS arm64，Node.js 26.8.1，Rust 1.89.0，Electron 30.5.1，electron-builder 24.13.3。使用隔离 HOME、应用数据、客户端目录和合成项目。指定画像只用于下方本机私有预览。

## 核对结果

| 动作 | 观察到的结果 |
|---|---|
| 在上游单独测试、Clippy 和 release 编译 | 6 项内核单测与 1 项进程测试通过。直接运行返回 `userbank-memory 0.5.0` |
| `npm run test:memory`，Rust 格式与 Clippy 严格检查 | 8/8 项 Rust 测试通过，含上述 7 项和桌面 SQLite 用例。34/34 项 Node 集成测试通过，无跳过。[桌面和权限](../../../native/memory/tests/desktop.test.mjs) · [工作与长期记忆](../../../native/memory/tests/handoff.mjs) |
| `npm run typecheck`、`npm run audit:omni-controls`、Vite 生产构建 | 类型检查通过。89 个 TSX 文件中，原生控件 573/573、自定义交互控件 97/97。生产构建完成，保留部分产物超过 500 kB 的提示。测试打包器提醒原有中英文 MCP 文案的 loaded 键重复 |
| 隔离 HOME 执行 `node --test --test-concurrency=1 --test-timeout=90000 electron/*.test.mjs` | Electron 回归 954/954，无跳过 |
| [桌面窗口](../../../scripts/verify-memory-window.cjs)配合从 ZIP 解压的程序 | 9/9 组通过。实际编译后的页面、preload、受限 IPC 和 Rust 助手，合成项目及聊天。覆盖列表与分页、私有草稿、历史、拆分合并、接入断开、旧库、工作进度摘录、无记忆对话、深浅色、360 px 英文空项目、拒绝其他窗口或子框架请求 |
| Agent 模式模板 | 新测试先复现旧版仍要求每轮写日报的问题。改后核对中英文模板、手写小写索引、重复初始化、带 CRLF 的旧版标记区、已自定义的段落及无记忆对话。宿主按需替换默认提示，原文件保持不变 |
| 与旧命令对照 | 同一合成库 45 条已共享记录，旧程序和包内新版分别执行 19 组 `search`、`prime`、`context`、`goals`、`read` 调用。成功结果逐项比对 JSON，错误比对退出码，19/19 一致。此结果不覆盖原版全部桌面行为 |
| [Dream 来源](../../../scripts/verify-memory-dream.mjs) | 临时 Unix 套接字模拟 v2 提供端，验证仅展示已提交内容、删除、身份变更、旧链接迁移、撤销及异常套接字。未读取真实 Dream 私有库 |
| 迁移与失败恢复 | 临时旧库八表、外置库失联、日报备份重试、手写索引保留、重建索引、旧版本冲突、第二端失败、移位后修复和撤回指纹重放均有回归。正式旧库未执行写入或切换 |

先前回归中 6 个测试文件的加载器从测试文件位置解析嵌套模块，导致 52 项失败。改为按被加载模块的位置解析，相应断言保留。一次并行回归在 Next.js 锁文件进程枚举用例失败，另一次调试版 Hook 调用超时。保留断言，复跑记忆套件和串行回归均通过。正式验收应另测高负载时序。

## 画像预览

按用户指定范围读取 12 份资料，核对来源在读取前后的摘要和私有副本正文。保留原文，补充浏览所需的标题、类型和分类。单独的个人库有 12 条长期记忆、0 条共享，CLI 目录 0 条。实际 AgentOS 窗口通过包内助手读取，独立只读预览核对筛选、深色和窄窗。跨端交接只测试合成资料。画像预览未发起网络请求。

本页只附合成示例。[明亮窗口](screenshots/desktop-light.png) · [深色工作记忆](screenshots/work-dark.png)。个人库、正文、交互预览和真实截图保存在本机隔离目录，不随代码或安装包分发。

## 真实进程与模拟边界

[客户端复测脚本](../../../scripts/verify-memory-clients.mjs)启动实际 Codex 0.177.3 与 Claude Code 2.1.314 进程，模型响应由本机回环脚本提供。进程调用移位后 ZIP 内的命令和 Skill。使用合成内容，未调用付费模型。

- 未发起保存工具调用时，正常收尾和输入事件完成 Codex → Claude Code → Codex 双向交接。独立一组工具测试让 Codex 写入长期记忆，Claude Code 加载 Skill 并读回。
- Codex 枚举出 3 个初始未信任的命令。自动测试仅在隔离进程内临时放行。未替用户修改信任状态。固定回复只能验证执行链路，不能证明真实模型会主动调用。
- agy 1.6.4 的协议样本通过。实际 ACP 进程初始化成功，隔离账号创建会话返回 `Authentication required`，未完成真实交接。
- 每种事件各启动 20 次独立 release 进程。SessionStart、UserPromptSubmit、Stop 的中位数分别为 5.2、16.6、15.8 ms，P95 分别为 6.6、19.0、18.9 ms。仅代表本机合成样本。

## 双仓与安装包

1. [离线构建测试](../../../scripts/verify-memory-package.mjs)使用两个临时空目录和已有 Cargo 依赖缓存。上游缺失或 Skill 被改都会在编译前失败。恢复锁定内容后成功构建。移除两处测试源码副本，再用空 PATH 运行两个程序并验证权限和交接。
2. 使用 `--mac zip --publish never` 生成 arm64 测试包，解压至含中文和空格的新目录。比对原包和移位后的记忆目录，复测架构、执行权限、两个程序的本机签名校验、脱离 AgentOS 的读写和交接。整包未做正式签名或公证。
3. 盘点 asar 内 16,474 个条目和 Resources 下 302 个文件。记忆目录仅含 `userbank-memory`、`agentos-memory-desktop`、`skill/SKILL.md`、`skill/references/organize.md` 和 `LICENSE`。检查路径及构建输出，12 份原文的完整字节与 JSON 转义版本匹配数为 0。未带入个人库、来源目录、客户端配置或 Rust 源码。

| 本地测试产物 | SHA-256 |
|---|---|
| AgentOS-Mac-0.1.17-Installer.zip | `a9860979dc66c574f755017a24e26c364c1b89c8e4a6723e7c9a610abf5f7b57` |
| userbank-memory | `5f9d0dae9e2f4ab19b3b1bf48a5619fe266fb57a31e870513583d384e80fe472` |
| agentos-memory-desktop | `77dc63fd64353132c80f7833b3ae3f12ab285f7609cd2b6bc9090c88b37b45cd` |

## 尚未签发

先固定并提供可从构建环境获取的上游版本，再冻结双仓候选。完整旧版桌面与混合库对照、三端普通用户授权和模型自主调用、实际 Dream、整理与引用策略、Windows 实包、macOS 正式签名公证、安装升级与回退另见[剩余工作](TODO.md)。38 项切换前检查交独立验收者执行，A23–A24 留待通过后现场核对。
