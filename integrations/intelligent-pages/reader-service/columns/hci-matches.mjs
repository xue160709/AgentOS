// Adapted from IntelligentOS-APP/hci/matches.js (MIT). Local retrieval only.
// 情境、词语的匹配是待查线索，阅读库已有关系和两边共同标注需要分别核对。
import { hasTable } from '../library.mjs'
import { validId } from '../link-records.mjs'
import { ontologyQueries } from './ontology.mjs'
import { findingAt, parseJson } from './hci-study.mjs'
import { observations, recordKey } from './hci-observations.mjs'
import { refKey } from './hci-links.mjs'

const param = (s, max = 256) => typeof s === 'string' ? s.trim().slice(0, max) : ''

const rules = [
  [
    '核对助手是否真的执行',
    /助手|智能体|代理|自动化|语音预约|日历|agent|\bai\b/i,
    /声称安排|报完成|假完成|声称完成|说.{0,5}(做完|完成|预约好|约好)|是否真的安排|预约成功|日历.{0,8}(没|却|写入)|核实.{0,6}执行状态|查不到.{0,4}(预约|记录)/,
  ],
  ['语音任务的反馈', /语音助手|语音预约|通过语音|语音命令/, /确认|执行结果|日历|反馈|回执/],
  ['语音纠错', /语音|口述|听写|说话/, /改字|纠错|纠正|错误位置|文本编辑|修改.{0,4}文本|更正/],
  [
    '会议记录与说话人归属',
    /纪要|说话人|会议转写|会议转录/,
    /归属|错分|谁说|人名|说话人分离|发言者|错认|分不清|张冠李戴/,
  ],
  [
    '多任务切换与恢复',
    /多任务|多个任务|任务切换|切换任务|工作被打断|任务中断|多个窗口|几个窗口|[一二三四五六七八九十]个窗口|同时处理.{0,10}(文档|任务|工作)|多个助手|并行任务/,
    /注意力|恢复进度|切换|找回|打断|继续工作|分心|并行|中断/,
  ],
  ['读屏与空间导航', /盲人|低视力|读屏|视障|屏幕阅读器/, /导航|布局|结构|定位|顺序|方向|空间|概览/],
  [
    '跨人交接与知识传递',
    /交接|接手|交班|接班|师傅|经验传承|知识传递|工作交给|传授经验/,
    /流程|同事|工作|学徒|技能|维护|新人|项目|团队|班次|代码|文档|交班记录/,
  ],
  [
    '自动化审批与干预',
    /助手|智能体|代理|自动化|agent/i,
    /审批|批准|接管|中途干预|中途指令|接手控制|人工确认/,
  ],
  [
    '生成内容的事实核查',
    /生成|模型|聊天机器人|助手|人工智能|\bai\b/i,
    /引用来源|幻觉|核查|事实错误|核实来源|验证事实|编造|虚假信息/,
  ],
  ['个人信息与授权', /隐私|个人信息|个人数据|敏感信息/, /同意|授权|收集|共享|删除|撤回/],
  [
    '判断 AI 建议是否可信',
    /人工智能|模型|算法|自动化|\bai\b/i,
    /过度信任|过度依赖|校准信任|信任校准|盲目接受|是否采纳/,
  ],
  ['代码审查与质量验证', /代码|编程|程序员|开发者/, /评审|审查|审阅|代码质量|测试覆盖|代码审核/],
  ['无障碍辅助与操作障碍', /障碍用户|运动障碍|行动不便|手部障碍|肢体障碍/, /输入|操作|交互|选择|控制/],
  [
    '费用与用量预测',
    /用量费|账单|计费|收费|扣费|支出|开支|额外费用|隐藏费用|扣款/,
    /预估|费用预测|提醒|预算|超支|限额|超出|透明/,
  ],
  [
    '旁人在不知情时被记录',
    /路人|旁人|旁观者|周围的人|无关人员|陌生人|旁边的人/,
    /录音|摄像|录像|音频|拍摄|录制|隐私|收音|被记下|被记录|转写/,
  ],
  [
    '音视频精细剪辑',
    /音频|视频|短片|口播|播客|录像/,
    /剪辑|剪掉|剪完|剪切|剪辑点|删掉片段|剪接|音频编辑|视频编辑/,
  ],
  [
    '随手记录想法',
    /笔记|便签|便利贴|手写|速记|记事本|随手记录/,
    /灵感|念头|想法|点子|构思/,
    /忘记|忘了|快速|临时|当场|随时|随手|捕捉|没时间|来不及|记不住/,
  ],
  ['语音输入代码', /口述|听写|口头输入|语音输入|语音识别|语音编码/, /变量名|编程|代码|函数名|程序员/],
  [
    '自动化权限与确认负担',
    /助手|代理|智能体|自动化|权限|授权/,
    /重复确认|反复确认|确认疲劳|逐次确认|反复询问.{0,5}(同意|授权|批准)|每次.{0,6}(批准|授权|同意)|一律允许|习惯性.{0,5}(点击|同意|接受)/,
  ],
  [
    '生成图像的局部编辑',
    /图像|图片|图层|插图|插画|生成图|这张图/,
    /局部修改|局部编辑|局部调整|可编辑|只改|改动其他|修改细节|部分编辑|再编辑|改得动|分层编辑/,
  ],
  [
    '学生使用 AI 后的学习评估',
    /生成式|人工智能|大模型|助手|聊天机器人|\bai\b/i,
    /作业|学习成果|独立完成|学生能力|考试作弊|学习效果|学习成效/,
  ],
  [
    'AI 写作与个人表达',
    /生成式|人工智能|大模型|助手|自动生成|\bai\b/i,
    /写作风格|作者声音|个人风格|个人语气|写作声音|表达风格|自己的声音|自己的语气|文风|是谁在说话/,
  ],
  [
    '视频和录音中的内容定位',
    /视频|播客|录音|音频|录像/,
    /找到片段|定位片段|特定片段|哪一段|定位到|跳转|特定时刻|第几秒|原话|时间戳/,
  ],
  [
    '编程辅助与独立解题',
    /代码助手|编程助手|代码生成|辅助编程|生成代码|AI.{0,4}编程|编程.{0,4}AI/i,
    /独立|依赖|理解代码|知识迁移|自己写|过度依赖|独自解决|自主解决/,
  ],
  [
    '转人工时保留服务记录',
    /客服|客户服务|服务机器人|人工坐席|人工服务|客户支持/,
    /转人工|交给人|人工接手|重复描述|重复说明|来回转接|人工客服.{0,8}交接/,
  ],
  [
    '家庭照护中的信息交接',
    /家庭照护|家属|亲属|家人|照护者|家庭成员/,
    /就诊|用药|病历|病情|治疗|医嘱|复诊|看病|病史/,
    /记录|交接|共享|沟通|转告|同步|追踪|保存|查找/,
  ],
  ['设备佩戴负担', /眼镜|头显|可穿戴|头戴|耳机/, /疲劳|不愿佩戴|舒适|不适|重量|压迫|沉重/],
  [
    '屏幕内容与个人记忆',
    /助手|代理|智能体|个人记忆/,
    /屏幕内容|长期记忆|长期保存|屏幕记录|个人记忆|个人上下文/,
  ],
]
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const ignore = new Set(
  '的是 又要 做了 一次 结束 必须 造成 正在 额外 因为 很多 成为 容易 确保 能够 操作状态 等待 只有 不同 不能 现实 陌生人 主动 质量 之前 助手 状态 及时 执行 过程 单独 免费 附近 不是 可能 软件 这个 如何 怎样 那个 为什么 可以 已经 出现 用户 需要 通过 研究 存在 导致 确认 进行 方式 相关 情况 目前 任务 内容 系统 结果 发现 信息 完成 影响 问题 操作 时间 提供 数据 无法 没有 时会 觉得 成功 工作 设计 使用 他们 还有 自己 相同 目标 方法 选择 当时 希望 工具 所有 其他 一个 时候 但是 开始 帮助 实际 发生 得到 了解 直接 有人 什么 这样 对于 真的 做到 如果 让人 更加 看到 下次 还是 之后 才能 是否 仍然 这些 在于 项目 能否 解决 的话 每次 继续 比较 一起 知道 现在 依然 其中 这次 那些 然后 这种 事情 做完 应该 以及 同时 原来 一种 部分 已有 当中 开发者 学习者 参与者 设计师 你们 我们 分享 人们 传统 设备 具体 自动 体验 可靠 有效 平台 主题 价值 进入 产品 基于 场景 交互 对象 要求 起来 自主 处理 支持 明确 减少 保持 类似 有些 模型 提高 效率 避免 识别 提前 仍需 记录 观察 方案 适合 建议 感觉 做出 现有 用户界面 例如 界面 反复 准确 评估 当前 程序 只能 能用 到底 ai the and use with for from this that into 反而 什么时候 下一步 怎么 一份 哪些 谁在 一位 两个 不知道 来回 收到 即使 不然 表示 对方 越来越 这一 担心 找不到 朋友 别人 决定 有时 是否真的 大家 会不会 往往 一样 有没有 其实 正常 个人 服务 人的 本来 最后'.split(
    ' ',
  ),
)
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function words(text) {
  const found = new Set()
  let previous
  for (const w of segmenter.segment(text.toLowerCase())) {
    if (!w.isWordLike || w.segment.length < 2 || ignore.has(w.segment) || /^\d+$/.test(w.segment)) {
      previous = undefined
      continue
    }
    // Keep contiguous action/object phrases. Word order is important for
    // precise lookups, especially when each individual word is generic.
    if (previous) found.add(previous + w.segment)
    found.add(w.segment)
    previous = w.segment
    if (found.size >= 48) break
  }
  return [...found].sort((a, b) => b.length - a.length)
}

