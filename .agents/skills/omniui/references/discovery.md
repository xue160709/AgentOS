# 从已有站点生成界面描述

复制整个 `omniui` 目录到目标项目 `.agents/skills/`。Node 22+。下面都在项目根执行，源码与浏览器采集结果放在构建输出之外。无需安装 OmniUI 包。

```sh
tool=.agents/skills/omniui/scripts/cli.mjs
node "$tool" --brief scan src interface.json
node "$tool" source src/App.tsx > source.local.json
node "$tool" capture http://127.0.0.1:5173/ > home.capture.json
# 在本地核对 public、proof 和采集证据后再生成
node "$tool" --brief generate interface.json dist
node "$tool" overview dist 订单
node "$tool" --brief update interface.json dist
node "$tool" --brief check interface.json dist
```

## 一份定义，两种读法

只维护 `interface.json` 的已核公开声明，或由 `layers` 投影已审清单。生成器自动写两份视图，禁止各改一份。先随站点更新读取脚本，再切换新入口。旧版直接解析根文件的接入改用 `discover(read)`。

- 外部 AI 从 `llms.txt` 跟随「界面能力」链接，按任务选择 Markdown 链接，读取相应类 MDX。相同一级路径的多个页面归入同一分支。仅有按需或条件声明的页面收在「按需与条件入口」。无路由的能力归到全局。动作跟随其模板或集合。每个导航文件至多 16 个链接，每个叶片至多 16 条主声明。按实际 UTF-8 字节分片，默认每份导航、叶片或详情 2400 字节，含文档头、模板依赖和详情链接。配置或 layers 适配器可设 directoryBytes（1024–64000）。字节数与模型 token 数不同。单条语义或独立详情过大时生成失败，缩短说明或拆分为独立能力，不能截断后果和确认规则。首尾名称是定位线索，查无结果不能据单片断言全站没有。
- 宿主调用 `discover(read)`，自动跟随入口的 `catalog` 指针，加载同目录的版本化完整索引。构建结果也提供 `catalogPath`。缓存返回的 index，跨页查找用 `index.find`，本轮摘要用 `index.overview`。只在需要时调用 `index.detail`。运行时选区、权限和执行回执仍由宿主核实。旧版单文件目录仍可读。
- 两条路径均只含允许公开的静态内容。网页部署时完整索引也可被公开读取，本地指检索发生在客户端。禁止把内部注册表、私有别名、选区或令牌写入任一视图。目录、索引与详情使用同一 revision。切换失败时保留原入口，过期时重新发现。

### 升级预检和缓存

```js
import { createDiscovery, verifyDiscovery } from "./.agents/skills/omniui/scripts/interface.mjs"
// read 使用生产环境相同的文件名白名单、同源和真实路径校验。
await verifyDiscovery(read) // 在构建或安装测试中读取所有公开详情，仅返回计数和修订号
const loadIndex = createDiscovery(read) // 每个可信的安装根创建一次
const index = await loadIndex() // 每次语音请求重新调用，入口不变时复用完整静态索引
```

- 逐项核对实际主进程、预加载器、打包清单、服务器和测试夹具。默认根只需在已有入口与详情规则上新增 `^/interface/catalog-[a-f0-9]{16}(?:-[1-9][0-9]*)?\.md$`。启用[语音纠错](vocabulary.md)时另准许同目录的固定文件 vocabulary.md。不要允许渲染进程传路径。对外静态站点还须发布整个 browse 目录。运行 `node .agents/skills/omniui/examples/check-directory.mjs`。再用真实宿主 reader 跑预检和一次跨页直达，阻止缺片、旧白名单或漏包上线。
- 小索引保留单文件。大索引在声明之间切分，根的 parts 标明总数，首片仍用 catalog-修订号.md，后续从 -2.md 开始。最多 128 片，每片最多 256000 个 JS 字符单元。按序拼合后统一验证模板引用和重复 ID。读者使用 discover 或 createDiscovery，不能把首片单独当成完整目录。
- 同根并发加载合并，重新读取 llms.txt 和根文件。切换时旧索引失效可按新入口重读一次。旧详情失败时重新发现并核实意图，切勿重复提交。只读静态缓存不承载账号、会话或权限。HTTP 发布时根需重新验证缓存，切换应整体发布，撤销的公开内容及时下线。

