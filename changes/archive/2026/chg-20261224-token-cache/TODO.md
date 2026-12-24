# 开发自检
- [x] 重启后先显示已存数字，刷新中保持上次结果。
- [x] 未变化日志跳过读取，切换时间范围复用汇总。
- [x] 追加、删除、重复刷新及收据去重符合 AC-REC-3。

## 2026-12-24 自检

- AC-REC-3 及相邻回归。node --test electron/cli-activity.test.mjs 通过 15/15。原始版本重启首屏缺少总量，修复后四工具临时样本返回 2,152。工作线程内无变更刷新打开日志 0 次、重写缓存 0 次、SQLite 子进程 0 次。追加 9 后总数增加 9，重复刷新保持不变。删除、并发刷新、新会话、损坏重建、旧缓存升级和 SQLite 索引变化也通过。
- node_modules/.bin/tsc --noEmit --pretty false 和 git diff --check 目标文件均退出 0。可复核 diff 覆盖 electron/activity 下 catalog、files、sources、summary 和 electron/cli-activity.test.mjs，已在独立分支排除最近会话导航改动并复测通过。
- 仅开发自检。未对真实历史库计时。跨日重算时间范围，重启仍读取应用收据和部分会话头，文件变化按整份会话重算。项目名在后台核对后显示。
