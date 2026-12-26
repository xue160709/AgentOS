# 小上下文与完整目标核对

## 接入顺序

从用户会说的一句话和一个可观测的结果开始。先记录未改版时的真实命令、模型请求或本地命中、候选列表和业务回执。锁定使用的 SDK 实物、Skill 文件、测试数据与账号范围。若一个动作可在本地明确识别，不要为了测量而增加一次模型调用。

1. **打开设置**。用路由和别名的注册表跨页查找。只有唯一匹配且当前允许、无未保存改动副作用时才导航。无需把整个页面或全部路由名发给模型。没有可见按钮也应测一遍。
2. **归档这个**。在发声时取当前窗口、工作区、选区和视图代数。只有一个目标、无焦点冲突才能按单条处理。确认时重读，切页、回切、重排、版本变化均使旧指代失效。
3. **第 20 条**。在完整展示顺序中按一开始计数，保留禁用位置。多列表先定位列表。不可用或只有局部页时，不能跳到下一个可用项。明确说“本页”时可由宿主封闭本页范围。
4. **按名字找**。授权读取器匹配名称和别名。重名就澄清。未加载全量数据时，由已有业务搜索接口按范围和参数白名单查询并检查后续游标。一条结果但有下一页不代表唯一。查询不产生写入权限。
5. **归档全部选中项**。区分选区、当前页和全部筛选结果。用可信预览显示操作、范围、数量、代表项和后果。仅在授权和成员仍匹配时一次提交。全量不会因候选或字节上限变成部分写入。

区分来源和结果位置。“把第 20 条排到第一位”以原始第 20 条为目标，第一位是单独校验的动作参数。“把日报放在第一位”按名解析，“排到第一位”需要唯一指向。Core 的 advanced 入口提供 `splitReorderDestination` 辅助区分，位置无效时拒绝。允许的动作、目标、排序范围及目的位置都要由宿主复核。仅支持置顶时，不能把任意重排请求改成置顶。确认时应检查原列表版本。

## SDK 与独立 Skill

桌面端先核对主进程、渲染进程和测试启动器的实际模块格式。SDK 入口用 ESM `import`。若启动器是 CommonJS，在初始化时用原生 `await import("@xue160709/omni-ui-core/advanced")`，或打包依赖。检查最终产物，避免转译器把导入改成不受支持的同步 `require()`。不要绕过包导出直接引用 dist。

独立使用从相邻 `scripts/interface.mjs` 导入，保留 `selection.mjs` 及两份同名声明文件。Core 根入口也导出同一实现的 `resolveSelector`、`selectionMatches`、`selectionSession`、`fitContext` 和 `measureContext`。不要在同一操作链中创建两份待确认状态。只需界面描述时无需安装包。宿主调用 `node .agents/skills/omniui/examples/check-selection.mjs` 即可在合成订单上跑完示例。

```md
<Interface version="1" revision="r6" />
<Collection id="orders" page="/orders" label="订单" resolve="selected,ordinal,query,all" fields="amount" />
<Action id="archive" ref="orders" effect="移入存档" confirm="required" />
```

放进受管配置的 public 行并按语义审核。只有真实业务支持时才声明对应 resolve。公开文件不写数量、选区、版本、业务 ID、模型回执或交易信息。可复用以前的 Template，只有 Collection 声明选择器。静态声明只用于发现。

```js
// 每轮只取需要的一层。不要把四层和本地原始对象一并拼进提示。
const overview = index.overview("订单")  // L0，用词检索公开入口
const options = { collection: "orders", total: 1000, allowed: ["archive"], disclose: ["amount"] }
const focus = index.describe("/orders", selectedRows, { ...options, level: "summary" })  // L1
const text = index.describe("/orders", selectedRows, { ...options, intent: "archive" })  // L2
const metrics = measureContext(text)
// L3，仅在目录另有可查能力且已得到用户授权时使用
const result = await search(index, "lookup", { name: "尾单" }, searchHost)
const matches = describeSearch(result, { disclose: ["label"] })
```

`overview` 最多提供八个入口。无检索词时只显示默认公开项。L1 只报告集合、数量和可用选择器，L2 才披露相关动作和允许的目标字段。L3 从同一 `interface.mjs` 导入 `search` 与 `describeSearch`。原始结果和分页游标留在宿主，发给模型的简报最多含本页三项，保留状态、未展示数量和是否还有下一页。单页仅有一项且存在下一页时仍为 choose。详情、原始选区、`summary()`、`find()` 和完整查询结果都供本地使用，不逐项追加到历史。每次切页、增量丢失或授权变化，重新获取当前最小视图。

`index.context` 返回对象，`index.describe` 返回只读类 MDX 提示文本。两者均按最终表示计费，按需选一种即可。禁止作为 JSX 执行。第二个参数只传当前选区。默认超过三条只给数量，不能用 targets 为空推断没有选中。按需能力由 intent 或宿主 promote 列表提升。动作还需 allowed。字段默认只有 id、version，label 需显式披露，其他标量字段取集合 fields 和 disclose 的交集。多个集合应指定 collection。字段名、标签、ID 也要先做脱敏。

`scope` 用宿主生成的不透明标识，包含账号、授权、窗口、页面、集合和筛选。revision 在范围、排序、选区或权限变化时单调递增，恢复旧界面也要递增。每行必须有稳定 id 和 version，内容恢复旧值也不能复用版本。complete 只在读取了完整授权范围时为 true。