以“外观设置”为例，普通阅读依次跟随 `llms.txt → index.md → 设置 → 外观`。语音接入在初始化后用 `index.find("外观")` 命中同一个 ID，随后交由宿主判定能否直达，无需遍历目录。用 `node .agents/skills/omniui/examples/check-scan.mjs` 复跑分支与索引一致性检查。

用 `--brief` 时，扫描、生成、增量更新和检查只返回计数或修订号。完整草案保存在配置中，按 id、路径或组件只查涉及的行。检查仍会在漂移或待核时失败。本地程序需要结构化结果可省略标志，避免把输出全文贴进对话。

`overview dist [关键词]` 输出有预算的类 MDX。省略关键词只取默认入口。有关键词时先查全部可发现能力，再按预算显示最多 8 项。看 `count` 和 `omitted`，有省略需缩小查询或在本地消歧。只给本地程序使用的 `read` 返回完整 JSON，未给关键词会读出整个索引。

- 用真实源码目录和预览地址替换示例。仅 capture 使用目标项目的 `playwright-core` 和 Chrome，可传第二参数为 Chrome 绝对路径或设置 `CHROME_PATH`。本地无登录预览，只允许同源 GET。只保存控件类型、标注 ID、可见性与 AX 角色，不采输入值。检查采集文件后再引用，勿把它发布。没有浏览器时用源码生成待核草案。
- scan 初次创建、再次扫描更新草案。识别静态路径、HTML 首页、常见标签、组件与 SDK 字面量。inventory 是本地线索，removed 列出消失的自动项。动态路由和组件归属需人工校正。核对每项 public 的 page、component、role、effect、label。未审核行的 proof.reviewed 保持 false。生成器跳过并列入 pending，check 失败。给确认公开的行设置 true。冒名、权限未知、私有值都不能写入 public。不要用真实记录作标题。控件 ID 来自源码时核对 sourceId，跨页描述可以用业务语义替换机器标签。
- 将浏览器证据路径加到配置的 captures 数组。在对应 proof 加入 dom（data-capability 值）、role（AX 角色）、sdk（源码声明 ID）。按可用证据指定，缺失时不发布该项。角色存在只证明该页有此角色，业务含义仍需宿主确认。组件复用时用 Template 描述重复对象。追加搜索、后果、参数和确认见 [样例](../examples/approved.json)。对未知动作只写待核，推断无授权效力。
- 构建流程先构建应用，再 generate 到静态根。增量维护先重跑 scan、更新采集并确认新增项，再 update。generate 与 update 都只写变化文件。CI 独立运行 check，比较受管内容、待核项和过期详情。输出目录应独占写入，先在暂存目录校验，再整体切换部署。入口已存在时保留人工段与同址链接。更换 entry 时须核实原手工链接，冲突时中止。先写带修订号的目录、完整索引和详情，再换根入口，最后清理本入口拥有的旧文件。正在使用旧摘要的读取者遇到失效引用须重新发现，不能照旧执行。

直接调用 `defineAction({ id: "item.open", … })` 或带泛型的同类声明可提供 `proof.sdk` 线索。只认顶层静态 ID，忽略嵌套对象和动态值。展开属性放在显式 ID 之后可能覆盖它，须人工核对。声明本身不授予权限，移除后重新扫描并检查证明。

## 多目录与增量复核

推荐单根和多根统一使用 `scan --config interface.json src`，可在末尾追加更多根。配置路径相对当前工作目录，所有根相对配置文件目录。旧式 `scan src interface.json` 的两个位置参数均相对工作目录。两种形式保存后，update 和 check 均按配置目录还原根。首次扫描后先审核，再运行 update 与 check。

```sh
tool=.agents/skills/omniui/scripts/cli.mjs
node "$tool" --brief scan --config interface.json src modules desktop
# 审核 interface.json 的 public 和 proof，刷新本地采集证据
node "$tool" --brief update interface.json dist
node "$tool" --brief check interface.json dist
node .agents/skills/omniui/examples/check-scan.mjs
```

- 根目录记录在 scanRoot 或 scanRoots。update 和 check 复用这些目录，重叠路径只读一次。跳过符号链接、隐藏项、tests、__tests__、e2e、release、dist、build、out 等目录和 test/spec 文件。仅指定可信源码目录。
- 按 inventory 的 path 和源码顺序定位控件，用 draftId 找 public 同名项。静态属性优先级为 data-capability、id、name，data-testid 和 data-name 不作证明。匿名控件使用声明摘要，不保存正文和输入值。map 只算一份声明。匿名源码变化或重复声明数量变化时需复核，建议提供唯一稳定标识。扫描为轻量词法分析，复杂模板、动态属性须人工核实。
- 隐藏时给原行添加 `"visibility":"forbidden"`，保留原 id 和 generated。该行不会发布。升级后先 update，逐项对照 removedDraftIds（消失的自动草案，scan 时见 removed）与 pending，重新核实发生变化的隐藏项。新增项默认待核，不能批量批准。removedFiles 仅表示已清理的输出文件。update 可写出已核部分，pending 非空仍会阻止 check 通过。

