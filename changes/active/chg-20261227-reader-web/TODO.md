# 阅读首屏和 Web 栏目开发自检

## 初始项

- [x] 首次进入显示栏目名，重开预览与项目和目录绑定，推荐慢时不挡列表。隔离 Electron 窗口用两组资料源、相同目录 ID、600 毫秒模拟延迟检查首次打开、同源重开、异源重开和新列表替换。
- [x] 24 个模板可生成和导入，重复导入跳过，已有项目从阅读工具直达四栏。
- [x] 合成资料验证创意详情、人物账号对应、深读搜索与内容替换、月度总览与原件回查。验证命令见下方。
- [ ] 真实资料下逐项交互与正式验收，尚未执行。

## 新发现

- [x] Web 创意库原型使用独立结构和可选外部图片资料目录，单独呈现风险、边界和关联来源。未授权时不探测相邻目录。
- [x] 2026-12-30 修复情报中心重启后反复复制、校验数千个依赖文件并重编前端的问题。宿主按授权、源码和运行环境复用已校验的前端产物，首次准备依赖时分批复制并校验。打开期间能看到步骤、取消后重试，构建期间连续切栏只启动最后所选栏目的后端。
- [x] 以 48ca620 为基线，只合入本次修复。相同隔离配置下各重启三次，点击「今天」到正文可见的中位数从 14.413 秒降至 1.678 秒。本机 arm64 包在已装依赖的条件下首次构建用时 9.301 秒，重启后 2.940 秒。23 栏均可结束等待，含样本不足时的空态和资料缺失提示。已实测取消、重试、加载中连选「日报」「研究」及重启恢复。未覆盖用户真实资料、首次联网安装或独立正式验收。
- [ ] 另行跟踪 Web 对话组件的重试提示。原版和开发版都曾在 `scripts/project-app/web/ui.test.mjs` 的 `unknown outcome` 用例偶发失败。最终项目应用套件 260/260 通过，情报中心打开路径未使用此组件。

## 验证命令

```sh
npm run typecheck
node_modules/.bin/vite build
npm run test:project-app
node scripts/check-project-app-home.mjs
PROJECT_APP_TEST_BACKGROUND=1 npm run verify:project-app:web
node --test --test-concurrency=3 electron/project-app-{collection,engine}.test.mjs examples/project-apps/prepare-collection.test.mjs integrations/intelligent-pages/{collection,reader-host/index,reader-ui/render,reader-ui/status,reader-service/columns/{library,library-parity,library-render,article-review}}.test.mjs
```
