# AgentOS 桌面记忆适配器

AgentOS 负责桌面界面、IPC、本机授权、历史审批、只读来源、日期迁移与旧 SQLite。`MixLabPro/userbank-core` 的 `cli/` 独立维护 UserBank CLI、Rust 共享内核、跨客户端 Hook 和 Skill。`userbank` 是原桌面应用，`userbank-core/engine` 是现有 0.4 入口。两者保留，不用作新版构建输入。

## 开发与打包

准备两个工作树。默认将 `userbank-core` 与 AgentOS 放在同一父目录。也可设置 `USERBANK_CORE_DIR` 指向含 `cli/` 的仓库根目录。开发机需要 Rust 1.89 或更新稳定版、Cargo、平台 C/C++ 编译器及项目 Node 依赖。安装用户无需这些工具和源码。

```sh
# 在 userbank-core/cli 中独立验证
cargo test --locked
cargo build --release --locked

# 在 AgentOS 根目录验证两个仓库的集成
npm run test:memory
cargo fmt --manifest-path native/memory/Cargo.toml --all --check
cargo clippy --manifest-path native/memory/Cargo.toml --workspace --locked --all-targets -- -D warnings
npm run build:memory
npm run verify:memory:package
```

[上游校验脚本](../../scripts/userbank-core.cjs)读取 [userbank.lock.json](userbank.lock.json) 的版本和内容摘要。文件名按固定顺序排列，文本统一 LF。范围限新版清单、Cargo.lock、许可证、Rust 源码与测试及 Skill。验证通过才暂存到已忽略的 `target/userbank-core/`。此目录由构建生成，修改应在上游 `cli/` 进行。`cargo clean` 后先运行 `npm run build:memory -- --debug` 再直接执行 Cargo。

[构建脚本](../../scripts/build-memory.mjs)用同一版本的 Rust 库和 AgentOS 的 Cargo.lock 构建两个入口。`npm run dev` 选择调试版。`npm run build:local`、`npm run build` 和 `npm run release` 选择发布版。只在获准发布时运行后者。打包前校验源版本、架构与权限，打包后在临时 HOME 和空 PATH 下执行包内程序。

`npm run verify:memory:package` 在两个空目录模拟独立工作树。先确认缺少上游和篡改 Skill 会阻断，再用本机 Cargo 缓存离线构建。删除测试所用的两个源码目录后复测读写与跨端交接。

## 升级步骤

1. 在 UserBank Core 的 `cli/` 独立修改、测试，检查对旧命令、Markdown、授权和本机状态的兼容性。正式发布前确保上游版本可被 CI 读取。
2. 将 `USERBANK_CORE_DIR` 指向要采用的检出版本，核对变更后明确执行 `npm run memory:pin`。该命令只更新上游锁，普通构建不会自动接受新版本。Cargo 依赖变动时同步复核桌面 Cargo.lock。
3. 运行上述集成和离线验证。发布工作流检出 `MixLabPro/userbank-core` 的 `cli/`，可用仓库变量 `USERBANK_CORE_REF` 选择对应提交或标签。默认读取 main，再以锁定的摘要为准。上游私有时配置仅读取该仓库的 `USERBANK_CORE_READ_TOKEN`。不在源码中保存凭据。
4. 构建目标平台安装包。确认每端更新配置后仍能工作。退回时用匹配的上游版本和锁文件，保留新数据及撤回指纹。

## 两个程序

- `userbank-memory` 保留旧命令名，供终端、Skill 和 Hook 使用。按授权查询、提议、直接变更及交接。没有记忆 MCP、HTTP 或后台服务。
- `agentos-memory-desktop` 只供 Electron 主进程按次调用，入口为 [src/desktop/main.rs](src/desktop/main.rs)。管理能力不注册为外部工具。主窗口 IPC 校验来源。请求标识只匹配桌面调用，同一系统账号下的文件访问仍由操作系统权限控制。
- `memory/` 在 asar 外，包含两个程序、Skill、按需整理指南和许可证，不放仓库、Cargo 缓存、真实资料或接入配置。客户端使用包内绝对路径，移动后在「记忆 → 更多」修复。普通用户仍需在客户端核对命令信任和读写许可。

## 复测本地候选包

macOS 下 `RESOURCES` 指向 `AgentOS.app/Contents/Resources`，Windows 下指向 `resources`。客户端脚本需要真实安装的 Codex、Claude Code 和可用回环地址。Dream 检查使用临时 Unix 套接字。

```sh
npm run verify:memory:package -- "$RESOURCES"
MEMORY_TEST_RESOURCES="$RESOURCES" npm run verify:memory:ui
npm run verify:memory:clients -- "$RESOURCES"
node scripts/verify-memory-dream.mjs "$RESOURCES"
```

回归使用临时工作区和合成资料。真实进程配合本机脚本指定的模型回复，单独验证工具行为，不能证明模型自行选择的概率。旧系统切换和正式配置修改需另行通过[独立验收](../../changes/active/chg-20261226-userbank/ExampleMapping.md)。

[产品方案](../../changes/active/chg-20261226-userbank/product.md) · [命令、权限和迁移](../../changes/active/chg-20261226-userbank/memory-engine.md)
