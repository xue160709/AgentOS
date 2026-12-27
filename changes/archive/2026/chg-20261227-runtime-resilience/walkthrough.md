# Agent Runtime 容错走查表

基线 `eb208f5`。从提交走到终态和下一次可用，故障用合成数据或本地 CLI 替身注入。详见[问题与根因](exploration.md)和[进度](TODO.md)。

## 从第一次使用到恢复

每一行都要追问五件事。消息现在交给谁？有没有发出去或可能执行过？我需要等待还是处理？我的草稿、回答和选择还在吗？现在按哪个按钮能安全继续？

| 我想做什么 | 故障时应该看见什么 | 可以怎样继续 |
|---|---|---|
| 第一次选工具发问题 | 选中的工具、不可用原因与未发送状态 | 修复设置或明确换一个，保留原文 |
| 换助手或修改旧问题 | 对方已变更的提示，原记录可查 | 重新核对收件人，再决定发送 |
| 指定一个人回答 | 明确的接收者，遇到同名先澄清 | 重新选人，不额外邀请其他成员 |
| 群聊里有人没回 | 谁没完成、已有发言、谁会收到下一句 | 停止或继续，重新邀请前确认共享范围 |
| 等待时停止、拒绝或关窗 | 已停止、仍在等我回答或仍在运行可区分 | 返回相同线程，执行下一轮 |
| 遇到断线、登录或存储故障 | 日常用语解释影响，不能误报已保存或已执行 | 先检查结果，复制或恢复原文，手动决定是否重发 |
| 重开长对话 | 能看见历史、任务与未完状态 | 不用重启清锁，不丢失其他线程的选择 |

## 技术复查

25 项均完成开发自检。每项覆盖一个或多个故障分支，保留原有保护也计入走查。表内文件行号对应本次实现快照，脚本项用可搜索的步骤标记。复跑命令与限制见[自检记录](checks.md)，风险分级与修复对应见[双轴审查](review.md)。

### 1　启动、断线与关闭

