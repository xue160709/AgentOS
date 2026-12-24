---
change_id: chg-20261224-chat-ui
revision: 1
change_type: product
status: delivered
deferred_at: 2026-12-25T00:03:33+08:00
verify_debt: [AC-CHATUI-001, AC-CHATUI-002, AC-CHATUI-003, AC-CHATUI-004, AC-CHATUI-005]
impl_commit: "5784b9eddbad09c53c40f929eb2c8f65a100a02b + files.sha256 0181e973ba7a708f4d7972d721a3f044287ce8ba10fe51986292f52eef96ff8b"
confirmation_source: "用户明确要求构建聊天渲染引擎，替代高自由度 HTML，沿用本轮统一视觉与延后验收"
aligned_at: 2026-12-24T23:55:08+08:00
verify_policy: deferred
---
# 聊天智能界面
替换助手消息的可执行 HTML，保留消息原文和普通 Markdown。按行显示内置控件，局部计算与交互不要求模型继续生成。只读记录仍为文本。用户追加要求仅聊天允许更高自由度 HTML。普通聊天在内置组件无法覆盖几何、结构图或动画时可展示受限 HTML 插图，支持 SVG、CSS 与折叠内容。历史组件提供只读源码，不调用脚本或代发消息。
完成定义为能边生成边操作、追加和收尾不丢输入、非法块可查看且不影响后文。状态限于当前挂载的消息，重开无需保留。项目应用与首页不在本次实现范围内。