function findHints(text) {
  return rules.filter(([, ...patterns]) => patterns.every((rule) => rule.test(text))).map(([name]) => name)
}

// Build only the requested corpus. Keep the post-filter explanations; never
// turn a single generic keyword into an academic claim.
export function rank(records, text, manual = false) {
  const terms = manual ? [text.toLowerCase()] : words(text)
  const hints = manual ? [] : findHints(text)
  if (!terms.length && !hints.length) return []
  const pattern = terms.length ? new RegExp(terms.map(escapeRegExp).join('|'), 'gu') : null
  const df = new Map()
  const themeFrequency = new Map()
  const candidates = []
  for (const record of records) {
    const shared = record.hints.filter((t) => hints.includes(t))
    for (const name of shared) themeFrequency.set(name, (themeFrequency.get(name) || 0) + 1)
    const termsHere = new Set(pattern ? record.text.match(pattern) : [])
    if (!shared.length && !termsHere.size) continue
    for (const term of termsHere) df.set(term, (df.get(term) || 0) + 1)
    candidates.push({ record, shared, termsHere })
  }
  const ranked = []
  for (const { record, shared, termsHere } of candidates) {
    const hits = [...termsHere].filter(
      (t) =>
        manual ||
        (df.get(t) <= records.length * 0.04 &&
          ![...termsHere].some((longer) => longer !== t && longer.includes(t))),
    )
    // Separate a genuine phrase match from a few incidental short words.
    // A phrase and its own parts never count as independent support.
    const anchors = hits.filter((t) => t.length >= 3 && df.get(t) <= records.length * 0.005)
    const anchored = anchors.length >= 2 && anchors.some((t) => t.length >= 4)
    if (!manual && !shared.length && !anchored) continue
    // A rarer shared situation is more informative, with no preferred demo topic.
    const score =
      shared.reduce((s, t) => s + 18 + 5 * Math.log((records.length + 1) / (themeFrequency.get(t) + 1)), 0) +
      hits.reduce(
        (s, t) => s + Math.log((records.length + 1) / (df.get(t) + 1)) * Math.min(1.5, t.length / 2),
        0,
      )
    ranked.push({
      item: record.item,
      score,
      matched: hits.slice(0, 4),
      shared,
      level: shared.length ? 'theme' : 'terms',
    })
  }
  return ranked.sort((a, b) => b.score - a.score)
}