| 编号 | 触发条件与期望 | 注入方法与自检观察 | 用户如何继续 | 回归入口 |
|---|---|---|---|---|
| J1.1 | 路径失效、握手失败、子进程早退。本轮报错，不替换后端。 | 用失效路径、未登录、旧版 Claude 和退出码分别启动。只报本轮原因，提示已区分版本、登录、意外退出和配置。 | 先核对工具和账号，找不到时打开「模型与工具」。 | [agent-backend-routing:1283,1310,1326](../../../../electron/agent-backend-routing.test.mjs#L1283)、[claude-agent-runner-executable:254](../../../../electron/claude-agent-runner-executable.test.mjs#L254) |
| J1.2 | 输出断开、继承管道、无响应退出。有限时间内释放请求、计时器与进程。 | 让子进程关输出后挂起，或退出时子孙进程仍持有管道。输出断开和退出排空分别设等待上限，最后一条无换行响应也结算。 | 看到连接断开后可回到该对话继续。 | [agent-backends-cli:228,836,935](../../../../electron/agent-backends-cli.test.mjs#L228)、[claude-agent-runner-executable:254](../../../../electron/claude-agent-runner-executable.test.mjs#L254) |
| J1.3 | 半包、粘包、异常通知、非法帧、长行。合法帧有序，异常隔离，缓冲有界。 | 逐段拆字、同包多帧、响应损坏、通知处理抛错、无换行超长行。限长度，诊断只留尾部，不丢前序完整帧。 | 分段回答按顺序显示，坏数据有错误提示。 | [agent-backends-cli:852,863,888](../../../../electron/agent-backends-cli.test.mjs#L852) |
| J1.4 | 审批中停止、回写阻塞、重复关闭。尽力回传拒绝，关闭有上限。 | 审批未答时停止，模拟写端阻塞和多次关闭。能写时先传拒绝，关不掉时回收进程和挂起请求。 | 不想继续时点停止，审批不会一直悬着。 | [agent-backends-cli:393,730,863](../../../../electron/agent-backends-cli.test.mjs#L393)、[agent-backend-routing:1248](../../../../electron/agent-backend-routing.test.mjs#L1248) |

### 2　四种工具与会话归属

| 编号 | 触发条件与期望 | 注入方法与自检观察 | 用户如何继续 | 回归入口 |
|---|---|---|---|---|
| J2.1 | 四端切换模型、失效的原生会话。选择一致，仅在安全阶段重接一次。 | 切换模型、指定错误会话或移除前置条件。仅在发送前明确找不到旧会话时允许一次新建，禁止改用另一个账号或错误会话。 | 工具不可用时手动选择。需要重接时保留原对话。 | [agent-backends-cli:719,907,924](../../../../electron/agent-backends-cli.test.mjs#L719)、[claude-agent-runner-executable:195](../../../../electron/claude-agent-runner-executable.test.mjs#L195) |
| J2.2 | 已发送后插件、账号或会话错误。正文不自动重放，不重复执行工具。 | 在正文提交后返回插件、登录或会话错误。统计发送次数，不因“session”字样再执行一次。 | 回执不明先核对结果，确认需要再手动发。 | [agent-backends-cli:703,907](../../../../electron/agent-backends-cli.test.mjs#L703)、[claude-agent-runner-executable:195](../../../../electron/claude-agent-runner-executable.test.mjs#L195) |
| J2.3 | ACK 同批回包、旧轮次、不同会话。只折叠本轮，保留已知子代理。 | 把开始应答与增量装在同一包，穿插旧轮、子代理、工具与阶段说明。先绑定本轮再处理，热读和重开均保留块标识。 | 当前回答只出现一次，旧进度不混入新回复。 | [agent-backends-cli:769,792,873](../../../../electron/agent-backends-cli.test.mjs#L769)、[chat-timeline:288,308](../../../../electron/chat-timeline.test.mjs#L288)、[chat-workspace-store:939](../../../../electron/chat-workspace-store.test.mjs#L939) |
| J2.4 | 异会话审批、拒绝、无工具文本。不串审批，不开启额外权限。 | 并入其他会话请求、子轮结束后再发审批、复用子会话。只接受仍活跃的指定轮次，异会话和已撤销请求拒绝，文本协作不启用工具。 | 只回答自己这轮看到的确认，过期提示会撤下。 | [agent-backends-cli:337,730,948](../../../../electron/agent-backends-cli.test.mjs#L337)、[collaboration:346,440](../../../../electron/collaboration.test.mjs#L346) |
| J2.5 | 中断、限长、用量、文件删除。部分内容与失败可辨，用量与变更可查。 | 模拟输出限长、中断、用量不完整与删除文件。部分回答有失败状态，删除仍可按原路径查看，用量按可用数据记账。 | 没答完的内容可读，先看已做过什么。 | [agent-backends-cli:808,819](../../../../electron/agent-backends-cli.test.mjs#L808)、[agent-backend-routing:1283](../../../../electron/agent-backend-routing.test.mjs#L1283)、[cli-activity:653](../../../../electron/cli-activity.test.mjs#L653) |

### 3　线程、窗口和审批

| 编号 | 触发条件与期望 | 注入方法与自检观察 | 用户如何继续 | 回归入口 |
|---|---|---|---|---|
| J3.1 | 同线程连发、异线程并行、运行中停止。一条线程只执行一轮，另一条不受影响。 | 同线程连点，另一线程并行，受理前切代，终态落盘时重开。旧回调不能清理新一轮，停止只作用在原目标。 | 本对话在忙时等候或停止，其他对话可用。 | [chat-broker-core:26,50,75](../../../../electron/chat-broker-core.test.mjs#L26)、[project-chat-broker:1544](../../../../electron/project-chat-broker.test.mjs#L1544)、[group-threads:1532](../../../../electron/group-threads.test.mjs#L1532) |
| J3.2 | 并发审批、问题、切窗与失效回答。仅对应窗口可答，剩余等待状态准确。 | 两个待答同时到来，切换窗口、撤回一个并提交旧回答。只有原窗口和存活问题可答，下一项保持可处理。 | 按当前弹窗回答或拒绝，其他问题仍留着。 | [project-chat-broker:1525](../../../../electron/project-chat-broker.test.mjs#L1525)、[agent-backend-routing:1248](../../../../electron/agent-backend-routing.test.mjs#L1248)、[project-chat-ipc:994](../../../../electron/project-chat-ipc.test.mjs#L994) |
| J3.3 | 适配器无终态、异常、晚到通知。终态唯一，挂起清空，下轮可用。 | 让适配器静默返回、观察器抛错、终态后再发消息。合成缺失终态，只通知一次并清理等待项。 外部任务结果按原请求查询，迟到进度和未读更新失败不能覆盖终态。 | 异常结束后可继续提问，不用重启。 | [agentos-external-task:102,146,161,178,188](../../../../electron/agentos-external-task.test.mjs#L102)、[agent-backend-routing:1223,1270](../../../../electron/agent-backend-routing.test.mjs#L1223)、[chat-broker-core:59,106](../../../../electron/chat-broker-core.test.mjs#L59) |
| J3.4 | 终态写失败、回调抛错。保留错误，释放运行锁、审批与编辑协调器。 | 注入保存、暂存和协作回调故障，再提交下一题。释放锁和审批，报告落盘失败，保留可用的内存前缀。 | 保存失败先复制可见内容，检查空间和已完成的操作。 | [project-chat-broker:1493,1566](../../../../electron/project-chat-broker.test.mjs#L1493)、[chat-broker-core:59,106](../../../../electron/chat-broker-core.test.mjs#L59) |

### 4　助手与编辑

| 编号 | 触发条件与期望 | 注入方法与自检观察 | 用户如何继续 | 回归入口 |
|---|---|---|---|---|
| J4.1 | 同名、删除、停用、私聊和项目切换。角色、模型和记忆归属一致。 | 同名、归档、替换资料后重开私聊和项目。稳定身份与版本决定归属，私有记忆按助手和项目隔离，未变资料复用。 | 按名字和身份核对助手，停用时重新选。 | [bot-profile-store:32,70,231](../../../../electron/bot-profile-store.test.mjs#L32)、[group-threads:1226,1302](../../../../electron/group-threads.test.mjs#L1226)、[project-chat-broker:1360](../../../../electron/project-chat-broker.test.mjs#L1360) |
| J4.2 | 预检时切换同型号 Bot、编辑重提。不错发，不覆写既有内容。 | 登录预检期间改选同模型助手，另一窗口完成一轮后再保存旧编辑。按目标和原始记录重核，保护新回答。补显示的子任务不参与计数。 | 旧问题可修改，记录已变化时可转到草稿。 | [project-chat-broker:1453,1471,1589](../../../../electron/project-chat-broker.test.mjs#L1453)、[runtime-chat-broker:479,500](../../../../electron/runtime-chat-broker.test.mjs#L479)、[harness-chat.fixture.jsx:plain-question](../../../../scripts/harness-chat.fixture.jsx) |
| J4.3 | 旧存档、损坏身份、失效会话标记。保留可见历史，隔离摘要与回滚句柄。 | 损坏身份快照、迁移旧存档、切换项目。失效的原生会话、摘要和撤回句柄不随文字迁移。 | 旧助手不可用时仍能阅读原文。 | [chat-workspace-store:698,727,822](../../../../electron/chat-workspace-store.test.mjs#L698)、[project-chat-broker:1337](../../../../electron/project-chat-broker.test.mjs#L1337) |

### 5　群聊与分享范围

| 编号 | 触发条件与期望 | 注入方法与自检观察 | 用户如何继续 | 回归入口 |
|---|---|---|---|---|
| J5.1 | 并发首答、点名、预算耗尽、部分失败。主持依据公开发言收尾，次数有界。 | 并行首轮、单人点名、同名、缺席、预算停止、途中换话题。按明确收件人分派，主持依据已有公开发言收尾。 | 点名只问指定的人，失败时只补问缺席者。 | [group-threads:60,178,463,1483,1561](../../../../electron/group-threads.test.mjs#L60) |
| J5.2 | 停止、超时、迟到回复、成员变更。旧轮失效，已公开内容保留。 | 让迟到回复在停止或成员变更后排队保存。落盘前再核实轮次和成员版本，丢弃过时结果，减少成员需主动确认。 | 停下时保留已有发言，少了人先确认名单。 | [group-threads:230,253,1277,1509](../../../../electron/group-threads.test.mjs#L230)、[verify-bot-profiles.cjs:changed-roster](../../../../scripts/verify-bot-profiles.cjs) |
| J5.3 | 群聊期间普通发言、编辑、归档、重定位。不覆盖进行中的讨论，停止可达。 | 发言、归档、改写和改模型与讨论抢占同一线程。显式中断按原流程处理，旁路写入被拒绝。编辑不同收件人的文字要求先选择保留或替换。 | 群聊旧问题先回输入框，原草稿可保留。 | [group-threads:1373,1401,1532](../../../../electron/group-threads.test.mjs#L1373)、[verify-bot-profiles.cjs:group-edit-keep](../../../../scripts/verify-bot-profiles.cjs) |
| J5.4 | 旧窗口重开、私聊、压缩、子对话。只共享已确认的有限公开内容。 | 旧窗口重开、结束后私聊、分支或压缩、丢回执后原样重试或换人。核对结束标记和新话题，同一请求去重，换名单新开讨论。 | 结束后只发给当前助手，再邀请时核对共享内容。 | [group-threads:134,306,413,443,1495](../../../../electron/group-threads.test.mjs#L134)、[verify-bot-profiles.cjs:receipt-change](../../../../scripts/verify-bot-profiles.cjs)、[harness-chat.fixture.jsx:renderHome](../../../../scripts/harness-chat.fixture.jsx) |
| J5.5 | 应用讨论、旁聊、协作、用量保存失败。目标归属不变，计量故障不吞有效输出。 | 旁聊登记失败、计量写入失败、协作回调抛错。登记失败不启动，计量故障保留有效答复和预算，项目与应用目标保持隔离。 | 已有答复仍可阅读，用量写失败不重复提问。 | [collaboration:290,423,530](../../../../electron/collaboration.test.mjs#L290)、[project-chat-broker:1566](../../../../electron/project-chat-broker.test.mjs#L1566)、[project-chat-ipc:1050](../../../../electron/project-chat-ipc.test.mjs#L1050) |

### 6　保存、重开和长对话

| 编号 | 触发条件与期望 | 注入方法与自检观察 | 用户如何继续 | 回归入口 |
|---|---|---|---|---|
| J6.1 | 写入中断、双介质失败、重启回读。已提交版本与正文一致。 | 正文不可写、SQLite 中途失败、双介质均失败，再冷启动。成功后才替换可恢复版本，单侧可用时回退，双失败不改旧正文。 | 重新打开仍能找到上次保存的内容。 | [chat-workspace-store:842,876,903,925](../../../../electron/chat-workspace-store.test.mjs#L842)、[runtime-development-thread-store:282,315](../../../../electron/runtime-development-thread-store.test.mjs#L282) |
| J6.2 | Runtime 流式中断、旧数据与任务恢复。重启无假运行，热读不中断。 | 中断流式回答，热读、重开、编辑与分叉。活跃任务热读保留，冷启动清理孤立运行态，分叉不继承后一轮任务。 | 重启后能看出哪些任务还要继续。 | [runtime-chat-broker:500,533](../../../../electron/runtime-chat-broker.test.mjs#L500)、[runtime-development-thread-store:375,397,421](../../../../electron/runtime-development-thread-store.test.mjs#L375) |
| J6.3 | 长串增量和多线程保存。窗口顺序一致，减少重复读取和写盘。 | 同一版本链快速注入十段增量后结束，另测多线程交错和刷新失败。合并磁盘工作而保留每次通知，终态立即提交。 旧版兼容模式延迟镜像写入后立即追加问题，写入失败不发出，恢复后只发一次。 | 长回答仍逐段显示，结束时及时保存。 | [verify-bot-profiles.cjs:legacy-edit](../../../../scripts/verify-bot-profiles.cjs)、[runtime-chat-broker:448](../../../../electron/runtime-chat-broker.test.mjs#L448)、[runtime-development-thread-store:397](../../../../electron/runtime-development-thread-store.test.mjs#L397)、[chat-workspace-store:876](../../../../electron/chat-workspace-store.test.mjs#L876)、[benchmark-agent-runtime.mjs:runtime](../../../../scripts/benchmark-agent-runtime.mjs) |
| J6.4 | 多次终态、清理、历史查询和累计用量。已结束请求不可停止，用量去重，历史开销可控。 | 结束后再次停止、重开已完成请求、累计计数回退再上升、退出中有后台写。收敛近期结果缓存，维持计数高水位，退出等待有上限。 首次保存不返回时，关闭计时仍生效，另一个存储能保存末事件。 | 结束后不会误停下一轮，历史不会重复计量。 | [shutdown:13,26,47](../../../../electron/shutdown.test.mjs#L13)、[project-chat-broker:1544](../../../../electron/project-chat-broker.test.mjs#L1544)、[cli-activity:448,653,675](../../../../electron/cli-activity.test.mjs#L448)、[benchmark-agent-runtime.mjs:history](../../../../scripts/benchmark-agent-runtime.mjs) |