```js
const result = index.resolve("orders", view, { kind: "ordinal", index: 20 })
const byName = resolveSelector(view, { kind: "query", text: "尾单" })
```

支持 selected、ordinal、query 和 all 四种固定结构。不可接收任意脚本、查询表达式、模型指定的版本或批准标志。返回 invalid、incomplete、missing、ambiguous 或 unavailable 时停止或补充信息。resolved 的 proof 仅供本地核对，不交给模型。未加载全表的大型服务应在服务端保留集合与版本，仅向客户端提供受会话约束的引用，不把未加载列表冒充完整集合。

## 操作通道

区分“归档这个”和“归档上周讨论的那一条”。前者用单一焦点，后者不能仅根据选中行猜测。描述性指代未命中确切名称时，Bridge 默认按相关动作保留少量候选。若宿主另有更严格的提示预算，应保留不同选项，放不下就缩小范围或请求用户点选。只有用户做出选择后才开始新一轮，危险操作仍需独立确认。

- React 的 `bridge.begin({text})` 进行本地候选筛选。默认最多三个，优先匹配明确名称、序号和焦点。若提供 maxObjects 则按指定上限和焦点优先策略。actionTerms 可提供每项动作的公共检索词，大型动作表按预算收窄，未展示的动作不能执行。单条提议用 `{action:"archive",selector:{kind:"query",text:"尾单"}}` 或已展示的 target，不能同时给两者。选择器须匹配原话和本轮公开目标。未命中时走授权查询，澄清后用新轮次，不绕过 Bridge。
- 批量走独立的 `selectionSession(host)`，不用单对象 Bridge 伪造一条“代表任务”。每个窗口和账号复用一个 session。发声开始调用 `const turn = session.begin()`。可信宿主确认范围和动作白名单后 `await turn.propose("archive", {kind:"all"})`。仅可信 UI 持有 approve 和 cancel。取消或切页也要撤销原会话。审批自开始 30 秒失效。该通道适合无附加参数的动作。带金额或收件人的操作必须另行绑定全部参数并展示后果。
- host.read 返回上述 SelectionView。用 `authorize(action, proof, signal)` 在提议和批准时分别核对动作、范围与每条记录，只返回布尔值。两次授权共用发声时的期限。取消、换轮或到期会触发等待中授权的 AbortSignal，调用方随即收到 stale。宿主即使忽略信号，迟到的授权也不会生效。授权函数不得写入。
- 独立 Skill 的单项 `operations(host)` 使用 `authorize(proposal, signal)`，同样在 30 秒内完成两次核对。SDK 的单条 `dispatchCommand` 可以传入 `signal` 取消权限或策略检查。已有确认的操作还受动作和批准两处有效期限制。无确认期限的普通动作由宿主设置取消策略。
- commit 在一笔业务事务内再次核权限、`selectionMatches(proof, latest)` 和 requestId 幂等，执行后返回同一 requestId 的 committed 回执。集合核对逐一比较有序 ID 和版本。已提交的业务操作不会随授权信号撤销。unverified 或 detached 时只按原请求查账。大集合核对在本地或服务器仍有成本。
- 无 SDK 的语音用 `const sentence = recording.start(source)`。识别回调捕获这一个句柄。sentence.interim 仅预览，sentence.stop 停录后还能接收一次 sentence.final，sentence.cancel 作废，recording.cancel 取消会话。让 startTurn 返回绑定本轮的 cancel 和 submit，submit 原样返回 needs_confirmation 预览，使录音取消或新发声也能撤销预览。不得在迟到回调中查找最新句柄。不要用设备名充当句子身份。新句子不撤销已发生的业务写入。
- 单句识别器自动断句时可直接调用 final。连续识别器使用 `voice(startTurn, { requireStop: true })`，将所有分段结果汇总为预览，整句话结束后依次调用 stop、final。不要把中间分段当指令。停录后默认等待 30 秒，可用 finalTimeoutMs 调整。取消或换轮后迟到的审批预览不会返回，已发出的请求保留 detached 和 requestId，按原单据核对。
- Core 的澄清走 needs_clarification → resolving → ready。pending 是本轮终态，后续通过 OperationLedger 收取业务回执。

## 预算与测量

默认硬上限 4,800 UTF-8 字节和 1,200 个预算单位。可带同步 countTokens(text) 计实际 tokenizer 的 token 数。未提供时按每字节一个单位保守计费，因此实际默认上限是 1,200 字节，报告中不得将字节写作 token。超限先删除可选状态和整组候选，不能剪断文本改变否定语义。最小投影仍放不下则抛 RangeError，提示用户缩小范围。宿主额外拼接的指令、历史、工具说明需单独测量完整请求。

升级前后用相同输入、同一测试账号与环境，固定对照版本和热身。记录每条文本、预期目标、实际目标、拒绝理由、可见后果和写入次数。分别报全局导航、依赖当前页、危险命令拒绝和自由改述。覆盖线索数、不同目的地数和语音样本准确率单列。计时分为读取与投影、命令到回执、页面就绪、可选 ASR 和推理。记录 P50、P95、样本数、失败与额外查询。未调用模型的命令实际输入为零，旁路投影开销不能当成真实在线推理耗时。