const indexed = (item, summary, context = summary) => ({
  item,
  text: summary.toLowerCase(),
  hints: findHints(context),
})
const cache = new WeakMap()
function academic(source) {
  if (!cache.has(source))
    cache.set(
      source,
      source.items.map((r) => indexed(r, r.body + ' ' + r.goal + ' ' + r.rawRole, r.body + ' ' + r.goal)),
    )
  return cache.get(source)
}
const supported = [
  'need',
  'case',
  'pulse',
  'opportunity',
  'topic',
  'fresh',
  'new',
  'story',
  'innovation',
  'angle',
  'weekly',
  'old',
  'future',
  'product',
  'tech',
  'judgment',
]
function textOf(item) {
  const data = parseJson(item.payload, {}) || {}
  const brief = (Array.isArray(data.blocks) ? data.blocks : [])
    .filter(
      (b) =>
        b &&
        (['使用情境', '想完成', '期待', '深层需要', '两难之间'].includes(b.title) ||
          String(b.title || '').startsWith('建议')),
    )
    .map((b) => b.body)
    .join(' ')
  return [item.title, item.lead, data.ask, brief?.slice(0, 135)].filter(Boolean).join(' ').slice(0, 360)
}
function articleReader(library) {
  if (!library.forSource?.('knowledge') || !library.forSource?.('reader')) return () => new Map()
  // 复用本体查询核对原件路径和摘要。缺库、版本不同或没有匹配时不推断共同标注。
  const article = ontologyQueries(library)['columnOntology.article']
  return (id) => {
    const refs = validId(id) ? article(id).data || [] : []
    return new Map(refs.map((t) => [refKey(t.namespace, t.id), t]))
  }
}
const sharedRefs = (refs, source) => refs.filter((t) => {
  const original = source.get(refKey(t.namespace, t.id))
  return original?.namespace === t.namespace && original.id === t.id
})

