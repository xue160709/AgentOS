# 设置新手体验 · 独立正式验收

2026-12-31，macOS，AgentOS 桌面应用。依据[修订 1 的验收场景](ExampleMapping.md)执行。用户选择独立正式验收通过后归档。

**通过 7 组共 13 个场景，另通过 2 条项目选取补测。0 项失败，0 项阻塞，0 项跳过。** [独立逐项判定](evidence/independent/verdict.md) · [看 11 组改前改后](view.html) · [12 项问题及判断依据](PainPoints.md)

## 验收对象和方法

- 固定版本 `51f03ae783e49890a253d721f9e0f692ee147af8`，树 `ab16758aed78c8aa4c3be7e17c4b26410fc0df37`。以 `48ca620ddce4e30f24dc034932154825559b50fb` 为基线，在独立副本中只纳入本次实现、测试及验收合同。开始与结束均复查版本及工作区，[4 个构建文件](evidence/dist.sha256)均匹配。
- 使用独立验收者的 4 组全新 Electron 资料目录，均从主窗口进入全局设置。经坐标命中检查、点击、按键、界面读回及本地文件交叉确认，4 组进程均退出 0。包含 74 张截图、22 个布局采样点和 [123 项摘要](evidence/independent/evidence.json)。在归档目录运行 `python3 evidence/independent/check-evidence.py` 即可只读复核。
- [首轮](evidence/first-verification.json)固定版本 `01bf8d80649d1cf7790b8e4b9ec3085035b881c6` 已通过 13 个原定场景。补测「新增项目」发现原模板路径误判，修复后重新构建并独立全量复验。此处结果均以最终固定版本为准。项目选择问题的[根因、对照与回归](evidence/project-selection/README.md)单独记录。
- 改前及迭代中另用可见应用窗口实际操作，改后在最终版本重新截图。报告保留 42 张关键截图，包含 11 组等尺寸对照。原始画面取自本轮修改前的工作区，含当时已有的并行改动。新增项目一组专门对照两次固定版本。详见[每张图的来源和尺寸](evidence/gallery.json)。

## 功能证据

| 验收项 | 结论 | 可直接复核的结果 |
| --- | --- | --- |
| AC-01 · 2 个 | 通过 | [查找护眼](screenshots/after-find.png)后按回车，[聚焦开关](screenshots/after-located.png)但没有修改值。[无结果](screenshots/after-none.png)能清空或按 Esc 恢复分类，能返回应用。 |
| AC-02 · 1 个 | 通过 | [首屏](screenshots/after-models.png)说明只需一个聊天工具，Git、自备模型可选。打开添加后取消，账号无写入，焦点回入口。补测 OpenAI [费用提示](screenshots/after-privacy.png)与[窄窗](screenshots/after-narrow-form.png)。 |
| AC-03 · 2 个 | 通过 | 打开护眼后[重开](screenshots/after-stored.png)，界面和文件一致。模拟[写入失败](screenshots/after-retry.png)后保留原值，再次修改成功。语言重启提示、独立语音保存可辨。 |
| AC-04 · 2 个 | 通过 | [内置模式](screenshots/after-native.png)收起自选配置。免密钥服务可以测试，Brave [缺密钥](screenshots/after-brave.png)及[回访](screenshots/after-brave-return.png)都在字段前说明。填写后[默认遮挡](screenshots/after-masked.png)，切换服务不沿用结果，回访可读回已存配置。 |
| AC-05 · 3 个 | 通过 | [工具连接](screenshots/after-empty.png)和[项目助手](screenshots/after-assistant.png)空页各自说明用途。有项目时能看到[使用范围](screenshots/after-project.png)与[示例](screenshots/after-example.png)。[微信](screenshots/after-weixin.png)、[网站](screenshots/after-websites.png)在授权前可理解下一步。 |
| AC-05 · 额外 2 条 | 通过 | [工具连接](evidence/independent/connect/05-after-reload.png)与[项目助手](evidence/independent/assistant/05-after-reload.png)均通过取消、选取真实临时目录、应用内重开和重新加载。项目 ID、目录、名称、标记文件和当前分类已核对。 |
| AC-06 · 2 个 | 通过 | [版本更新](screenshots/after-updates.png)没有重复版本号或不可用的入口。两种清理均先说明影响，[确认框](screenshots/after-confirm.png)默认聚焦取消，退出未清理。 |
| AC-07 · 1 个 | 通过 | 独立检查中英文、深浅色、宽窄窗及键鼠切换。补充走查[顶栏导航](screenshots/after-menu.png)、[360 像素英文](screenshots/after-language.png)、[深色](screenshots/after-dark.png)和[200% 缩放](screenshots/after-zoom.png)。 |