## Electron 采集

本地 HTTP 预览支持 `#/settings`，记录为 `/settings`，去掉查询参数。`/home`、`#/home/` 和带查询的首页统一记录为 `/home`。普通锚点和 `/home/用户名/…` 不产生路由。capture 不开放 file://。在已有隔离渲染窗口中，只提取白名单控件的标签、静态 data-capability、角色和可见性。可信主进程核对窗口和当前路由，从该窗口的无障碍树提取未忽略的角色，按以下结构写入本地 local.json。

```json
{"route":"/settings","dom":[{"tag":"button","id":"open","role":null,"visible":true}],"roles":["button"]}
```

配置加入 `"captures":["local.json"]`，为 page 为 /settings 的对应行补充 `"proof":{"dom":"open","role":"button","reviewed":true}`（仅限已核实项，保留已有证明字段）。内存导航需宿主实证，不能从文件名猜测。禁止导出窗口 URL、文件路径、文本、值、查询串或凭据，勿给渲染进程开放任意读写或网络权限。

全量盘点、包装组件、宿主注册表、语音回执和分层发布见[覆盖审计](coverage.md)。

## TypeScript 接入

保留相邻的 `scripts/interface.mjs`、`scripts/selection.mjs`、`scripts/vocabulary.mjs` 及其同名 .d.mts 声明文件。使用语音、增量或操作会话时一并复制 `scripts/session.mjs` 和 `scripts/session.d.mts`。从应用入口按实际相对路径导入。严格模式可用 ESNext + Bundler 或 NodeNext + NodeNext（ESM 入口）。无需安装 SDK 或自建 `declare module`。

```ts
import { discover, type InterfaceIndex } from "./.agents/skills/omniui/scripts/interface.mjs"
const load = (read: (path: string) => Promise<string>): Promise<InterfaceIndex> => discover(read)
```

按 `row.kind` 和 `result.status` 收窄类型。实时标签的属性保留字符串。搜索结果 ID 可为字符串或整数，下一页游标为非负整数或 null，0 有效。摘要与消息并存时，先按用户目标区分实体和授权范围，按目标实体的稳定 ID 去重，再截断或分页。答复说明实际检索的项目、已加载范围、排除项及是否还有下一页。

## 可移植语法和消费

声明单行、自闭合、双引号字面量，不执行 Markdown、HTML、JS、import 或表达式。`parse` 丢弃未知声明，非法属性、重复标识、缺引用和不支持的版本拒绝整份数据。公开描述先写 Interface version="1" 和 revision，入口可在 Interface 上提供同目录 catalog 指针。完整索引写 Capability、Control、Template、Collection、Action、Lookup。路径是同源根相对路径，detail 是同目录文件加片段。confirm 仅 none 或 required。引用示例见 [公开描述](../examples/public.md) 和 [禁止输入](../examples/blocked.txt)。实时 Live、Item、Delta 只交给 `parse(text,true)`，不拼入公开文档。

```js
import { discover, search } from "./.agents/skills/omniui/scripts/interface.mjs"
const index = await discover(async path => {
  const res = await fetch(path, { redirect:"error", credentials:"omit" })
  if (!res.ok) throw Error("入口失效")
  return res.text()
})
const matches = index.find("订单")
const result = await search(index, "orders", {product:"显示器"}, host)
```

宿主提供 scope() 返回随账号、窗口或授权版本改变的标量，canRead(id) 校验最新权限，query(id,filters) 调用真实业务搜索并按权限筛选，只返回 items 和可选整数 next。宿主按能力设置 policies，例如 `{orders:{filters:["product"],returns:["product","eligible"]}}`。search 和 returns 为逗号分隔的字段名，只能缩小宿主白名单。筛选必须全部受支持，空条件需显式 allowEmpty。id 保留，数值 0 有效。禁止把私有结果写进摘要。根据 unknown、navigate、denied、unavailable、unsupported、empty、more（空页仍有后续）、choose、found 分别提示、导航或澄清。摘要按应用及 revision 缓存。默认只传 index.context(page,targets,{allowed})，目标只含 id、version。授权后用 disclose 指定 label 和集合 fields 中另行批准的字段，明确意图时再调用 index.detail(id,permitted)。visibility 支持 default、conditional、demand、forbidden。宿主可用 promote 显式指定提升的功能 ID，操作权限仍由宿主决定。

