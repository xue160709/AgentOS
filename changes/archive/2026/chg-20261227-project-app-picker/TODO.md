# 项目应用选择
- [x] 一次选择完成识别，单项预选，多项点选，保留默认首页及外部导入。
- [x] 更换目录、无应用、错误恢复与更多设置自检。

开发自检通过。npm run typecheck、git diff --check 和 electron 下 project-pages、desktop-seam、workspace-commands、first-use-navigation、project-app-v2、project-app-engine 共 92 项通过。首次 91 项通过，1 项因沙箱禁止监听回环端口失败，沙箱外重跑 project-app-v2 全部 16 项通过。临时目录验证清单识别和实际保存。独立 Electron 窗口使用模拟目录选择、发现及保存接口检查多选一、切换、空目录、无效来源、取消和更多设置。未做完整桌面端独立验收。

基线 00edec6f93b615f0cbf26d88ffd2be6a1a83ebcf。涉及的代码及测试文件相对基线的差异 SHA-256 为 cc274c141aa2f47d8a0e84db889a5434f3a20182126f495d501a3b83d36bbeb0，包含同文件既有改动。
