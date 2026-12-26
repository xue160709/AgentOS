# 阅读首屏和 Web 栏目开发自检

## 初始项

- [x] 首次进入显示栏目名，重开预览与项目和目录绑定，推荐慢时不挡列表。隔离 Electron 窗口用两组资料源、相同目录 ID、600 毫秒模拟延迟检查首次打开、同源重开、异源重开和新列表替换。
- [x] 24 个模板可生成和导入，重复导入跳过，已有项目从阅读工具直达四栏。
- [x] 合成资料验证创意详情、人物账号对应、深读搜索与内容替换、月度总览与原件回查。验证命令见下方。
- [ ] 真实资料下逐项交互与正式验收，尚未执行。

## 新发现

- [x] Web 创意库原型使用独立结构和可选外部图片资料目录，单独呈现风险、边界和关联来源。未授权时不探测相邻目录。

## 验证命令

```sh
npm run typecheck
node --test --test-concurrency=3 electron/project-app-{collection,engine}.test.mjs examples/project-apps/prepare-collection.test.mjs integrations/intelligent-pages/{collection,reader-host/index,reader-ui/render,reader-ui/status,reader-service/columns/{library,library-parity,library-render,article-review}}.test.mjs
```
