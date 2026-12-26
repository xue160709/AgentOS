# 从原始扫描到可复核的语音覆盖率

在可信源码仓库运行。用 `scan` 保存未筛选的原始清单，单独冻结它，之后不要用 update 改写这份基线。工具使用 Node 内置模块，不执行被扫描的源码。适配器由宿主根据真实路由、已注册命令、权限和测试结果生成，可由已有注册表批量导出。不要让模型根据名称批准动作。

## 运行顺序

```sh
tool=.agents/skills/omniui/scripts/cli.mjs
node "$tool" --brief scan --config inventory.json src
node "$tool" audit inventory.json adapter.json private/report.json
# 运行宿主测试，按 features[].binding 关联证据，重新生成报告
node "$tool" audit inventory.json adapter.json private/report.json
node "$tool" audit inventory.json adapter.json private/report.json --check
node "$tool" --brief layers inventory.json adapter.json dist
node "$tool" --brief layers inventory.json adapter.json dist --check
node "$tool" overview dist
node "$tool" overview dist 设置
node .agents/skills/omniui/examples/check-audit.mjs
```

首次可用 `{"version":1}` 查看自动建议。报告按源码结构提取角色、事件、局部语义词、路由、列表模板和敏感性，保留来源与判定依据。仅核实的标识、静态站内链接、注册处理器或精确规则可以关联功能。无映射保留 pending，多目标为 ambiguous。标签相同不会合并，查询串、动态地址和外部链接不自动指向目录项。下载、非当前窗口、事件拦截、ping 或属性展开的链接标为 modified-link，需按 linkEffect 和原键核实实际效果，不能仅按路径认定直达。报告不采集控件正文或输入值，但包含源码位置、参数及回执，应置于私有目录并排除在打包、上传和模型上下文外。

## 适配器示例

下面假设源码确有 `/settings`、`defineAction({id:"settings.open", …})` 和对应处理器。按实际来源调整，删除不适用的项。完整正反例见 [独立回归](../examples/check-audit.mjs)。

```json
{
  "version":1,
  "revision":"host-v1",
  "wrappers":[{"name":"SemanticButton","tag":"button","id":"semantic.id"}],
  "registry":[
    {"id":"settings","label":"设置","page":"/settings","destination":true,
     "action":"settings.open","params":{},"mode":"direct","layer":"L0",
     "sdk":true,"reviewed":true,"basis":"路由注册表和命令定义","requires":[],
     "controlIds":["settings-entry"],"handlers":["openSettings"]}
  ],
  "rules":[
    {"match":{"keys":["route:/settings"]},"feature":"settings"},
    {"match":{"category":"anchor"},"reason":"页内定位","remedy":"保留原生链接"}
  ],
  "evidence":[]
}
```