export function readerMatches(library, db, request) {
  const book = library.forSource?.('reader')?.book()
  if (!book) throw Error('missing_reader')
  const source = observations(library, db)
  const pid = param(request.pid)
  const number = param(request.number)
  const sample = number ? [source.byKey.get(recordKey(pid, number))].filter(Boolean) : source.byPaper.get(pid)
  if (!sample?.length) return []
  const docs = book.prepare(
    "SELECT id,kind,title,lead,day FROM item WHERE kind IN ('need','case','opportunity','topic') ORDER BY day DESC,ord,id",
  ).all().filter((r) => validId(r.id)).map((r) => indexed(r, r.title + ' ' + r.lead))
  const items = new Map()
  for (const r of sample) {
    for (const hit of rank(docs, r.body + ' ' + r.goal + ' ' + r.rawRole)) {
      if (!items.has(hit.item.id) || items.get(hit.item.id).score < hit.score)
        items.set(hit.item.id, { ...hit, number: r.number })
    }
  }
  const sourceRefs = articleReader(library)
  const ordered = [...items.values()].sort((a, b) => b.score - a.score)
  return ['case', 'need', 'opportunity', 'topic']
    .flatMap((k) => ordered.filter((h) => h.item.kind === k).slice(0, k === 'case' ? 3 : 2))
    .map((hit) => ({
      ...hit,
      refs: sharedRefs(source.byKey.get(recordKey(pid, hit.number))?.refs || [], sourceRefs(hit.item.id)),
    }))
}

export function studyMatches(library, db, request) {
  const id = param(request.id)
  const q = param(request.q, 100)
  let text = id ? '' : param(request.text, 360)
  let related = []
  const warnings = []
  if (id && !q) {
    const book = library.forSource?.('reader')?.book()
    if (!book) throw Error('missing_reader')
    const item = validId(id) && book.prepare('SELECT kind,title,lead,payload FROM item WHERE id=?').get(id)
    if (item && supported.includes(item.kind)) {
      text = textOf(item)
      if (hasTable(book, 'edge')) {
        related = book.prepare(
          "SELECT DISTINCT i.id,i.title,i.kind,e.reason FROM edge e JOIN item i " +
          "ON i.id=CASE WHEN e.a=? THEN e.b ELSE e.a END WHERE (e.a=? OR e.b=?) " +
          "AND i.kind IN ('need','opportunity','topic') ORDER BY e.weight DESC,i.id LIMIT 4",
        ).all(id, id, id).filter((item) => validId(item.id))
      }
    } else {
      warnings.push('没有找到可核对的阅读条目，请改用词语检索。')
    }
  }
  const source = observations(library, db)
  const candidates = rank(academic(source), q || text, !!q)
  const seen = new Set()
  const top = []
  for (const hit of candidates) {
    const row = hit.item
    if (seen.has(row.pid)) continue
    seen.add(row.pid)
    if (top.length < 5) top.push({ ...hit, item: row, paper: source.papers.get(row.pid) })
  }
  const refs = id ? articleReader(library)(id) : new Map()
  // 没有相近的论文时只提供概念范围，不能将同一概念当作相同情境。
  const concepts = top.length || q || !text ? [] : [...refs]
    .map(([key, t]) => {
      const n = source.direct.get(key)?.length || 0
      const lens = source.nodes?.byNode.get(key)
      return { ...t, n, topic: lens?.family, papers: lens?.n || 0 }
    })
    .filter((c) => c.n || c.papers)
    .sort((a, b) => (a.n || a.papers) - (b.n || b.papers))
    .slice(0, 4)
  if (top.length) {
    const located = hasTable(db, 'pain_locations')
    const detail = db.prepare(
      'SELECT p.method,p.brief,s.detail' + (located ? ',l.locations' : '') +
      ' FROM papers p LEFT JOIN studies s ON p.id=s.pid ' +
      (located ? 'LEFT JOIN pain_locations l ON p.id=l.pid AND l.number=? ' : '') +
      'WHERE p.id=?',
    )
    for (const hit of top) {
      const r = located ? detail.get(hit.item.number, hit.item.pid) : detail.get(hit.item.pid)
      hit.approach = r?.method || r?.brief
      hit.refs = sharedRefs(hit.item.refs, refs)
      Object.assign(hit, findingAt(r?.detail, r?.locations))
    }
  }
  return { top, related, concepts, warnings: [...source.warnings, ...warnings], total: seen.size }
}
