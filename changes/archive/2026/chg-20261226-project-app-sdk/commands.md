# 验收命令与复现条件

仅对本次 [受验版本](verification.md) 有效。使用合成资料和独立临时目录。先在隔离检出中安装仓库锁定的依赖，使用 `npm run typecheck`、`node electron/omni-control-audit.mjs` 和 `node_modules/.bin/vite build`。本机保留原始调用脚本与运行记录，路径为 `test-results/project-app-sdk/c65fcf1460/`。其中 `drivers/` 记录当时的机器环境和目录结构。

## 主回归和阅读套件

以下命令分开执行。第二组有部分文件也在第一组内。使用临时 HOME 和 TMPDIR，避免使用个人资料。

```sh
AGENTOS_LONG_SERVICE_TEST=1 node --test --test-concurrency=4 electron/*.test.mjs scripts/project-app/guest/*.test.mjs scripts/project-app/web/*.test.mjs scripts/project-app/isolate/*.test.mjs examples/project-app-sdk/*.test.mjs examples/project-apps/*.test.mjs integrations/intelligent-pages/*.test.mjs
find integrations/intelligent-pages -name '*.test.mjs' -print0 | xargs -0 node --test --test-concurrency=3
node scripts/verify-project-app-live.mjs --dry-run
```

## 隔离桌面与浏览器

1. 用 `node examples/project-apps/prepare.mjs "$PROJECT_APP_FIXTURES" --all` 生成完整临时资料，基础样例另用 `--basic` 输出到另一目录。测试用 npm 缓存须已包含 Web 示例锁定包。设置 `PROJECT_APP_NPM_CACHE`、`PROJECT_APP_TEST_BACKGROUND=1`、`PROJECT_APP_EXERCISE=1`，每组使用不同的 `PROJECT_APP_EVIDENCE` 与临时目录。
2. 以 `node_modules/.bin/electron scripts/verify-project-app-command.cjs` 检查默认模型。其余见[开发运行表](evidence/dev/runs.tsv)与[包内运行表](evidence/package/runs.tsv)，同类脚本用任务名替换 `command`。其中 `window` 用基础资料，`linked` 用 `node scripts/verify-project-app-linked.cjs`，`research-web` 和 `research-native` 使用 `scripts/verify-project-app-research.cjs`，后者加 `--native`。合成开发试作 `author` 采用先前由独立助手编写的项目。连续两轮的 `dev-loop` 则重新创建空项目，经本地 ACP 桥递交给独立助手。此两项需原试验环境。
3. 离线 Apple Silicon 包使用 electron-builder 的目录构建，`PROJECT_APP_TEST_RESOURCES` 指向 `AgentOS.app/Contents/Resources`。运行 `node scripts/check-project-app-package.mjs "$PROJECT_APP_TEST_RESOURCES"` 检查包内资源和编译。开发版不设置该变量。
4. 为 `node scripts/project-app/web/verify-panel.mjs` 指定本机 Playwright 和无头 Chromium，使用 `PLAYWRIGHT_PACKAGE` 和 `CHROMIUM_EXECUTABLE_PATH`。该矩阵使用合成 SDK，不会消耗模型额度。报告页另用无头 Chromium 检查 320、390、768、1280 像素的浅深主题。

## 仅在明确同意使用登录状态和计费时运行

真实模型试验只发送合成材料，不给模型开放工具。用 `node_modules/.bin/electron scripts/verify-project-app-research.cjs --live codex --local-login` 运行 Web，原生在 `--live` 前加 `--native`，每个界面最多 2 次请求。执行 `node scripts/verify-project-app-live.mjs --live codex --local-login` 验证模型、技能、Bot、选人和点名，本次 9 次请求。真实服务的延迟、用量与答案会变动。