- 冻结文件移位时，`sourceBase` 指向原清单目录。适配器中的相对文件路径相对适配器本身。推荐填入首次返回的 `inventorySha256` 锁定源文件字节。每次修改命令、策略或运行端时更新 `revision`。可用 `baseConfig` 指向旧的已审生成配置，保留其 Template、条件 Action、Control 和 Lookup 详情。相同 Capability ID 合并，页面冲突拒绝，旧证明仍须通过。
- `rows[].key` 是原 public ID。控件按 draftId 关联到文件、组件、序号和当前行号。每个唯一路由只占一个 page-* 键，另有 routeKey（如 route:/settings）和所有来源 paths。`wrappers` 仅识别显式标签与静态属性或对象顶层 id，保留原生 domId。补充键 wrapper-* 位于 additional，不混入原始分母。
- `registry` 一项表示一个去重功能。页面位置用 page，只有 destination 才自动关联该路由和对应链接。action 与 params 描述宿主命令，不写入公开描述。sdk 为 true 时要求存在静态 defineAction。requires 列明选区、会话、权限等前提。mode 分 direct（可从其他页面一句完成）、context（依赖当前目标）、confirm（须确认）、navigate（只能导航）、discover（只能查到）、none（无能力）。没有原始键和包装键的额外能力需标 standalone 并保持独立计数。
- `rules` 复用精确匹配。match 字段取交集，各字段内数组取并集，可用 keys、path、kind、component、tag、wrapper、id、domId、href、handler、callHash、targetHash、linkEffect、category、group、page。path 按清单原路径。feature 指向已有注册项。只按组件名或文件名不能批量认定可执行。排除项写 reason 和 remedy。重复、孤儿、覆盖同一键的冲突规则会失败。带参数的处理器和动态链接不按函数名或基础路径自动关联。核对 callHash、targetHash 与原键，分别指定真实 command 参数与回执。显式关联必须核实业务效果相同，不能把页面内操作绑定到打开该页的命令。
- `evidence` 每个功能最多一条，例为 `{"feature":"settings","binding":"取自本次 features[].binding","via":"voice-final","passed":true,"receipt":"独立测试记录引用","assertion":"从首页到设置，地址与界面一致且仅一次"}`。由宿主测试在核对动作、参数、真实结果和次数后生成，失败填 false。只接受当前绑定，不能复制旧回执或把工具、点击、仅打开页面的结果当成功终稿。工具核对结构和关联，不证明外部测试记录真实。说明是否为模拟语音及是否使用真实模型。
- `summary.voiceDirect` 按原始线索统计关联到已实测 direct 的数量，`summary.features.voiceDirect` 按这些线索对应的唯一业务功能计数。共享同一操作的入口不代表逐个点击过。summary.additional 单列包装控件，summary.allFeatures 包括额外功能。按 byOutcome、byStatus、byMode 及逐行 reason、remedy 解释未直达项。未审核、未实测、需目标或确认均不计入直达。默认 check 校验账实一致与来源漂移，`requireReviewed:true` 额外禁止待核和歧义。基线有增删时保留旧报告，新建清单与报告路径做版本对照。

敏感边界优先于人工映射。原生和显式包装控件的 `data-mm-sensitive` 为 true、裸属性或动态未知值时，连同静态嵌套子控件按 forbidden 处理。显式 `"false"` 或 `{false}` 只排除这一条来源信号，不能取消祖先标记、密码字段保护或更严格的实时规则。运行时若按属性存在性拦截，应在无标记时移除属性。不得借独立注册项、旧证明、详情或规则重新公开受保护目标。

## 页面操作核验

1. 从点击或键盘事件追到父组件回调，继续检查失焦、卸载、刷新和防抖队列清空时调用的业务函数。记录哪一步可能写入本地存储、调用 IPC 或发送请求。不要用标签或函数名推断结果。
2. 用隔离数据分别在无改动和有未保存草稿时切换。等异步队列完成，核对目标视图、实际写入次数和持久化读回。两次都只改变当前标签且无写入，才可按只读导航继续验收。若草稿失焦时父回调会保存配置，先排除该入口或把“保存并切换”作为独立动作确认，验证取消零写入、批准只写一次。副作用不明时写明排除依据和补查步骤。
3. 按执行器核对确认要求。已审 Action（含父项已审的 detailRows）的 id 与明确的 proof.sdk 别名适用同一限制。标有 `confirm:"required"` 的动作只能按 `mode:"confirm"` 记录执行，并填入 requires 和实际确认回执。direct 或 context 冲突会被拒绝，换名或重算绑定不能恢复 forbidden 动作。仅发现或导航用 discover、navigate，不能把到达父页记成完成写入。

源码分析的 component 可能退回文件名。公开前换成已核实的业务组件名，逐个读取全部 L2 详情，检查是否混入源码路径、文件名、原始键或私有值。保留冻结清单的原键用于私下对照。

## 同一只读子视图的多种链接写法

仅当多个原生链接确实指向同一个固定子视图，且源码表达式不同，才需使用 `fixedLinks`。例如有一条 `<a href="/desk?view=grid">` 和两条 `<a href={tab('grid')}>`。宿主先静态核实每个键的路由定义、构造函数与最终地址，再按独立功能 ID 导航。不得执行被扫描代码、从父页推断子视图，或对所有同名函数套用一个地址。

以下片段使用首轮私有报告 `report` 和宿主逐键核实后的 `Map<原键, 完整站内地址>`，后者命名为 `checked`。可运行的静态解析、回执和反例见 [checkFixedLinks](../examples/check-audit.mjs)。

