# 新手走查实施记录

## 初始项

[复现与检查标准](../../../../TODO.md#新手走查待办) · [实现约束](design.md)

- [x] `UX-01` 「让 AI 创建」失败后，项目连改名都被拦住 · covers [UX-01](verification.md#ux-01) · preserves DI-01
- [x] `UX-02` 普通聊天退出重开后，草稿和文件引用消失 · covers [UX-02](verification.md#ux-02) · preserves DI-02
- [x] `UX-03` 开启 Agent 模式前看不到将写入哪些文件 · covers [UX-03](verification.md#ux-03) · preserves DI-03
- [x] `UX-04` 「用 AI 修改」窗口切换对话时带入并覆盖另一段对话的草稿 · covers [UX-04](verification.md#ux-04) · preserves DI-02
- [x] `UX-05` 已有可用的 Codex，新项目仍显示「没有可用模型」 · covers [UX-05](verification.md#ux-05) · preserves DI-04
- [x] `UX-06` 首次配置写着「可选」，跳过后不知道怎样开始聊天 · covers [UX-06](verification.md#ux-06) · preserves DI-04
- [x] `UX-07` 新建群聊缺少主持模型，去配置后成员和议题清空 · covers [UX-07](verification.md#ux-07) · preserves DI-04
- [x] `UX-08` 结束群聊后，下一条消息的接收对象悄悄变了 · covers [UX-08](verification.md#ux-08) · preserves DI-04
- [x] `UX-09` 「加入写作素材」后，写作页仍提示去做同一个动作 · covers [UX-09](verification.md#ux-09) · preserves DI-05
- [x] `UX-10` 两个「我的书桌」分别显示 1 篇和 0 篇，像是收藏丢了 · covers [UX-10](verification.md#ux-10) · preserves DI-05
- [x] `UX-11` 「全部项目」能搜到其他项目的消息，却找不到同一项目的文件 · covers [UX-11](verification.md#ux-11) · preserves DI-05
- [x] `UX-12` 文件搜索只匹配名称和路径，用户按正文查找会得到空结果 · covers [UX-12](verification.md#ux-12) · preserves DI-05
- [x] `UX-13` 记忆页、Bot 记忆和统一搜索对「全部」的解释不同 · covers [UX-13](verification.md#ux-13) · preserves DI-05
- [x] `UX-14` 从独立修改窗口去设置，返回时只剩「结束修改」 · covers [UX-14](verification.md#ux-14) · preserves DI-01
- [x] `UX-15` 添加本地网页时，单个 HTML 页面被报成「没有找到网站」 · covers [UX-15](verification.md#ux-15) · preserves DI-01
- [x] `UX-16` 合集缺一个资料目录，其余 19 个项目也无法导入 · covers [UX-16](verification.md#ux-16) · preserves DI-05
- [x] `UX-17` 工作台的错误提示遮挡窗口按钮，切页后仍停在顶部 · covers [UX-17](verification.md#ux-17) · preserves DI-01
- [x] `UX-18` 聊天发送失败后，输入新稿就找不到恢复原文的入口 · covers [UX-18](verification.md#ux-18) · preserves DI-02
- [x] `UX-19` 首次使用时，发起对话、管理 Bot、打开工作台等入口同时争夺注意力 · covers [UX-19](verification.md#ux-19) · preserves DI-06
- [x] `UX-20` BTW、Runtime 等名称难以从字面判断用途 · covers [UX-20](verification.md#ux-20) · preserves DI-06

2026-12-26 · 以上各项共同使用[本次实现快照](implementation.sha256)。各项链接列明复现结果、命令编号、退出码和未覆盖边界。用户选择完成开发自检后交付，未建立正式验收用例或欠账。

## 新发现

- UX-01、UX-17　旧版创建首条消息可能被重发，切换目录时的失败也可能留下占用。已按原会话识别并将清理限定于当前请求。
- UX-02、UX-04、UX-18　补测旧聊天模式、慢读取、已执行的 /new 和恢复确认期间改稿。已补旧模式接口和按版本保护。
- UX-05、UX-07　切主目录和同型号换账号时需要区分保留设置与明确改选。已补全检查。
- UX-09　写作弹窗继承工具栏不换行样式。已修复说明截断并检查空清单与有摘录时的宽度。
- UX-11、UX-12　旧聊天模式缺少文件查询入口，同名目录还需要同时核对项目与根文件夹。已从真实预览核对正文。
- UX-13　已满的 Bot 记忆须允许编辑、删除，不能透露其他范围条数。已改成仅返回能否新增。
- UX-19　走查退出时曾出现原生崩溃，退出前实测有 1 个索引线程存活。已在退出时等待索引关闭，十轮独立复测均为 0 个存活。
- UX-20　打开旁聊后主助手名称曾收成图标。调整后保留姓名、工具和权限，补充可见与未溢出断言。
