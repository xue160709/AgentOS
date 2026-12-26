# 项目页面插件

## 打开已有页面

将包含 `.agentos/pages` 的项目目录添加到 AgentOS。每个页面占用一个子目录，清单放在该子目录的 `agentos.json`。切回窗口时会刷新列表。发现阶段只读取清单，不安装依赖或运行插件。损坏的清单和符号链接会被跳过。

外部页面可放在任意本地目录。在项目设置的「项目页面」点「添加已有页面」，选中直接包含清单的目录。绑定保存在本机，源码留在原地。每个项目内标识唯一。同一插件放入两个项目时，授权和私有数据分别保存。移动外部目录后，重新选择新位置即可替换离线绑定。

设置中可停用、启用、撤销授权、从源码更新、恢复上一版或解除外部绑定。停用和解除绑定保留源码及数据。已绑定为项目首页的页面由首页设置管理。打开的插件检测到源码变化时会提示更新。先保存编辑，再确认更新。更新失败保留可运行版本。回退只切换代码，数据库不会随版本回滚。

## 情报中心和写作

将 newAgentOS 作为项目添加，保留以下目录结构。

~~~text
newAgentOS/.agentos/pages/
  intelligent-pages/agentos.json
  intelligent-pages/client/
  intelligent-pages/server/
  writing/agentos.json
  writing/client/
  writing/server/
~~~

情报中心的 23 个入口由插件清单声明。Reader 是插件内负责显示栏目和文章的 React 组件。写作独立启动，可使用同项目的引用。HCI 图谱等资料仍要在项目中单独添加相应目录。安装插件不会授予新资料目录。

两个插件均使用 Web 界面和完整 Node.js 后端，首次运行或代码变更时需核对源码、依赖和权限。请只授权可信插件。完整 Node.js 代码具有当前系统用户的本机权限，项目目录列表不能限制它的全部文件访问。阅读服务需要 Node.js 22.13 或更新版本。

旧项目和会话保留原位。清单的 replaces 声明仅将拥有共同资料目录的旧入口关联至新页面。首次读取时另行确认是否关联旧书桌、笔记、摘录及草稿。拒绝后保留原件。若有唯一匹配的旧写作目录，则继续使用其中的草稿。发布账号改由写作插件私有数据目录的 publishing.json 提供，不自动复制宿主凭据。配图通过项目 Agent 发起，带工具的任务需另行确认。

## 创建新页面

新建项目首页默认放入 `.agentos/pages/home/`，新建网页运行目录为 `.agentos/pages/web/`。已有旧目录继续使用原路径。其他页面可直接在 `.agentos/pages/<页面名>/` 创建，参考[独立示例](../../examples/project-apps/README.md)。

原生页面使用 client/App.tsx。需要 DOM 的插件使用 api 2、mode web、client/main.tsx。可选服务端位于 server/index.ts。声明依赖时同时提供锁文件。以下是可放在原生示例目录中的最小清单。

~~~json
{"id":"demo","name":"示例","api":1,"version":"1.0.0","permissions":[]}
~~~

Web 插件通过 @agentos/sdk 的 project.get() 取得当前 navigationId、entryUrl 和同项目已启用的页面标识。pages.open(id, url) 用于项目内跳转，pages.dirty(boolean) 标记未保存的编辑。插件自己解释页面地址。AgentOS 负责检查目标是否可用。
