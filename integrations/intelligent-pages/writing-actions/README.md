# 写作页的发布和配图

默认只在本地编辑，不连接任何公众号、网站或模型。主进程只接受明确注入的 `AGENTOS_WRITING_PUBLISHING_JSON`，启动时取出后立即从环境中移除。不会搜索其他项目、配置文件、`.env`、Git 工作区或钥匙串。页面只能取得可用账号的名称、标识、网站及分支、分类和配图可用性，不能取得密钥。

## 配置

以下是这个环境变量的 JSON 结构，所有值均为示例。只保留实际需要的部分，通过受信任的本机启动器注入环境变量，然后重新启动 AgentOS。令牌和密钥不要写入应用源码、文章、聊天或版本库。

```json
{
  "accounts": [
    {
      "id": "direct",
      "name": "示例公众号",
      "appId": "REPLACE_APP_ID",
      "appSecret": "REPLACE_APP_SECRET",
      "thumbMediaId": "REPLACE_COVER_MEDIA_ID"
    },
    {
      "id": "draft-test",
      "name": "示例草稿服务",
      "serviceUrl": "https://draft.example.invalid/api/wechat/draft",
      "token": "REPLACE_DRAFT_SERVICE_TOKEN"
    }
  ],
  "website": {
    "repository": "example-owner/example-site",
    "branch": "preview",
    "token": "REPLACE_GITHUB_TOKEN"
  }
}
```

- `accounts` 可以省略。每个账号的 `id` 是唯一的短标识。直连微信时，封面优先取文章一级标题下的图片，没有图片则使用 `thumbMediaId`。草稿服务方式仅使用用户指定的 HTTPS 地址，`id` 同时作为服务端的 `wechatAccount`。服务须兼容原版 gzip 请求和 `mediaId` 回执。两种方式都只创建草稿。
- `website` 可以省略。仓库名是 GitHub 的 `owner/repository`，分支必须已存在。请只允许指定仓库的内容读写。站点需要能消费 `public/blogs/<分类>/*.md` 和 `public/attachments/*`。上传使用 GitHub GraphQL API，文章和图片进入同一个提交。提交前确认目标分支版本，已存在不同的同名文章时另行确认覆盖。分支保护或分支变化可能导致拒绝，不能强推。网页实际更新取决于网站部署。
- 配图使用宿主已绑定的写作项目、该项目默认模型和 `md-infographic` 技能。请在可编辑的已保存 Markdown 文章中点击「生成配图」。提交前展示模型、原文和额外要求，确认后由宿主项目对话执行，可能产生模型费用。需要权限或补充信息时，到项目对话处理。

## 执行边界

每次外发前都在宿主确认目标、内容及关联图片，之后复核已保存版本。页面和文章不能指定网络服务、凭据、任意本机路径或 Git 命令。发布只接受可编辑本地稿件。受保护来源、只读资料和失效版本不能直接发布或生成配图。先将需要处理的内容另存到自己的草稿。正文可完整确认的上限为 64,000 字，上传图片每张最多 10 MB，合计最多 24 MB，正文最多 64 张。

直连微信时，上传的自定义封面会保存在公众号永久素材库。同一页面会复用完全相同的草稿成功回执。若网络中断或目标端未返回有效 ID，请先在目标端检查，避免重复提交。关闭页面后，未发送的动作会失效，已送达外部系统的内容不能自动撤回。

## 开发自检

`node --test integrations/intelligent-pages/writing-actions/index.test.mjs` 使用临时写作目录、合成文章与图片、模拟微信及 GitHub 响应、模拟配图任务。测试不会访问真实账号、调用付费模型或执行 Git 推送。

博客命名和日期处理取自 IntelligentOS-APP 的写作模块，公众号封装参照该模块改写。许可见 [LICENSE](LICENSE)。
