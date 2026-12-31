# PainPoints — 项目首页与应用内的语音直达

> 2026-12-31（北京时间） · SIMULATED · 11 个按工作任务分工的子代理，另 1 个子代理在未看命令规则的情况下模拟初次使用。涉及项目交接、值班、核稿、排期、研究、开发、协作和管理等情境。  
> 没有 E1 真人访谈或行为样本。原话与角色为 E4 模拟，动机和影响为 E3 推断。E2 来自隔离环境下的应用回放、手动对照和代码核对。全文属于 agent_proposal 调查候选，不构成产品承诺。  
> [按原话、动机和界面搜索，查看截图](view.html) · [128 项 CSV](问题清单.csv) · [证据与裁决记录 §5](exploration.md#evidence) · [逐句回放](回放记录.jsonl)

## 1. 一句话结论

语音能打开任务卡、启动限定范围的搜索，也能整段填写草稿。交接、核稿时，用户往往想在现有内容上再做一步。比如只查某张卡的执行顺序、找回某条承诺的上下文，或只改已核对草稿里的一个日期。这一步没到，用户就得自己接手，还有选错对象或重做的风险。

## 2. 痛点总表（按用户影响排序）

按想完成的结果归并后保留 **128 项**。其中 110 项有手动操作后的界面变化，8 项只看到模拟服务收到请求，4 项只验证入口，3 项核对了可用按钮，3 项的手动路径仅据源码。全部原话均经语音窗口回放。需要授权或手动处理的 78 项、示例应用的 7 项和口语对照的 28 组另列。

影响按情境中的恢复成本判断。高影响 26 项，可能造成返工、对象混淆或关键步骤无法继续。中影响 90 项，需要中断任务、切换界面或多次操作。低影响 12 项，主要增加操作或查找成本。没有按出现频率加权。

编号可直接打开对应的场景、动机、原话、回执和验证范围。表中代码位置均按冻结副本标注。语音响应优先使用相同场景的复查结果，其次采用「只执行命令」基础回放。

| 编号 | 影响 E3 | 场景所在界面 | 没能直达的操作 | 模拟原话 E4 | 实际语音响应 | 手动证据 E2 | 手动路径定位 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [F002](view.html#F002) | 高 | 项目首页与侧栏 | 打开新增项目窗口 | “帮我打开新增项目的窗口。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppShellSidebar.tsx:1359` |
| [F004](view.html#F004) | 高 | 项目首页与侧栏 | 重新定位失联的项目文件夹 | “给项目里的素材文件夹重新选个位置。” | 没有匹配的本地命令 | 对照到界面 | `src/components/ProjectSettingsDialog.tsx:232` |
| [F006](view.html#F006) | 高 | 项目首页与侧栏 | 更换主文件夹 | “把新版设成这个项目的主文件夹。” | 没有匹配的本地命令 | 对照到界面 | `src/components/ProjectSettingsDialog.tsx:224` |
| [F043](view.html#F043) | 高 | 对话、历史与搜索 | 打开本机终端产生的只读对话 | “打开昨天在 Codex 终端里的那条「迁移预演」记录。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppShellSidebar.tsx:446` |
| [F044](view.html#F044) | 高 | 对话、历史与搜索 | 把本次搜索扩展到所有项目 | “把「灰度比例」这次消息搜索扩大到所有项目。” | 未能确定操作 | 对照到界面 | `src/components/AppSearchModal.tsx:689` |
| [F045](view.html#F045) | 高 | 对话、历史与搜索 | 让搜索结果包含已归档对话 | “搜「旧版下线」时把归档的对话也算上。” | 要求重新说明搜索范围 | 对照到界面 | `src/components/AppSearchModal.tsx:719` |
| [F046](view.html#F046) | 高 | 对话、历史与搜索 | 跳到搜索结果命中的原话 | “带我到第二条搜索结果那句原话的位置。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppSearchModal.tsx:526` |
| [F048](view.html#F048) | 高 | 对话、历史与搜索 | 从一条历史回复分出新对话 | “从最初那条方案回复分个新对话出来。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/Transcript.tsx:757` |
| [F052](view.html#F052) | 高 | 对话、历史与搜索 | 查看一条失败命令的错误原文 | “展开那条失败的命令，我要看报错原文。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/Transcript.tsx:890` |
| [F053](view.html#F053) | 高 | 对话、历史与搜索 | 查看指定子代理的详情 | “打开「兼容性检查」这个子代理的详情。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/SubagentPanel.tsx:44` |
| [F060](view.html#F060) | 高 | 输入框与草稿 | 重新加载输入框模型列表 | “重新加载一下输入框的模型列表。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ChatPage.tsx:3360` |
| [F065](view.html#F065) | 高 | 输入框与草稿 | 引用其他对话中的指定消息 | “把「排期评审」里说定交付日的那一条单独引用过来。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ComposerReferenceDialog.tsx:35` |
| [F067](view.html#F067) | 高 | 输入框与草稿 | 只移除一张待发图片 | “把草稿上那张旧报价.png 拿掉。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ChatPage.tsx:2645` |
| [F072](view.html#F072) | 高 | 输入框与草稿 | 在原处重试读取本机草稿 | “再试一次，加载这个对话的本机草稿。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ChatPage.tsx:3348` |
| [F073](view.html#F073) | 高 | 输入框与草稿 | 清除未恢复的引用 | “把这份草稿里恢复不了的引用清掉。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ChatPage.tsx:3351` |
| [F077](view.html#F077) | 高 | 文件与改动审核 | 预览指定目录里的同名文件 | “把周五定稿下面的议程打开给我看。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppFileTreePane.tsx:264` |
| [F080](view.html#F080) | 高 | 文件与改动审核 | 保留搜索词并改为选文件查正文 | “留着隔周回访这个词，让我选一份文件查正文。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppSearchModal.tsx:744` |
| [F082](view.html#F082) | 高 | 文件与改动审核 | 沿用原筛选条件重新搜文件 | “按刚才的范围重新搜一次移交清单。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppSearchModal.tsx:770` |
| [F083](view.html#F083) | 高 | 文件与改动审核 | 在当前预览里查找正文 | “在这份说明书里找一下离线保存。” | 要求重新说明搜索范围 | 对照到界面 | `src/components/ProjectFilePreviewOverlay.tsx:144` |
| [F086](view.html#F086) | 高 | 文件与改动审核 | 逐行比对指定文件的改动 | “给我看看退款规则这份稿子具体改了哪几行。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/Transcript.tsx:1209` |
| [F093](view.html#F093) | 高 | 右侧工具与预览 | 为终端选定启动目录 | “把这个终端的启动目录选成后端。” | 没有匹配的本地命令 | 对照到界面 | `src/components/SideTerminal.tsx:98` |
| [F107](view.html#F107) | 高 | 右侧工具与预览 | 只重试关联网页的预览 | “单独重试加载这个网页的预览。” | 没有匹配的本地命令 | 对照到请求 | `src/components/RuntimeWorkspace.tsx:73` |
| [F114](view.html#F114) | 高 | Bot、群聊与协作 | 用原群聊成员开始再次邀请 | “调出重新邀请原成员的名单。” | 没有匹配的本地命令 | 对照到界面 | `src/components/collaboration/GroupComposer.tsx:466` |
| [F115](view.html#F115) | 高 | Bot、群聊与协作 | 把选中文字作为自主协作目标 | “把选中这段当成自主协作的目标。” | 没有匹配的本地命令 | 对照到界面 | `src/components/collaboration/Panel.tsx:133` |
| [F118](view.html#F118) | 高 | Bot、群聊与协作 | 沿用上一轮协作并补充条件 | “沿用上次协作的成员和问题，打开补充条件的地方。” | 被判为多个操作 | 对照到界面 | `src/components/collaboration/Panel.tsx:261` |
| [F124](view.html#F124) | 高 | 全局设置 | 打开自定义服务商表单 | “打开自定义模型服务商的添加表单。” | 没有匹配的本地命令 | 对照到界面 | `src/components/setting/ClaudeAgentSettingsPage.tsx:1209` |
| [F001](view.html#F001) | 中 | 项目首页与侧栏 | 展开首页项目列表看目录 | “展开首页上能看到路径的项目列表。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:180` |
| [F003](view.html#F003) | 中 | 项目首页与侧栏 | 在访达中选中项目目录 | “在访达里选中产品样机的项目文件夹。” | 没有匹配的本地命令 | 对照到请求 | `src/components/AppShellSidebar.tsx:556` |
| [F005](view.html#F005) | 中 | 项目首页与侧栏 | 给已有项目追加文件夹 | “给这个项目再加一个资料文件夹。” | 没有匹配的本地命令 | 对照到界面 | `src/components/ProjectSettingsDialog.tsx:205` |
| [F007](view.html#F007) | 中 | 项目首页与侧栏 | 从项目中移除一个关联目录 | “把外包初稿从这个项目的文件夹列表里拿掉。” | 没有匹配的本地命令 | 对照到界面 | `src/components/ProjectSettingsDialog.tsx:234` |
| [F008](view.html#F008) | 中 | 项目首页与侧栏 | 把项目拖到指定位置 | “把联调项目挪到设计项目下面。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppShellSidebar.tsx:307` |
| [F012](view.html#F012) | 中 | 项目首页与侧栏 | 隐藏一个项目技能 | “把旧版发布这个技能从项目侧栏藏起来。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppShellSidebar.tsx:605` |
| [F013](view.html#F013) | 中 | 项目首页与侧栏 | 按访问历史回到上个项目 | “退回刚才看的那个项目。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppShellSidebar.tsx:1468` |
| [F014](view.html#F014) | 中 | 项目首页与侧栏 | 将项目应用放进侧栏页面区 | “把值班台放到侧栏的页面区。” | 没有匹配的本地命令 | 对照到界面 | `src/components/ProjectSettingsDialog.tsx:305` |
| [F015](view.html#F015) | 中 | 项目首页与侧栏 | 关闭单个项目的新对话入口 | “把一期存档项目的新建对话入口关掉。” | 没有匹配的本地命令 | 对照到界面 | `src/components/ProjectSettingsDialog.tsx:307` |
| [F016](view.html#F016) | 中 | 项目首页与侧栏 | 把已登记网页设为首页 | “把验收清单这个网页设成项目首页。” | 没有匹配的本地命令 | 对照到界面 | `src/components/ProjectSettingsDialog.tsx:256` |
| [F017](view.html#F017) | 中 | 项目首页与侧栏 | 让项目重新继承全局模型 | “让这个项目以后跟着全局默认模型走。” | 没有匹配的本地命令 | 对照到界面 | `src/components/ProjectSettingsDialog.tsx:327` |
| [F018](view.html#F018) | 中 | 任务卡与技能 | 打开已有任务卡的编辑窗口 | “把夜间巡检这张任务卡的配置调出来。” | 只提供「打开任务卡 · 夜间巡检」 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:2067` |
| [F019](view.html#F019) | 中 | 任务卡与技能 | 配置首次执行时间与完成后间隔 | “给库存巡检设个定时，早上九点开始，每隔两小时跑一次。” | 只提供「打开任务卡 · 库存巡检」 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:2401` |
| [F020](view.html#F020) | 中 | 任务卡与技能 | 设定每次启动的执行轮数 | “把冒烟回归改成每次启动连跑三轮。” | 只提供「打开任务卡 · 冒烟回归」 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:2362` |
| [F021](view.html#F021) | 中 | 任务卡与技能 | 让任务按项目待办清单执行 | “让每日推进这张任务卡照着项目的待办清单做。” | 只提供「打开任务卡 · 每日推进」 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:2343` |
| [F022](view.html#F022) | 中 | 任务卡与技能 | 把多项技能编排为连续步骤 | “把周报整理改成提取要点、撰写周报这两步。” | 只提供「打开任务卡 · 周报整理」 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:2264` |
| [F023](view.html#F023) | 中 | 任务卡与技能 | 调整已有步骤的先后顺序 | “把月报里的数据校验挪到汇总前面。” | 只提供「打开任务卡 · 月报」 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:2287` |
| [F024](view.html#F024) | 中 | 任务卡与技能 | 只移除重复执行的那一步 | “去掉交付检查里第三步重复的生成摘要。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:2304` |
| [F025](view.html#F025) | 中 | 任务卡与技能 | 让各步骤复用同一条对话 | “让访谈分析的几个步骤共用一个对话。” | 只提供「打开任务卡 · 访谈分析」 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:2321` |
| [F026](view.html#F026) | 中 | 任务卡与技能 | 从卡片预览待办文件原文 | “在应用里预览待办卡对应的 TODO.md 原文。” | 只提供「打开任务卡 · TODO」 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:1575` |
| [F029](view.html#F029) | 中 | 任务卡与技能 | 为一个项目技能指定专用模型 | “让这个项目的终稿审校技能固定用 Sonnet。” | 没有匹配的本地命令 | 对照到入口 | `src/components/chat/ProjectHomeSurface.tsx:3118` |
| [F030](view.html#F030) | 中 | 任务卡与技能 | 按更新时间筛选任务记录 | “只看最近七天更新过的发布巡检任务记录。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppSearchModal.tsx:705` |
| [F031](view.html#F031) | 中 | 项目页面与开发 | 打开侧栏中的独立页面 | “把左边的值班日报调出来。” | 没有匹配的本地命令 | 对照到请求 | `src/project-app/PagePlugins.tsx:122` |
| [F033](view.html#F033) | 中 | 项目页面与开发 | 进入指定页面的子视图 | “切到运营日历里的周视图。” | 唯一候选是切换模型，周视图仍未选中 | 对照到界面 | `src/project-app/PagePlugins.tsx:150` |
| [F034](view.html#F034) | 中 | 项目页面与开发 | 修改页面在本机的显示名 | “把周刊那边的写作入口改叫周刊写作。” | 没有匹配的本地命令 | 对照到界面 | `src/project-app/PagePlugins.tsx:106` |
| [F035](view.html#F035) | 中 | 项目页面与开发 | 查看页面版本和来源目录 | “调出周报汇总的版本号和文件夹位置。” | 没有匹配的本地命令 | 对照到界面 | `src/project-app/PagePlugins.tsx:212` |
| [F036](view.html#F036) | 中 | 项目页面与开发 | 打开当前项目的开发界面 | “打开这个项目的开发界面。” | 把「开发界面」当作 MCP 服务 | 对照到入口 | `src/components/AppShellSidebar.tsx:526` |
| [F037](view.html#F037) | 中 | 项目页面与开发 | 重新加载失败的项目页面 | “重新打开刚才没加载出来的排期页。” | 没有匹配的本地命令 | 对照到请求 | `src/project-app/ProjectAppHome.tsx:358` |
| [F038](view.html#F038) | 中 | 项目页面与开发 | 查看项目页面的后台任务 | “打开后台任务列表。” | 没有匹配的本地命令 | 对照到界面 | `src/project-app/BackgroundRuns.tsx:135` |
| [F039](view.html#F039) | 中 | 对话、历史与搜索 | 按日期分组最近对话 | “把最近的对话按时间分组，我想看昨天那一栏。” | 没有匹配的本地命令 | 对照到界面 | `src/components/RecentChats.tsx:133` |
| [F041](view.html#F041) | 中 | 对话、历史与搜索 | 按工具和时间筛选最近记录 | “最近这栏只留近七天用 Codex 聊过的。” | 没有匹配的本地命令 | 对照到界面 | `src/components/RecentChats.tsx:109` |
| [F042](view.html#F042) | 中 | 对话、历史与搜索 | 重新扫描本机对话记录 | “刷新一下最近的本机聊天记录。” | 没有匹配的本地命令 | 对照到界面 | `src/components/RecentChats.tsx:85` |
| [F047](view.html#F047) | 中 | 对话、历史与搜索 | 从搜索结果打开对应开发窗口 | “把搜到的「日报布局」那条修改对话在开发窗口打开。” | 没有匹配的本地命令 | 对照到请求 | `src/components/AppSearchModal.tsx:522` |
| [F049](view.html#F049) | 中 | 对话、历史与搜索 | 在原处编辑历史消息 | “打开我第一条消息的编辑框。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/Transcript.tsx:775` |
| [F050](view.html#F050) | 中 | 对话、历史与搜索 | 回到当前对话最底部 | “跳到这个对话最底下。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ChatThreadView.tsx:89` |
| [F051](view.html#F051) | 中 | 对话、历史与搜索 | 展开本轮被省略的过程分组 | “把刚才这一轮的执行过程全部展开。” | 未能确定操作 | 对照到界面 | `src/components/chat/Transcript.tsx:519` |
| [F054](view.html#F054) | 中 | 对话、历史与搜索 | 展开上下文压缩摘要 | “展开上次压缩上下文留下的摘要。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/Transcript.tsx:1094` |
| [F055](view.html#F055) | 中 | 对话、历史与搜索 | 复制整条回复 | “把最后一条回复整段复制下来。” | 没有匹配的本地命令 | 按钮已核对 | `src/components/chat/Transcript.tsx:743` |
| [F056](view.html#F056) | 中 | 对话、历史与搜索 | 只复制指定代码块 | “只复制刚才那段 SQL 代码。” | 没有匹配的本地命令 | 按钮已核对 | `src/components/chat/RichCodeBlock.tsx:98` |
| [F057](view.html#F057) | 中 | 对话、历史与搜索 | 导出回复中的流程图 | “把这张流程图下载成 SVG。” | 没有匹配的本地命令 | 按钮已核对 | `src/components/chat/RichCodeBlock.tsx:247` |
| [F058](view.html#F058) | 中 | 对话、历史与搜索 | 重置回复里的交互卡片 | “把这张测算卡恢复到刚生成时的数值。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/GenerativeWidget.tsx:113` |
| [F059](view.html#F059) | 中 | 输入框与草稿 | 查看输入框可接入的账号 | “把这里能接的账号列出来，我选一个。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/Composer.tsx:240` |
| [F061](view.html#F061) | 中 | 输入框与草稿 | 切换聊天工具并停在型号选择 | “把这个对话换到 Codex，型号我自己挑。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ChatPage.tsx:1291` |
| [F062](view.html#F062) | 中 | 输入框与草稿 | 单独调整思考强度 | “把这个对话的思考强度调到高。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ChatPage.tsx:3393` |
| [F063](view.html#F063) | 中 | 输入框与草稿 | 展开高级权限说明 | “把输入框里的高级权限展开给我看。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/Composer.tsx:723` |
| [F064](view.html#F064) | 中 | 输入框与草稿 | 在草稿中引用项目文件 | “把项目里那份发布说明.md 引用到这条草稿里。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ChatPage.tsx:2825` |
| [F066](view.html#F066) | 中 | 输入框与草稿 | 预览已添加的附件 | “让我预览一下草稿里那份合同摘要。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/Composer.tsx:1040` |
| [F068](view.html#F068) | 中 | 输入框与草稿 | 保留原文并关闭补全候选 | “收起这些候选，原样留着 @support。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ChatPage.tsx:3099` |
| [F069](view.html#F069) | 中 | 输入框与草稿 | 在原稿开头插入技能命令 | “在这段草稿开头加上校对技能的命令。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ChatPage.tsx:2789` |
| [F070](view.html#F070) | 中 | 输入框与草稿 | 只替换草稿里的一处文字 | “把草稿里的「周三」改成「周四」。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ChatPage.tsx:3423` |
| [F071](view.html#F071) | 中 | 输入框与草稿 | 只清空正文并保留附件 | “清掉输入框里的字，附件都留着。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/Composer.tsx:401` |
| [F074](view.html#F074) | 中 | 文件与改动审核 | 切换文件树根目录 | “右边的文件树切到英文稿。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppFileTreePane.tsx:166` |
| [F075](view.html#F075) | 中 | 文件与改动审核 | 在文件树中展开指定目录 | “把文件树里的印刷交付展开。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppFileTreePane.tsx:247` |
| [F076](view.html#F076) | 中 | 文件与改动审核 | 重新读取当前文件列表 | “重新读一下右边的文件列表。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppWorkspaceSidePanel.tsx:274` |
| [F078](view.html#F078) | 中 | 文件与改动审核 | 复制当前文件的完整路径 | “复制我正在看的这个文件的完整路径。” | 没有匹配的本地命令 | 对照到请求 | `src/components/WorkspaceFileActions.tsx:77` |
| [F079](view.html#F079) | 中 | 文件与改动审核 | 在访达中定位预览文件 | “在访达里帮我定位到这张封面图。” | 没有匹配的本地命令 | 对照到请求 | `src/components/WorkspaceFileActions.tsx:78` |
| [F081](view.html#F081) | 中 | 文件与改动审核 | 限定查找正文时的文件夹范围 | “只在正式访谈这个目录里挑文件。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppSearchModal.tsx:506` |
| [F084](view.html#F084) | 中 | 文件与改动审核 | 跳到正文的下一处匹配 | “跳到下一处含税。” | 没有匹配的本地命令 | 对照到界面 | `src/components/ProjectFilePreviewOverlay.tsx:156` |
| [F085](view.html#F085) | 中 | 文件与改动审核 | 展开一批文件的变更清单 | “展开这轮更改，我要看动过哪些文件。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/Transcript.tsx:1168` |
| [F087](view.html#F087) | 中 | 文件与改动审核 | 标记一批文件为已审核 | “这一批文件我看完了，标成已审核。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/Transcript.tsx:1198` |
| [F088](view.html#F088) | 中 | 右侧工具与预览 | 新建内嵌浏览器标签页 | “在右边再开一个空白浏览器标签。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppWorkspaceSidePanel.tsx:157` |
| [F089](view.html#F089) | 中 | 右侧工具与预览 | 在内嵌浏览器输入本机网址 | “用右边这个浏览器打开 localhost:4173。” | 没有匹配的本地命令 | 对照到入口 | `src/components/SideBrowser.tsx:53` |
| [F091](view.html#F091) | 中 | 右侧工具与预览 | 刷新右侧正在看的网页 | “刷新一下右边这个测试网页。” | 没有匹配的本地命令 | 入口据代码 | `src/components/SideBrowser.tsx:73` |
| [F092](view.html#F092) | 中 | 右侧工具与预览 | 在当前项目里再开一个终端 | “在这个项目右边再开个终端。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppWorkspaceSidePanel.tsx:315` |
| [F094](view.html#F094) | 中 | 右侧工具与预览 | 重新启动已退出的终端 | “把刚退出的这个终端重新启动。” | 没有匹配的本地命令 | 对照到界面 | `src/components/SideTerminal.tsx:124` |
| [F095](view.html#F095) | 中 | 右侧工具与预览 | 切到指定终端标签 | “切回右边的终端一。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppWorkspaceSidePanel.tsx:238` |
| [F098](view.html#F098) | 中 | 右侧工具与预览 | 把对话里的指定文件送到右侧预览 | “把上条消息里的验收稿放到右边预览。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppShellWorkspace.tsx:822` |
| [F099](view.html#F099) | 中 | 右侧工具与预览 | 从上次暂停处继续播放音频 | “接着播右边这段访谈录音。” | 没有匹配的本地命令 | 入口据代码 | `src/components/SideMedia.tsx:104` |
| [F100](view.html#F100) | 中 | 右侧工具与预览 | 重新载入失败的视频预览 | “再试一次右边这个视频预览。” | 没有匹配的本地命令 | 对照到请求 | `src/components/SideMedia.tsx:68` |
| [F102](view.html#F102) | 中 | 右侧工具与预览 | 从概览切到已有项目界面 | “切到这个项目已经做好的界面。” | 把项目界面当作模型名 | 对照到界面 | `src/components/chat/ChatStartView.tsx:140` |
| [F103](view.html#F103) | 中 | 右侧工具与预览 | 展开项目界面的运行日志 | “展开这个项目界面刚才的运行日志。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ProjectHomeRuntimeView.tsx:151` |
| [F104](view.html#F104) | 中 | 右侧工具与预览 | 指定项目预览宽度 | “把项目界面的预览框调到六百像素宽。” | 没有匹配的本地命令 | 对照到界面 | `src/components/ResizableRuntimePreview.tsx:224` |
| [F105](view.html#F105) | 中 | 右侧工具与预览 | 打开项目关联的工作台网页 | “打开这个项目挂着的订单看板网页。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppShellSidebar.tsx:511` |
| [F106](view.html#F106) | 中 | 右侧工具与预览 | 查看关联网页的技术详情 | “调出周报站的技术详情。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppShellSidebar.tsx:514` |
| [F108](view.html#F108) | 中 | Bot、群聊与协作 | 用已有 Bot 制作副本草稿 | “拿小满做个副本，先给我看草稿。” | 没有匹配的本地命令 | 对照到界面 | `src/components/bots/BotManager.tsx:395` |
| [F109](view.html#F109) | 中 | Bot、群聊与协作 | 查看一个 Bot 的项目对话 | “列出小满参与过的项目对话。” | 没有匹配的本地命令 | 对照到界面 | `src/components/bots/BotRail.tsx:132` |
| [F110](view.html#F110) | 中 | Bot、群聊与协作 | 找回暂存的群聊草稿 | “接着填刚才暂存的群聊草稿。” | 没有匹配的本地命令 | 对照到界面 | `src/components/bots/BotWorkspace.tsx:137` |
| [F111](view.html#F111) | 中 | Bot、群聊与协作 | 设置群聊的用量上限 | “这轮群聊的 Token 停止线先选五万。” | 没有匹配的本地命令 | 对照到界面 | `src/components/collaboration/GroupComposer.tsx:713` |
| [F112](view.html#F112) | 中 | Bot、群聊与协作 | 展开群聊中一位成员的发言详情 | “展开小满最后那条发言的详情。” | 没有匹配的本地命令 | 对照到界面 | `src/components/collaboration/GroupSpeaker.tsx:28` |
| [F113](view.html#F113) | 中 | Bot、群聊与协作 | 将模型成员转成子对话草稿 | “把这位模型成员转成子对话，先让我填标题。” | 没有匹配的本地命令 | 对照到界面 | `src/components/collaboration/GroupComposer.tsx:756` |
| [F116](view.html#F116) | 中 | Bot、群聊与协作 | 向父对话起草传信 | “给父对话开个传信草稿。” | 没有匹配的本地命令 | 对照到界面 | `src/components/collaboration/GroupComposer.tsx:491` |
| [F117](view.html#F117) | 中 | Bot、群聊与协作 | 把协作结论追加到主对话草稿 | “把这次协作的结论接到主对话草稿后面。” | 没有匹配的本地命令 | 对照到界面 | `src/components/collaboration/RecordView.tsx:53` |
| [F119](view.html#F119) | 中 | Bot、群聊与协作 | 恢复失败的旁聊及引文 | “把刚才没问成的旁聊连着引文调回输入框。” | 没有匹配的本地命令 | 对照到界面 | `src/components/collaboration/SideChat.tsx:115` |
| [F120](view.html#F120) | 中 | 全局设置 | 切换界面语言并停在重启前 | “把 AgentOS 的界面改成英文，先别退出。” | 没有匹配的本地命令 | 对照到界面 | `src/components/setting/ProjectSkillsSettingsPage.tsx:167` |
| [F122](view.html#F122) | 中 | 全局设置 | 恢复项目技能的侧栏入口 | “把项目技能放回左边栏。” | 没有匹配的本地命令 | 对照到界面 | `src/components/setting/ProjectSkillsSettingsPage.tsx:358` |
| [F123](view.html#F123) | 中 | 全局设置 | 重新检查聊天工具版本 | “再查一遍聊天工具的更新，别用刚才的结果。” | 没有匹配的本地命令 | 对照到界面 | `src/components/setting/AgentBackendsSettingsPage.tsx:286` |
| [F125](view.html#F125) | 中 | 全局设置 | 切换模型用量的统计周期 | “把模型用量改成看最近三十天。” | 没有匹配的本地命令 | 对照到界面 | `src/components/setting/TokenUsageSection.tsx:60` |
| [F126](view.html#F126) | 中 | 全局设置 | 展开各模型的用量排行 | “展开用量明细，我想看哪个模型用得最多。” | 没有匹配的本地命令 | 对照到界面 | `src/components/setting/TokenUsageSection.tsx:115` |
| [F127](view.html#F127) | 中 | 全局设置 | 选择联网搜索服务商 | “把联网搜索服务换成 DuckDuckGo。” | 没有匹配的本地命令 | 对照到界面 | `src/components/setting/ClaudeAgentSettingsPage.tsx:1471` |
| [F128](view.html#F128) | 中 | 全局设置 | 查看 MCP 上次测试发现的工具 | “展开 GitHub 这个 MCP 上次测出来的工具和权限。” | 没有匹配的本地命令 | 对照到界面 | `src/components/setting/McpSettingsPage.tsx:905` |
| [F009](view.html#F009) | 低 | 项目首页与侧栏 | 只折叠某一个项目 | “只收起旧官网下面的内容。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppShellSidebar.tsx:999` |
| [F010](view.html#F010) | 低 | 项目首页与侧栏 | 调整主侧栏宽度 | “把左侧栏再拉宽一点。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppShellSidebar.tsx:1431` |
| [F011](view.html#F011) | 低 | 项目首页与侧栏 | 展开项目的全部技能 | “把运营项目的技能列表展开看全。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppShellSidebar.tsx:1150` |
| [F027](view.html#F027) | 低 | 任务卡与技能 | 调整首页卡片的排列顺序 | “把日报检查这张任务卡排到首页第一张。” | 没有匹配的本地命令 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:3537` |
| [F028](view.html#F028) | 低 | 任务卡与技能 | 改变单张卡片占用的列数 | “把首页的 TODO 卡调成三列的大卡。” | 只提供「打开任务卡 · TODO」 | 对照到界面 | `src/components/chat/ProjectHomeSurface.tsx:3593` |
| [F032](view.html#F032) | 低 | 项目页面与开发 | 只展开一个页面的栏目 | “展开情报中心的栏目给我看看。” | 没有匹配的本地命令 | 对照到界面 | `src/project-app/PagePlugins.tsx:138` |
| [F040](view.html#F040) | 低 | 对话、历史与搜索 | 将最近记录按时间正序排列 | “最近这个列表给我排成最早的在前面。” | 没有匹配的本地命令 | 对照到界面 | `src/components/RecentChats.tsx:141` |
| [F090](view.html#F090) | 低 | 右侧工具与预览 | 让内嵌浏览器后退一页 | “右边的网页退回上一页。” | 没有匹配的本地命令 | 入口据代码 | `src/components/SideBrowser.tsx:61` |
| [F096](view.html#F096) | 低 | 右侧工具与预览 | 只关闭指定预览标签 | “把右边那个旧版说明标签关掉。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppWorkspaceSidePanel.tsx:248` |
| [F097](view.html#F097) | 低 | 右侧工具与预览 | 调整右侧工作区宽度 | “把右边的工作区拉宽一点。” | 没有匹配的本地命令 | 对照到界面 | `src/components/AppWorkspaceSidePanel.tsx:208` |
| [F101](view.html#F101) | 低 | 右侧工具与预览 | 复制媒体原网址 | “把右边这段视频的原网址复制一下。” | 没有匹配的本地命令 | 对照到入口 | `src/components/AppWorkspaceSidePanel.tsx:257` |
| [F121](view.html#F121) | 低 | 全局设置 | 关闭窗口后保留托盘运行 | “我关窗口以后，让 AgentOS 留在托盘里。” | 没有匹配的本地命令 | 对照到界面 | `src/components/setting/ProjectSkillsSettingsPage.tsx:284` |

## 3. 关键体验时刻与用户心声

以下感受和强度用来解释这句话为何值得追查，均为情境推断。真人没有给这些经历打分。

| 编号 | 窗口里实际发生的事 E2 | 模拟原话 E4 | 可能的感受 E4 |
| --- | --- | --- | --- |
| [F018](view.html#F018) | 候选只写打开任务卡。手动进入配置后才看见两个步骤。 | “把夜间巡检这张任务卡的配置调出来。” | 担心交接时漏掉一步 · 高 |
| [F033](view.html#F033) | 存在周视图栏目时，语音窗口仍只给出切换模型。 | “切到运营日历里的周视图。” | 赶着解释排期，却要先弄懂模型提示 · 中 |
| [F046](view.html#F046) | 原话未匹配。点第二条结果能高亮原消息。 | “带我到第二条搜索结果那句原话的位置。” | 不能仅凭摘要确认承诺 · 高 |
| [F070](view.html#F070) | 原话未匹配。手动选中日期后，其余草稿没有变化。 | “把草稿里的「周三」改成「周四」。” | 怕重念时带错其他信息 · 中 |
| [P17](view.html#P17) | 两种模式均选中消息范围并填入交付日期。 | “帮我在消息里搜一下交付日期” | 检索范围符合预期，能接着找原话 · 中 |
| [P23](view.html#P23) | 口语只给出打开卡片。短命令触发一次指定卡片的刷新。 | “把进度这张卡刷新一下” | 操作有回应，却需要猜说法 · 中 |

## 4. 关键问题展开

### [F018](view.html#F018)　交接巡检前，要看到任务实际会做什么

“把夜间巡检这张任务卡的配置调出来。” 接班人需要核对执行顺序和对话复用方式。窗口只给出「打开任务卡 · 夜间巡检」。手动进入修改窗口，能读到已有标题和“检查告警”“提取要点”两个步骤。同一张卡上的定位、刷新、新建和编辑有不同终点。主清单有 9 项能找到卡片却没有给出所需操作。

### [F033](view.html#F033)　排期会要看周视图，语音却要求切换模型

“切到运营日历里的周视图。” 在基础项目中收到“未找到模型”。把运营日历和周视图装入同一侧栏再试，唯一候选仍为“切换模型 · 项目首页 · 运营日历里的周视图”。点击侧栏能选中周视图，外部页面内容未加载。类似地，[F036](view.html#F036) 的开发界面被当作 MCP 服务，[F102](view.html#F102) 的已建界面被当作模型名。三次只记录解释与候选，均未切换模型或启停服务。

### [F044](view.html#F044) 与 [F046](view.html#F046)　找回承诺时，搜到关键词只是第一步

核对发布比例需要让当前消息搜索同时看两个项目。手动扩大范围能保留“灰度比例”并显示两个项目的模拟命中。另一位用户已经看见第二条结果，但需要原消息前后的限制条件。点结果后，正文里的“周五前交付”被高亮。搜索内容类别、项目范围和定位到具体消息分别有自己的结果，不能用同一个“已打开搜索”证明它们都完成了。

### [F070](view.html#F070)　草稿经过校对，只想改一个日期

“把草稿里的「周三」改成「周四」。” 重念全文会把地点、时间等已经核对过的内容再次交给识别。原话没有匹配本地命令。手动选中替换后逐字比对，其余文字未变。当前命令可以填写整段文字，局部修改还依赖事先选中。

### [F118](view.html#F118)　继续上次讨论，想把已有条件带回来

“沿用上次协作的成员和问题，打开补充条件的地方。” 语音提示一次只能提交一个操作。手动打开同一处表单后，原问题、末条分歧、协作模式和两个参与线程一起恢复。用户把这看作回到上次讨论的一个操作，测试停在可编辑的表单，没有发起新一轮协作。

## 5. 正向体验（应保留）

口语对照中，[P08](view.html#P08) 帮助文档、[P10](view.html#P10) 常规设置、[P17](view.html#P17) 消息搜索、[P18](view.html#P18) 文件搜索、[P20](view.html#P20) 记忆搜索的原话在两种模式都达到了目标。三种搜索分别核对了范围和关键词，没有推断搜索一定会找到对应内容。

[P04](view.html#P04) 的短命令打开了指向项目甲“日报”的归档确认。取消后没有保存。这一轮把正确显示确认框视作到达，并保留用户的决定权。[P23](view.html#P23) 的短命令触发一次指定卡片的刷新，证明这个具体动作存在。

## 6. 自发建议（E4）→ 背后需要（E3）→ 体验机会（E5）

_未运行。此次仅整理问题、模拟原话、使用场景与动机，不提出功能需求或修复方案。_

## 7. 覆盖盲区与待验证（UNTESTED）

- 使用语音识别后的终稿，没有测麦克风、实时识别、方言、噪声、停顿或打断。
- 接入的 Claude Code CLI 意图调用两次返回未登录。原话在未连接真实模型的隔离环境中回放。模拟模型选择只验证后续路径能否执行，不能代表真实模型的判断。
- 使用合成对象和模拟服务。没有操作个人项目、付费账户、真实剪贴板或外部系统。部分场景只验证状态、草稿、请求或入口，细节见每项证据。
- 测试工作副本含当时未提交的改动。并行开发中的文件在调查期间仍有变化，当前分支后续行为须另行确认。仓库的全面审计尚有回执待复核，本调查没有签发回执或做独立正式验收。

## 8. 裁决记录

初始 224 个候选中有 6 个并入同一目标，5 个因已有替代命令或预期超出手动界面证据等原因排除。另有 78 个手动与授权场景及 7 个示例页面场景，均保留原话，单独查看。额外测试的 28 组自然说法仅作对照。以下 11 项均可按 D 编号在逐句回放中查到。

| 编号 | 初始原话 E4 | 处理 | 为什么 |
| --- | --- | --- | --- |
| D001 | “打开计划项目下面的周视图。” | 合并到 [F033](view.html#F033) | 同一意图是选定已挂载页面中的具体栏目。两个页面容器不同，只计一项。 |
| D002 | “重试一下这个没打开的项目首页。” | 合并到 [F037](view.html#F037) | 均为在加载失败后重试已有页面，合并为同一个恢复目标。 |
| D003 | “把结项核验已经归档的运行记录也列出来。” | 合并到 [F045](view.html#F045) | 沿用搜索窗里的「包含已归档」选项，任务会话和普通对话合并计数。 |
| D004 | “带我找到试用看板解除绑定的地方。” | 合并到 [F035](view.html#F035) | 定位到同一条页面管理记录即已到达。解绑按钮没有独立核对页。 |
| D005 | “把资料库的「春季访谈」这一组加到当前问题里。” | 合并到 [B037](view.html#B037) | 从输入框或资料库进入，最后都往当前草稿放入同一类分组引用。 |
| D006 | “把这次文件搜索的范围扩大到全部项目。” | 合并到 [F044](view.html#F044) | 搜索不同内容时都要改同一个项目范围选择器，合并计数。 |
| D007 | “带我跳到这段对话最近一次改文件的地方。” | 排除 | 空草稿可分步输入并执行 /diff。保留一句话表达上的困难，不计为缺少整项能力。 |
| D008 | “展开这条记忆的使用记录，我想看各个工具拿到的是哪一版。” | 排除 | 界面能分辨当前与旧版本，不能保证指出各工具读取的具体版本号。 |
| D009 | “把上个工具留下的工作交接调出来。” | 排除 | 界面能筛工作记忆，不能仅凭「上个工具」可靠选定一条交接。 |
| D010 | “现在查一下 AgentOS 有没有新版本。” | 排除 | 检查更新可能连带下载及退出时安装，无法保证停在查看版本。 |
| D011 | “把刚才下载失败的 AgentOS 更新包重新下回来。” | 排除 | 重下更新包可能引出退出时自动安装，原场景无法保证下载后没有后续动作。 |

主清单中，F029、F036、F089 和 F101 只确认相关入口。F055 至 F057 只核对了复制、下载按钮。F090、F091 和 F099 的手动入口仅据代码。即使只取实际看到手动界面变化的条目，仍有 110 项。