能力详情文件必须只有一个二级标题，标题和锚点与能力 ID 一致，不能混入其他章节、嵌套详情或禁止公开的行。

### 用途和控件效果

用户问“订单页有什么用”时，先按名称确定唯一能力，读取获准的详情。用页面标题、导语、路由和实际业务核实一句用途，写入这项能力的 `detailRows`。例如 `{"kind":"Capability","id":"orders","purpose":"查看历史订单、物流进度和可办理的售后服务"}`。生成结果如下。

```md
<Interface version="1" revision="r7" />
## orders
<Capability id="orders" purpose="查看历史订单、物流进度和可办理的售后服务" />
<Control id="orders.filter" page="/orders" component="Orders" role="searchbox" effect="按商品名筛选订单" />
```

用途行只允许当前能力的 id 和非空 purpose，整行需放得进默认预算。它只在详情内出现，没有路由、执行权或搜索参数。控件采用“能力 ID.控件名”，页面与所属能力一致。用 `part.find(r => r.kind === "Capability" && r.id === id)?.purpose` 读用途，按需另举相关控件的例子。通用侧栏和折叠按钮无法说明整页用途。缺少可靠依据时说明已知入口及尚缺的说明。用同一名称分别测试打开、提问、否定和带引号检索，提问不能触发导航或业务查询。

每份详情只属于一个能力，只有一个匹配锚点的二级标题。可以声明关联模板、子动作、查询和控件。详情不能重新声明其他能力、占用禁止 ID，或把另一个已注册动作改成免确认。复用同一控件时用 `所属能力.控件名`，保持页面、组件和可见性约束。静态读取按索引实例合并并发请求，失败后可以重试。修订变化时重新执行 discover。每个调用者都要独立通过 `permitted(id)` 和读取后的 `permitted(id, part)`。后者可核对冻结的所有子行，有任一未获准就拒绝整份详情。公开文件只含可供任何人读取的信息。确认、写入、查询和实时字段另行授权。

## 实时和桌面

`session.mjs` 导出 liveContext(snapshot,lookup)、operations(host)、voice(startTurn)。只读快照给 window、revision、epoch、seq、page、selected，服务端按稳定 ID 查 version。增量只返回新增或版本变化的 targets 与移除的 removed ID。base 不匹配、跨作用域或上次读取失败时返回完整最小选区。宿主确认及提交用 read() 重新取全选区，不以增量代替完整状态。宿主用 begin 捕获发声锚点，propose 只一次。authorize 负责逐次检查权限，resolve 从当前业务数据重建操作后果，commit 在业务事务内检查版本和幂等键。只有可信 UI 可持有 approve/cancel。请求不确定时按原 requestId 查账。不得把确认回调或存储对象传给模型。

Electron 由可信主进程核对 IPC 来源窗口、当前项目、真实选区与事件序号。异步返回和提交前再次核对授权、窗口及选区版本，过期即丢弃。磁盘记录可能落后于渲染窗口，缺少实时证据时先重新同步，禁止按旧选区执行。

桌面把相同的输出目录随包提供。可信主进程 fork scripts/desktop.mjs，唯一参数为随包根。父进程验证用户授权后在独占 IPC 发送 {id,control:"grant",account,window,revision,token,root,expires}，token 为每会话独立随机值（至少 16 字符），expires 为有限的毫秒整数时间戳，root 必须是绝对路径且为真实授权目录。不得将外部消息透传为 control。业务只允许 {id,request:{account,window,revision,token,method,filters}}，method 为 describe 或 files，返回 {id,result}。files 的 search 需声明 from,to,timeZone,cursor,limit，returns 声明 title,modifiedAt。files 仅返回授权目录直属普通文件的名称、引用和修改时间，排除隐藏项和链接。使用 month.mjs 的 desktopView(request,render) 按时区分页，撤权时先 clear 再发 {id,control:"revoke"}，退出时结束进程。不要给模型目录路径、凭证或写工具。

语音每句回调、停录与取消、选择器、批量审批和预算测量见[目标解析](selection.md)。