```js
import { createHash } from "node:crypto"
const sha = s => createHash("sha256").update(s, "utf8").digest("hex")
const fixedLinks = [...checked].map(([key, address]) => {
  const { sourceHash, targetHash } = report.rows.find(r => r.key === key)
  if (address !== "/desk?view=grid") throw Error("unreviewed route")
  return { key, sourceHash, targetHash, destinationHash: sha(address) }
})
const feature = {
  id: "desk.cards", label: "卡片视图", page: "/desk", layer: "L1",
  action: "desk.open", params: { id: "cards" }, mode: "direct", requires: [],
  reviewed: true, readOnly: true, basis: "已逐键核实固定路由表及只读命令", fixedLinks
}
const rule = { match: { keys: fixedLinks.map(p => p.key) }, feature: feature.id }
```

将 feature 和 rule 加入 registry 与 rules，不设 destination。先不填回执运行 audit 取得新 binding。宿主回放语音终稿，按白名单执行固定命令，核实实际子视图、完整地址和次数。在普通成功回执上增加 `destinationHash: sha(observedAddress)`，必须从实际完整站内地址取值。禁止从预期散列复制或仅核对父页。缺失回执时保持 untested。完整地址、参数、散列和回执留在私有侧，公开 page 只写父页。工具校验绑定与一致性，构造函数的真实含义和业务读回仍由宿主核实。

- 每组至少两个精确原键，逐一匹配当前 sourceHash、targetHash 和完整目标散列。至少一个来源必须是站内字面地址，格式限定为父路径加一个固定的 `?字段=值`，值只接受短标识符。其他来源可为相同地址、href 中单个固定同值字符串的构造表达式，或下述固定基址别名。无字面锚点、动态参数、额外查询、下载、事件、属性展开、异窗、敏感或依赖选区的来源不得合并。
- fixedLinks 会把扫描范围内的源码快照纳入 binding，防止构造函数变动后沿用旧回执。源码变动后重新核实并回放，扫描范围外的路由实现变更要更新 revision。单字符串写法和原有精确规则的证据格式保持不变。

### 固定基址别名

例如字面链接为 `/work/cards?tab=grid`，另一文件在静态导入之后写 `const root = section('cards')`，链接写 `href={select(root, { tab: 'grid' })}`。也可用 `const root = '/work/cards'`。仅支持模块开头的单一顶层常量，构造参数必须与父路径末段相同，字段名和值都要匹配字面链接。遮蔽、可变绑定或无法判定用途的引用均不合并。

宿主须逐键静态核对常量、两个构造函数、导入链和实际路由白名单，确认不会读取会话变量、重定向或写入。工具只检查语法、摘要与目标一致性，不执行源码。将相关源码纳入扫描范围，先把固定链接组放入 adapter.registry，再为该组中使用固定基址的每个来源补两项私有证明。下例的 aliasProof 是 fixedLinks 中该键的对象，checkedBase 为宿主核实的完整父路径。

```js
import { observeInventory } from "./scripts/audit-source.mjs"
const snapshot = observeInventory(inventoryPath, adapterPath, adapter)
aliasProof.baseHash = sha(checkedBase)
aliasProof.resolverHash = snapshot.resolverHash
```

源码快照变化时先重审辅助函数及导入链，不能自动替换旧摘要以通过检查。每个来源保留独立原键，等效别名只计一个业务功能。终稿应从不同视图出发，核对完整 URL、实际选中视图和导航次数。仅命中父页、到达其他标签、跳转无效或原地未发生预期切换，都不能签发成功回执。

## 最小披露

- L0 通过 `index.summary()` 取极简常用入口，只含 id、label、page。按注册顺序默认最多 6 项，l0Limit 可调，超出降为 L1。
- L1 缓存同一 revision 的本地索引。用 `index.find(关键词)` 跨页检索所有公开功能，包含按需项。search、returns、input 只描述字段，真实查询走宿主授权。只把相关候选交给模型。
- L2 按意图用 `index.detail(id, permitted)` 读业务详情。可填已审 detailRows，默认按同一功能合并重复控件。L1、L2 使用 demand，保留旧配置中的条件动作。相同标签需消歧。
- L3 只在宿主实时校验来源窗口、项目、授权、选区、版本、撤回、确认及业务回执。L3、private、forbidden 和未核实项均不进入公开能力表。旧适配器若同时写 direct 和 L3，保留 declaredMode 与原证据绑定，实际 mode 按 context 统计，不算全局直达。任何目录与审计结果都不授予执行能力。