## 开发自检与扩展回归

在相同冻结版本运行。以下与正式用户场景分开统计。项目没有通用 `npm run lint` 或 `npm test`，按已有 TypeScript、Vite、Node 和 Electron 入口执行。

| 操作 | 结果 | 证据 |
| --- | --- | --- |
| `npm run typecheck` 与 `node_modules/.bin/vite build` | 退出 0 | [类型](evidence/typecheck.log) · [渲染层、主进程和预加载构建](evidence/build.log)。Vite 提醒有大于 500 KB 的分包，未做发行打包。 |
| `node scripts/verify-settings-autosave.mjs --experience` | 退出 0 | [偏好读取和写入错误、密钥排序与测试、更新过程](evidence/feedback.log)，受控接口。 |
| Electron 完整应用补测 | 4 组退出 0 | [52 个页面状态](evidence/window-checks.json)及[脚本输出](evidence/gallery.log)，已检查的控件与主体无横向溢出。[账号弹窗](evidence/more.log)在 390 像素窗口内为 342 像素宽。[两条文件夹选取](evidence/project-selection/README.md)核对落盘。 |
| 工作区和项目选择 | 53/53，退出 0 | [测试输出](evidence/workspace.log)，包括新增两条路径测试。 |
| 工具连接、语音及界面操作 | 63/63，退出 0 | [测试输出](evidence/interaction.log)。 |
| 设置、首页、账号与桌面桥接 | 137/138，退出 1 | [复跑输出](evidence/regression.log)。[第一次运行](evidence/regression-sandbox.log)还遇到 3 项本机回环端口受限。允许测试监听本机回环后，3 项均通过。 |
| 对照报告 | 退出 0 | [桌面与窄窗交互检查](evidence/report.log)。各复核 22 个改前改后状态和 21 个截图放大入口，包括原始大小和适应窗口。 |

### 唯一未通过的扩展测试

`electron/first-use-navigation.test.mjs:48` 的首页空态断言（第 61 行）要求侧栏不出现一组快捷控件。实测在本次验收版本及未修改的 `48ca620` 都失败。[基线](evidence/baseline-nav.log)运行该文件 7/8，[失败内容比对](evidence/regression-summary.json)中两次实际 DOM 断言文本的 SHA-256 相同。该项属于首页快捷入口，与 7 组设置验收分开记录。未修改首页或放宽断言。三组扩展测试合计 253/254。

### 可重跑命令

使用仓库根目录的 zsh 或 bash 和本地已安装依赖。命令分别对应上表三个测试集，最后一组需要本机回环端口。

```bash
node --test --test-concurrency=2 electron/{settings-project-path,workspace-commands,chat-workspace-store}.test.mjs
node --test --test-concurrency=2 electron/{omni-control-coverage,omni-discovery,omni-bridge,claude-agent-runner-mcp,mcp-connections,voice-reliability}.test.mjs
node --test --test-concurrency=2 electron/{auto-save,ui-locale-keys,style-layering,desktop-seam,omni-catalog,omni-readback,app-updater,agent-mode-settings-store,claude-agent-runner-web-search,shared-models,claude-agent-settings,first-use-navigation,first-use-models,cli-activity}.test.mjs
```

## 交付版本与并行工作

[验收 Git 包](evidence/settings-ux.bundle)包含相对基线的两次隔离提交，已在另一份本地裸仓中还原并核对[文件清单](evidence/implementation.sha256)、验收合同与树。[还原结果](evidence/restore-check.txt) · [提交记录](evidence/commit.txt)。如需复核，请在包含基线的独立副本内读取 `refs/heads/verify/settings-ux`。当前协作分支没有因本任务提交或推送。

[工作区比对](evidence/working-copy-check.json)覆盖 23 个实现及测试文件。比对时，13 个完全一致，6 个另有控件标注，2 个共享外壳文件另有并行开发，2 份语言表中本次中英文改动逐键吻合。共享外壳仅核对本次增量。正式验收针对上述固定提交，不代表当前其他改动也获得验收。

## 证据边界

真实运行的桌面应用使用合成项目和临时资料。正式自动化使用隐藏窗口与模拟焦点。文件选择、一次偏好写入失败及一次搜索成功使用受控替身，语言选择后重载渲染层。应用内真实项目创建和本地保存与重读未替换。更新下载等状态另由受控组件测试覆盖。测试中的版本号 30.5.1 来自 Electron 宿主，系统快捷键注册、登录项、外部打开、联网与数据清理受隔离限制。

没有招募真实新手，困惑程度是走查推断。未执行真实安装、登录、第三方配对、付费搜索、系统授权、数据清理、安装更新、发行或跨平台真机验证。
