# 新手设置界面 · 第二次独立正式验收

**2026-12-31（UTC+8）正式判定 PASS。13 个合同场景与 2 条新增项目补测全部通过，0 失败，0 阻塞，0 跳过。4 个进程均退出 0，共 74 张截图。**

本次界面验收使用 project-verify，覆盖 chg-20261231-settings-ux 的 ExampleMapping.md revision 1。AC-05 第一条含两个不同的 Given，合计 7 项、13 个场景。两条新增项目路径作为 AC-05 的加测。静态验证由主会话统一执行，本文只记录界面验收。

- verify_commit 为 51f03ae783e49890a253d721f9e0f692ee147af8，tree 为 ab16758aed78c8aa4c3be7e17c4b26410fc0df37，合同 Git blob 为 df047441796f230f35807639e0808f3dbc57b9e7。
- 仅使用固定提交的独立副本及 [构建摘要](build.sha256)。运行前检查提交、树、工作区、修订、合同对象与每项产物摘要；退出后复核提交、树和工作区。
- 使用实际 Electron 主进程、preload 和 renderer，每趟新建隔离的 HOME、应用配置与会话目录。通过主窗口全局设置按钮和设置分类进入各页，没有直接修改路由。使用 Chromium 坐标输入与按键事件，点击前核对实际命中目标。截图由 Electron capturePage 获取。自动化属于本次验收证据，未接入项目 CI。

## 运行索引

| 独立窗口 | 命令 | 版本与执行证据 |
| --- | --- | --- |
| 完整常用流程 | node launch.cjs main primary | [版本](main/version.json) · [产物](main/manifest-check.log) · [日志](main/electron.log) · [退出](main/result.json) · [隔离](main/isolation.json) |
| 工具连接空态 | node launch.cjs connect empty-mcp | [版本](connect/version.json) · [产物](connect/manifest-check.log) · [日志](connect/electron.log) · [退出](connect/result.json) · [隔离](connect/isolation.json) |
| 项目助手空态 | node launch.cjs assistant empty-agent | [版本](assistant/version.json) · [产物](assistant/manifest-check.log) · [日志](assistant/electron.log) · [退出](assistant/result.json) · [隔离](assistant/isolation.json) |
| 多语言窗口 | node launch.cjs layout compact | [版本](layout/version.json) · [产物](layout/manifest-check.log) · [日志](layout/electron.log) · [退出](layout/result.json) · [隔离](layout/isolation.json) |

## 场景判定

| 场景 | 判定和观察 | 日志与关键截图 |
| --- | --- | --- |
| AC-01 导航查找 | PASS。常用、连接与项目、系统三个分组可见。查找设置区别于联网搜索。输入护眼按回车进入常规，焦点落在护眼开关，开关与落盘值均保持关闭。 | [动作和焦点](main/AC-01-find.jsonl) · [查找](main/01-find.png) · [定位](main/01-located.png) |
| AC-01 空结果 | PASS。无匹配时提供语言、模型两个建议。分别用 Escape 和清除按钮恢复分类，返回应用再重新进入设置。 | [动作](main/AC-01-empty.jsonl) · [空结果](main/01-empty.png) · [恢复](main/01-restored.png) · [返回应用](main/01-returned.png) |
| AC-02 工具和账号 | PASS。四个聊天工具均未安装，首屏说明一个即可，Git 可跳过，个人模型可选，服务商可能收费。打开添加模型后取消，焦点回到触发按钮，账号数与写入次数均为零。 | [动作与账号](main/AC-02.jsonl) · [首屏](main/02-models-initial.png) · [添加模型](main/02-choose-provider.png) · [取消](main/02-cancelled.png) |
| AC-03 保存 | PASS。将护眼从关闭改为开启，离开重开后与 desktop-preferences.json 均为 true。界面说明语言需重启，实时语音密钥单独保存。 | [读写记录](main/AC-03-save.jsonl) · [重新打开](main/03-reopened.png) · [语音保存按钮](main/03-voice.png) · [重启提示](layout/07-zh-restart.png) |
| AC-03 失败重试 | PASS。对一次护眼偏好写入注入异常，界面提示未保存、保留原设置并可重试，开关与文件保持开启。再次操作成功，显示和磁盘均为 false，错误消失。 | [失败和重试记录](main/AC-03-error.jsonl) · [失败](main/03-failed-write.png) · [重试](main/03-retry.png) |
| AC-04 内置搜索 | PASS。默认选中 Claude Code 内置搜索，注明不影响本地文件与聊天查找，没有显示服务商、密钥、测试控件或内部代码。 | [记录](main/AC-04-native.jsonl) · [默认页](main/04-native.png) |
| AC-04 自选服务 | PASS。DuckDuckGo 免密钥可测试，受控返回两条结果。切到 Brave 后旧结果消失，输入区说明缺密钥，测试禁用。输入虚构内容后默认遮挡。切回内置收起配置，离开重开仍为内置。重新选择自定义恢复 Brave 和原值。再次切页仍保留，切到 Tavily 没有误用上一个服务的密钥。 | [完整记录](main/AC-04-custom.jsonl) · [模拟结果](main/04-no-key-connection.png) · [缺密钥](main/04-missing.png) · [内置收起](main/04-native-again.png) · [重开](main/04-custom-reopened.png) |
| AC-05 无项目 | PASS。两个全新目录均从首次引导点击「先用 Bot 和群聊」进入。两页分别说明外部工具、助手偏好与角色的用途，均可点击新增项目。取消文件选择后仍留在各自分类，项目列表和磁盘项目数均保持为空。 | [工具记录](connect/AC-05-empty-mcp.jsonl) · [工具空态](connect/05-empty-mcp.png) · [工具取消](connect/05-picker-cancel.png) · [助手记录](assistant/AC-05-empty-agent.jsonl) · [助手空态](assistant/05-empty-agent.png) · [助手取消](assistant/05-picker-cancel.png) |
| AC-05 当前项目 | PASS。以包含 CodeX-UI-Template 的绝对路径载入合成项目「山海杂志」。MCP 提示添加时可指定使用项目，助手明确只作用于此项目的 Agent 模式，并说明所填内容会发给模型。 | [主页](main/00-start.png) · [工具记录](main/AC-05-mcp.jsonl) · [工具](main/05-mcp.png) · [助手记录](main/AC-05-agent.jsonl) · [助手](main/05-agent.png) |
| AC-05 微信和网站 | PASS。微信离线时说明本人扫码、内容会发往当前模型、回复会传回手机，提供重新获取二维码的入口。网站页说明由网站发起、核对地址、选择项目，并提示网站能收到任务进度和 AI 回复。 | [微信记录](main/AC-05-weixin.jsonl) · [微信](main/05-weixin.png) · [网站记录](main/AC-05-website-bindings.jsonl) · [网站](main/05-website-bindings.png) |
| AC-06 更新 | PASS。页面明确本构建不支持应用内检查或安装更新，无不存在的操作指引，版本值仅出现一次。 | [记录](main/AC-06-update.jsonl) · [更新状态](main/06-updates.png) |
| AC-06 安全操作 | PASS。工作区和模型账号两项均提前标明清理和保留范围，确认界面警告无法恢复。分别取消后，清理 IPC 次数为零，磁盘项目列表、标记文件和护眼偏好保持不变，返回主页后项目仍在。 | [磁盘与操作记录](main/AC-06-developer.jsonl) · [执行前](main/06-developer.png) · [工作区](main/06-confirm-0.png) · [模型账号](main/06-confirm-1.png) · [返回](main/06-safe-return.png) |
| AC-07 可达性与适配 | PASS。中文浅色宽窗、中文深色窄窗、英文深色宽窗、英文浅色窄窗。鼠标和 Enter、Tab、Shift+Tab、Escape 可定位、切换和返回。窄窗菜单在定位后收起，目标与返回按钮焦点可辨。1280×820 与 640×680 两档共 22 个布局采样点，未测到关键文字或主内容横向溢出。 | [中文记录](layout/AC-07-zh.jsonl) · [切换语言](layout/AC-07-locale.jsonl) · [英文记录](layout/AC-07-en.jsonl) · [键盘菜单](layout/07-zh-keyboard-menu.png) · [查找焦点](layout/07-zh-compact-focus.png) · [英文窄窗](layout/07-en-light-models.png) · [返回焦点](layout/07-en-return-focus.png) |

