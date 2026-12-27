# 移除最后一个项目

- [x] 单项目菜单与命令允许移除，保留未知项目和 Bot 目录校验。
- [x] 清空后可重新创建，重启可从空快照恢复。
- [x] 开发自检通过。node --test 运行 electron 下 workspace-commands、workspace-command-client、workspace-session、chat-workspace-store、project-chat-renderer、bot-commands 共 109 项，first-use-navigation 8 项。tsc --noEmit 和 git diff --check 通过。未在桌面实点，未做独立正式验收。

基线 00edec6f93b615f0cbf26d88ffd2be6a1a83ebcf，代码及测试差异 SHA-256 为 f7153f04550bb16698ef9791726f68556fd74452d4c6c2cb22a05ba9e82297db。
