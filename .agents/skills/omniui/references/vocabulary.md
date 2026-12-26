# 一份语音导航纠错词表

先比较原文、历史转写、标准名称三个输入的处理结果。只有原文能唯一打开已审核目标、转写却失去目标的案例才进入候选。原文也不命中时查应用语法和目标别名。真实听写、消息、用户搜索词、路径、联系人和私人名称不得公开。

## 生成与更新

1. 用脱敏、允许公开的导航样本，在静态目录外准备配对数组。例如 `[{"heard":"切到研究版。","expected":"切到研究板","target":"research.board"}]`。保留独立新说法作复测。
2. 执行下列命令，草案包含去重的词片、频次、冲突和跳过数量。检查边界，确保是有意义的短词。相同错误词有多个正解时不要发布。禁止整句记忆和自动批量批准。

```sh
tool=.agents/skills/omniui/scripts/cli.mjs
node "$tool" suggest private/pairs.json > private/draft.json
node .agents/skills/omniui/examples/check-vocabulary.mjs
```

3. 按 from、to、target 合并已有规则，保留仍有效的审核项。将审核后的规则放入已有 interface.json 的 vocabulary 数组。使用 layers 时在最终 adapter 配置中维护这一个数组，adapter 如有声明则替代 base 的规则。不要单独维护第二份词表。每条仅需以下字段。

```json
{"vocabulary":[{"from":"研究版","to":"研究板","target":"research.board","reviewed":true}]}
```

4. 运行原项目 update 和 check 或 layers 命令。词表与目标必须在同一批公开声明中有效。没有已核规则则不生成词表。删除最后一条后自动清理受管文件。待核规则阻止 check。生成器只把已核短词和能力 ID 写入入口同级唯一的 `vocabulary.md`，如 `<Correction from="研究版" to="研究板" target="research.board" />`。它是公开文件，任何人均可下载。不要手改输出。
5. 将同目录固定文件加入真实宿主和打包白名单，运行 `await verifyDiscovery(read)`。核对缓存更新、缺文件、路径限制和换版。缺失或过期时预检报错，运行时跳过纠错，原导航继续可用。

## 接入

主进程从可信录音会话取原始终稿。仅在只读页面导航内使用，保留原句和原目标。不得把纠正文本写回输入框、搜索参数、历史记录或发送链路。由宿主先排除否定、多意图、内容输入、业务操作和非导航请求。对未识别的句子，必须先有独立的导航语境依据，不能从任意文本尝试执行指令。

```ts
const load = createDiscovery(read) // 每个可信根一次
const index = await load()
const candidate = index.correctNavigation(finalText, resolveNavigation)
```

resolveNavigation 是无副作用的同步函数。原句和纠正句都经过它，唯一命中时返回允许直达的能力 ID，允许纠错的未命中返回 undefined，歧义、禁止或非导航返回 null。只有一次替换且解析到规则绑定的 ID 才会返回 {text,target}。SDK 不执行操作。原句优先。再次核验目标、权限、版本、会话和窗口，按原有安全路径导航。只有直接调用 Core 而不读文件时才需要单独调用 createNavigationCorrector(rules)。

比较开启和关闭词表时的真实目标、误跳、耗时和未命中原因。分开报告已见样本、新说法和真实音频。核对已有正确指令、同名目标、重复词、否定、引用、搜索及输入不会被错误替换。已有人工配对只能证明回放修复，不能推断识别引擎准确率提高。