## AC-05 补充验证

两次都在各自的空态页面点「新增项目」，第一次取消，第二次返回全新目录的绝对路径。选取后检查当前分类及项目名称，再检查真实工作区文件中的 activeProjectId、项目路径、项目数量与标记文件。随后返回主窗口，再次进入设置，最后从主窗口重新加载渲染进程并重新进入设置。三次检查中每个目录始终只有一个项目，项目 ID 不变。

| 设置入口 | 实际结果 | 证据 |
| --- | --- | --- |
| 工具连接 | PASS。创建「海盐读书会」后保留工具连接页，当前项目为 project-myaejemr-djz8ir。 | [选取与落盘](connect/AC-05-empty-mcp.jsonl) · [添加后](connect/05-added.png) · [主窗口](connect/05-back-in-app.png) · [重开](connect/05-reopened.png) · [重载后](connect/05-after-reload.png) |
| 项目助手 | PASS。创建「山麓编辑部」后保留项目助手页，当前项目为 project-myaejqe0-4jx4hg。 | [选取与落盘](assistant/AC-05-empty-agent.jsonl) · [添加后](assistant/05-added.png) · [主窗口](assistant/05-back-in-app.png) · [重开](assistant/05-reopened.png) · [重载后](assistant/05-after-reload.png) |

## 隔离范围与核验方式

- 文件选择将 Electron 的 dialog.showOpenDialog 换成受控返回，仅在实际应用请求选择项目文件夹时返回取消或指定路径。目录真实存在，绝对路径均在独立证据目录内且包含 CodeX-UI-Template。项目创建、持久化、读取与旧示例迁移都使用实际应用代码，未操作真实项目。未验证系统原生选择器的交互。
- 使用受控 IPC 注入一次护眼写入失败、一次 DuckDuckGo 成功结果。其他偏好、搜索服务选择及虚构密钥用实际本地存储保存和重读。未登录或授权，未发送真实外部搜索、计费、安装、执行清理或更新。离线拦截导致微信显示连接失败。全局快捷键注册、登录项和外部应用调用均隔离。
- Electron 窗口隐藏，模拟获得焦点并补全不透明背景。没有验证原生窗口焦点与桌面材质。语言变更通过标准 select 事件，选择稍后再重新载入渲染进程，未重启安装包。更新页显示 30.5.1 是开发运行时版本，本次未验证发行包版本号。个别进程出现 GPU helper 沙箱告警，记录中没有渲染进程崩溃或错误，已复核关键截图。
- 自动化脚本包括 [启动隔离](launch.cjs)、[主要场景](suite.cjs)、[新增项目](add-project.cjs) 和 [多语言窗口](compact.cjs)。离线包仅需 [证据清单](evidence.json) 与其 sha256 字段下列出的相对路径文件。保留层级后运行 python3 check-evidence.py 即可只读复核。该[核验脚本](check-evidence.py)检查文件摘要、版本、运行退出码、截图、日志、链接及两个项目的保存记录，不依赖原仓库、构建目录或运行数据。
