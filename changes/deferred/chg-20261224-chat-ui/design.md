# 设计
DI-1 复用 Transcript 的助手消息分段及主题变量。原生表单、可访问标签、键盘焦点、数字等宽、图表保留文字值，窄屏只让表格内部滚动。
DI-2 主进程 agent-context 提供新协议示例。客户端仅解释白名单 JSON 行和有限算术，禁止执行字符串，不增加 IPC。围栏位置与控件 ID 保持稳定。解析失败仅展示转义原文。

DI-3 仅普通 ChatPage 线程提供默认关闭的 ChatHtmlFallback 上下文。chat-html 块仅在闭合后接受 geometry、diagram、animation 三类声明，并检查内容特征。宿主不能判断任意内容的业务必要性，选择由模型根据指令完成。独立模板解析、DOMPurify、空 sandbox 和限制资源的 CSP 共同约束输出。不提供脚本桥或消息回调。
