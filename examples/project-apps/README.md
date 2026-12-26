# 生成可独立打开的项目页面

使用 Node.js 22.18 或更新版本，在仓库根目录运行以下命令。目标目录必须尚不存在。

~~~sh
node examples/project-apps/prepare.mjs "$HOME/AgentOS-示例项目" --all
~~~

默认生成运行日历、日报原稿和写作书桌，`--basic` 等同于默认选项。`--all` 增加阳台浇水、厨房库存和读书摘录。每个项目的页面都在 `.agentos/pages/home/`，包含清单、客户端、类型和开发说明。示例使用合成数据，无需安装情报中心或写作插件。

参阅[使用说明](使用说明.md)和[项目页面插件说明](../../prd/project-app/page-plugins.md)。
