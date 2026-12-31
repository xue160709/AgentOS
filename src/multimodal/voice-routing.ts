export type VoiceAutoRoute = 'command' | 'agent_task' | 'answer'

const INTERNAL_COMMAND_PATTERNS = [
  /^(新建|创建|再开|开一个).*(对话|聊天)$/i,
  /^(new|create|start).*(thread|chat)$/i,
  /^(打开|回到|返回|进入).*(首页|项目首页|主页面|文档页|文档|帮助文档)$/i,
  /^(open|go|back).*(home|workspace|docs|documentation)$/i,
  /^(打开|进入|配置|检查).*(模型设置|搜索设置|websearch|mcp|技能设置|skills|agent mode|agent 设置|智能体设置|项目助手(?:设置)?|更新设置|版本更新|开发者设置|调试设置)$/i,
  /^(open|configure|check).*(settings|model settings|search settings|websearch|mcp|skills|agent settings|updates|developer|debug)$/i,
  /^(打开|搜索|查找).*(全局搜索|搜索窗口|搜索当前项目|项目文件|文件搜索|对话搜索|聊天搜索|消息搜索|聊天记录|记忆搜索|知识|技能搜索|任务搜索)$/i,
  /^(open|search|find).*(search|files|chats|threads|messages|history|memory|knowledge|skills|tasks)$/i,
  /^(收起|隐藏|折叠|展开|显示|打开).*(侧栏|文件面板|文件树|辅助面板)$/i,
  /^(collapse|hide|expand|show|open|close).*(sidebar|file panel|file tree|side panel)$/i,
  /^(打开|显示|刷新).*(agent 状态|agent状态|状态面板)$/i,
  /^(open|show|refresh).*(agent status|status panel)$/i,
  /^(输入|把输入框设为|在输入框输入|发送|提交消息)/i,
  /^(type|write|send|submit message)/i,
  /^(归档|关闭|置顶|取消置顶).*((当前|这个).*)?(对话|聊天|项目)/i,
  /^(archive|pin|unpin).*(current|this|thread|chat|project)/i,
  /^close.*(thread|chat|project)/i,
  /^(刷新).*(任务卡|项目首页任务卡|卡片|首页卡片)$/i,
  /^(refresh).*(task cards|project home cards|cards)$/i,
  /^(运行|执行|启动).*(技能)$/i,
  /^(run|start).*(skill)$/i,
  /^(切换到|切换模型到|使用).*(模型|mini|max|claude|gpt|glm|m3|sonnet|opus|haiku)/i,
  /^(switch|use).*(model|mini|max|claude|gpt|glm|m3|sonnet|opus|haiku)/i,
  /^(关掉|关闭|禁用|打开|启用).*项目.*(mcp|server|服务)/i,
  /^(disable|turn off|enable|turn on).*(mcp|server).*(project)/i,
  /^(打开|访问).*(google|谷歌).*页面?$/i,
  /^(open|go to).*(google).*page?$/i,
  /(模型厂商|模型设置摘要|当前模型设置摘要|现在用的是哪个模型|当前请求模型|配置了哪些模型|列出模型厂商)/i,
  /^(?:what is on this page|summarize (?:current page|model settings))$/i,
  /(当前页面有什么|这里有什么|描述当前页面|总结当前页面|读取当前页面)/i,
  /(控件接入情况|控件实现情况|还有多少控件|多少控件.*omni|omni.*coverage|control coverage)/i,
]

const AGENT_TASK_PATTERNS = [
  /^(帮我)?(打开|进入|启动).*(macos|系统设置|wi-?fi|无线|蓝牙|声音|显示器|safari|微信|访达|finder|终端|terminal|活动监视器|备忘录|日历|邮件|下载文件夹|桌面文件夹|(?:当前|这个|本)项目.*todo)/i,
  /^(open|launch|show).*(system settings|wi-?fi|bluetooth|sound|display|safari|finder|terminal|activity monitor|notes|calendar|mail|downloads|desktop|todo)/i,
  /^(用\s*safari|用Safari).*(打开|搜索|百度|网页|页面)/i,
  /^(use safari).*(open|search|web|page)/i,
  /^(百度搜索|百度查|百度一下|用百度搜索).+/i,
  /^(百度搜索|搜索|打开).*(百度|网页|页面|http|https)/i,
  /^(截屏|截图|截图并复制|把(?:音量|声音)|调大|调小|静音|开启勿扰|关闭勿扰|打开最近的截图|关闭当前窗口|最小化当前窗口|切换到上一个应用)/i,
  /^(screenshot|capture|volume|mute|do not disturb|focus mode|close current window|minimize current window|switch to previous app)/i,
]

const ANSWER_PATTERNS = [
  /^(?:总结|分析|解释|看看|看下|看一下|说说|告诉我|给.*建议)/,
  /(?:会发生什么|有什么后果|有什么影响|干嘛的|怎么回事|有何区别)/,
  /(总结当前对话|解释当前报错|当前业务逻辑|业务逻辑是什么|帮我解释|帮我分析|帮我看看|报错|错误|异常)/i,
  /(是什么|为什么|怎么|如何|能不能|是否|原因|区别|说明一下|解释一下|总结一下|分析一下|下一步|建议)/i,
  /(summarize|explain|why|what is|what's|how to|how do|can you|could you|analyze|error|exception|next step)/i,
]

const composerPrefix = /^(?:发送(?:消息)?|提交消息|输入|在输入框输入|把输入框设为|send(?: message)?\b|submit message\b|type\b|write\b|set composer to\b)/i
const urlPrefix = /^(?:打开|访问|进入|open |visit |go to )\s*(?:[a-z][\w+.-]*:|\/\/|[\w.-]+\.[a-z]{2,}(?:[/:?#]|$))/i

// Only the host determines where the scope ends and the literal query starts.
// A malformed payload must not fall back to a query-free navigation rule.
const searchScopes: Record<string, string> = {
  全局: 'all', 当前项目: 'all', 项目文件: 'files', 文件: 'files', 对话: 'chats', 聊天: 'chats', 会话: 'chats',
  消息: 'messages', 聊天记录: 'messages', 项目记忆: 'memory', 记忆: 'memory', 知识: 'memory',
  任务: 'tasks', 技能: 'skills', files: 'files', chats: 'chats', messages: 'messages', tasks: 'tasks',
  skills: 'skills', memory: 'memory', threads: 'chats', knowledge: 'memory', 'chat history': 'messages', 'current project': 'all',
}
const scopePrefix = new RegExp('^(' + Object.keys(searchScopes).sort((a, b) => b.length - a.length).join('|') + ')', 'iu')
const searchQuotes: Record<string, string> = { '「': '」', '『': '』', '“': '”', '‘': '’', '"': '"', "'": "'" }
const ambiguousSearch = { error: 'ambiguousSearch' } as const
const emptySearch = { error: 'emptySearch' } as const

function searchPayload(name: string, raw: string):
  | { scope: string; query: string }
  | { error: 'ambiguousSearch' | 'emptySearch' | 'invalidSearchLength' } {
  const key = name.toLowerCase()
  if (!Object.hasOwn(searchScopes, key)) return ambiguousSearch
  const value = raw.trim().replace(/^[:：]\s*/, '').replace(/([」』”’"'])\s*[。！？.!?]$/u, '$1')
  const end = searchQuotes[value[0]]
  let query = value
  if (end) {
    // A closing quote followed by more text is not a single literal.
    if (value.length < 2 || value.indexOf(end, 1) !== value.length - 1) return ambiguousSearch
    query = value.slice(1, -1)
  } else if (/[「」『』“”‘’"']/u.test(value)) {
    return ambiguousSearch
  }
  if (!query.trim()) return emptySearch
  if (/[\r\n]/u.test(query) || query.length > 512) return { error: 'invalidSearchLength' } as const
  return { scope: searchScopes[key], query }
}

export function parseVoiceSearch(utterance: string) {
  const text = stripRequestWords(utterance)
  const located = /^在\s*(\S+?)\s*(?:里|中)(?:面)?\s*(?:帮我|请你?|给我|替我|麻烦你?)?\s*(?:搜索|搜|查找|找|查(?=一下))(?:一下)?([\s\S]*)$/u.exec(text)
  if (located) return searchPayload(located[1], located[2])

  const command = /^(全局搜索|全局搜|搜索|搜|查找|找|search\b|find\b)(?:一下)?([\s\S]*)$/iu.exec(text)
  if (!command) return
  const [, verb, raw] = command
  const tail = raw.trim()
  // Retain the existing page rules for 搜索文件, search settings, etc.
  if (!tail || /^(?:设置|settings)\s*[。！？.!?]?$/iu.test(tail)) return
  if (/^[:：「『“‘"']/u.test(tail)) return searchPayload('全局', tail)
  const english = /^(?:search|find)$/i.test(verb)
  if (english && /^for(?:\s+|$)/i.test(tail)) return searchPayload('全局', tail.slice(3))
  const about = /^(?:有关|关于|包含)\s*([「『“‘"'][\s\S]*?)\s*的\s*(\S+?)[。！？.!?]?$/u.exec(tail)
  if (about) return searchPayload(about[2], about[1])
  const area = scopePrefix.exec(tail)?.[1]
  if (area && !verb.startsWith('全局搜')) {
    const rest = tail.slice(area.length)
    if (!rest || /^[。！？.!?，,]+$/u.test(rest)) return
    const within = /^(?:里|中)(?:面)?(?:的|(?=[\s:：「『“‘"']|$))([\s\S]*)$/u.exec(rest)
    if (within) return searchPayload(area, within[1])
    if (/^[\s:：「『“‘"']/u.test(rest)) {
      const term = english ? rest.trimStart().replace(/^for(?:\s+|$)/i, '') : rest
      return searchPayload(area, term)
    }
  }
  if (/[「」『』“”‘’"']/u.test(tail)) return ambiguousSearch
  // Questions and bare scope names are not requests for a literal query.
  if (/(?:有什么用|是做什么的|有什么功能|支持哪些范围)[?？。]?$/u.test(tail) ||
      ANSWER_PATTERNS.some(pattern => pattern.test(tail)) || AGENT_TASK_PATTERNS.some(pattern => pattern.test(text))) return
  if (verb.startsWith('全局搜') || (!area && /^\s/u.test(raw))) return searchPayload('全局', tail)
}

export function isComposerQuestion(text: string) {
  // “发送是什么意思” is a question; “发送「是什么意思」” is a literal message.
  return /^(?:消息)?(?:发送(?:消息)?|发出去|提交消息|输入)(?:按钮|键|框|状态|结果|成功|失败|出去|完|了|里|的)*(?:是(?:什么|啥)|在哪|怎么|为什么|如何|有什么|有没有|了吗|没|是否|会不会|吗|[?？])/u.test(text)
}

export function classifyVoiceAutoRoute(utterance: string): VoiceAutoRoute {
  const text = normalizeVoiceCommand(utterance)
  if (isComposerQuestion(text)) return 'answer'
  if (/^(?:open|show|launch) (?:system|bluetooth|wi-?fi|sound|display) settings$/i.test(text)) return 'agent_task'
  if (!text || voiceSafetyBlock(text) || composerPrefix.test(text) || urlPrefix.test(text) || parseVoiceSearch(text)) return 'command'
  // A question about an operation must not be mistaken for a request to perform it.
  if (/^(?:怎样|怎么|如何|为什么|为啥|教我|请问怎么|how (?:can|do|to)\b)|(?:会发生什么|有什么后果|有什么影响|怎么操作|会影响|会丢|会不会|会清空|会删|会导致)/i.test(text)) return 'answer'
  if (/^(?:打开|置顶|取消置顶|归档|切换到|进入|关闭|刷新|查看).+(?:对话|聊天|项目|任务卡|卡片)$/i.test(text)) return 'command'
  if (INTERNAL_COMMAND_PATTERNS.some((pattern) => pattern.test(text))) return 'command'
  if (AGENT_TASK_PATTERNS.some((pattern) => pattern.test(text))) return 'agent_task'
  if (ANSWER_PATTERNS.some((pattern) => pattern.test(text))) return 'answer'
  return 'command'
}

export function voiceSafetyBlock(text: string, workspaceOp?: string): 'negative' | 'multiple' | 'externalRecipient' | undefined {
  // An unquoted dictated correction has no reliable boundary for the new
  // text. Do not offer to replace it with the correction itself.
  if (workspaceOp === 'replaceDraft' && !/[「『“"]/u.test(text)) {
    if (/(?:不对|算了|等一下|不要|先别|取消)(?:再|还是|先|别)?(?:改|换|替换|发|删|清|$)/u.test(text)) return 'negative'
    if (/(?:改成|改为|替换成|替换为|换成).+(?:改成|改为|替换成|替换为|换成)/u.test(text)) return 'multiple'
  }
  // A fully quoted payload is literal. A trailing correction after its closing
  // quote still takes priority over the request to send.
  if (composerPrefix.test(text) && /^\s*[:：]?\s*(?:「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|'[^']*')$/u.test(text.replace(composerPrefix, ''))) return
  if (/[「『“‘"']/u.test(text)) {
    const search = parseVoiceSearch(text)
    if (search && 'query' in search) return
  }
  if (urlPrefix.test(text) && !/[，；。](?:然后|接着|再|别|不要|算了|打开)/.test(text) && !/\s/.test(text.replace(/^(?:打开|访问|进入|open |visit |go to )\s*/i, ''))) return
  const negative = /^(?:(?:先|暂时|千万|请|你|我|还是|现在|能不能|麻烦|就|都|再|可|帮我|算了)[，,\s]*)*(?:别|不发|不要|不用|不许|取消发送|禁止|停止执行|取消操作|取消刚才|算了|不想|不需要|没让|不是让|不是要|无需|不准|不用了)|^(?:do not|don['’]t|never|cancel|stop)\b/i
  const correction = /(?:(?:这条|这一句|这个|这段话)别|先别|算了|不要|别再|别把|不用|不想|不必|别去|勿|[，,。；;]\s*(?:不[，,]\s*)?别)(?:帮我)?(?:打开|发|归档|关|置顶|切换|运行|执行|修改|删除|启用|禁用|开)|[，,。；;]\s*(?:算了|取消|等等|停下|先不要|不对|算了算了)(?:[，,。；;]|别|不|$)/u
  if (negative.test(text) || correction.test(text)) return 'negative'
  if (/^(?:打开|启动).+?(?:后|再|然后)给.+?发/.test(text)) return 'multiple'
  if (/^(?:发送(?:消息)?|提交消息)\s*(?:给|至|到|附件|.{1,15}一条(?:消息|短信)|[这那上下一](?:个|张|条|一份|一个|一张|份)?(?:文件|图片|照片|附件|截图))|^send(?: message)?\s+to\s+|^给.+?(?:发微信|发短信|发邮件|发(?:一条|个)?消息)|^发(?:邮件|微信|短信)给/i.test(text)) return 'externalRecipient'
  // This exact, argument-free request only opens the existing question for
  // editing. Its final clause describes the destination of that single action.
  if (workspaceOp === 'resumeDiscussion') return
  const several = /(?:然后|接着|顺便|[，,；;]\s*(?:再|并)?|并且|并|再|同时)\s*(?:帮我)?(?:打开|发送|输入|归档|关掉|关闭|置顶|取消置顶|切换|运行|执行|删除|新建|创建|保存|启动|修改|启用|禁用|把|将|搜索|收起|展开|显示|隐藏|刷新)|\b(?:and then|and)\s+(?:open|send|archive|pin|delete|run|close)\b/i
  if (several.test(text) || /^(?:打开|关闭|启动|运行|置顶|归档|删除)[^「“"」”]+(?:以及|和|、).+/u.test(text)) return 'multiple'
}

function stripRequestWords(value: string) {
  return value.trim()
    .replace(/^(?:(?:嗯|呃|那个|麻烦(?:你)?|劳驾|请(?:你)?|能不能|可以|能否|能(?=帮我)|帮我|替我|给我|我想要?|我需要|我要)[，,\s]*)+(?=打开|看|查|配置|搜|全局搜|显示|隐藏|收|展开|关|刷新|更新|检查|切|换|回|返|进|新|建|创|开|再|设置|把|将|置顶|取消|归档|输入|在输入框|发|运行|执行|用|启|禁|访问|截|调|解释|总结|帮我|来|去|找|跳|到|让我|不要|别|先|跑|带我|另起|另开|改用|在.+(?:里|中)(?:面)?\s*(?:帮我|请你?|给我|替我|麻烦你?)?\s*(?:搜|查找|找|查一下))/u, '')
    .replace(/^(?:please\s+|(?:could|can|would) you (?:please )?)/i, '')
    .trim()
}

export function normalizeVoiceCommand(value: string): string {
  const text = stripRequestWords(value)
    .replace(/^把([「“"][\s\S]+[」”"])(?:填|写|放)(?:到|进)输入框(?:里)?[。！]?$/, '输入$1')
    .replace(/^在输入框里?(?:写上|填入|写入|输入)/, '输入')
  // Never fold spaces, case, question marks or sentence particles in a payload.
  if (isComposerQuestion(text)) return text
  if (composerPrefix.test(text)) {
    return text.replace(/([」』”])\s*[。！？]$/, '$1').replace(/^(发送(?:消息)?|提交消息|send(?: message)?)[。！!]$/i, '$1')
  }
  if (urlPrefix.test(text)) return text.replace(/[。！]$/, '')
  if (parseVoiceSearch(text)) return text
  const simple = text.replace(/\s+/g, ' ').replace(/[。！!，,？?.]+$/u, '')
    .replace(/(?:[，, ]*(?:一下(?:子)?|一下下|好吗|好不好|行吗|可以吗|谢谢你?|啊|吧|呗|呀|嘛|啦|吗))+$|(?<=项目|对话|会话)去$/u, '').trim()
    .replace(/^(打开|查看|搜|搜索|收起|刷新|更新|显示|隐藏|关掉|关闭|运行|执行|切换|切到|展开|新建|创建|进入|检查|找|跑)一下/, '$1')
    .replace(/^收一下/, '收起')
    .replace(/^(把|将)(.+?)收$/, '$1$2收起')
    .replace(/^(把|将)(.+?)折叠起来$/, '$1$2折叠')
    .replace(/^(把|将)(.+?)关了$/, '$1$2关掉')
    .replace(/^(?:开一下|开下)(?=.+设置$)/, '打开')
    .replace(/^关一下/, '关闭')
    .replace(/^(?:把|将)(.+?)(?:给我)?(打开|关掉|关闭|收起来?|折叠|展开|显示|隐藏|归档|置顶|取消置顶|刷新|调出来)$/, '$2$1')
    .replace(/^(左侧栏|右侧栏|侧边栏|侧栏|文件树|文件面板)(收起来?|展开|显示|隐藏|打开|关掉)$/, '$2$1')
    .replace(/^(open|close|show|hide) the /i, '$1 ')
    .replace(/^create a new /i, 'create new ')
    .replace(/^把(?:当前)?草稿(?:发出去|发掉|发送出去)$/, '发送')
  return normalizeObjects(normalizeNavigation(simple))
}

function normalizeNavigation(text: string) {
  // 只折叠完整导航口令的礼貌词。名称、选区和原文负载仍交给各自的解析器。
  const category = /^(?:(?:带我)?去设置里(?:看看|看一下)|(?:让我)?(?:看看|查看|打开|调出)\s*)(模型和工具|模型与工具|模型|版本更新|搜索|MCP|Agent\s*模式|智能体)\s*(?:的?设置)(?:给我看看|看看)?$/iu.exec(text)
    ?? /^(?:带我)?去设置里(?:看看|看一下)(模型和工具|模型与工具|版本更新|搜索|MCP|Agent\s*模式|智能体)$/iu.exec(text)
  if (category) {
    const key = category[1].replace(/\s/g, '').toLowerCase()
    return '打开' + (key.startsWith('模型') ? '模型' : key === '版本更新' ? '更新'
      : key === 'agent模式' ? '智能体' : key === 'mcp' ? 'MCP' : key) + '设置'
  }
  return text
    .replace(/^(?:进|进入|去|打开)(资料库|记忆(?:库)?)看看$|^(?:让我)?看看(资料库|记忆)(?:里(?:面)?都?(?:存了|有)些什么)?$/, (_, name, area) => '打开' + (name || area))
    .replace(/^(?:收起(?:来)?|折起(?:来)?|折叠|隐藏)(?:旁边|左边|左侧)(?:那个|那条|的)?(?:侧栏|边栏|侧边栏)$/, '收起侧栏')
    .replace(/^(?:把|将)?(?:左边的?|左侧的?)?(?:侧边栏|侧栏)折起来$/, '收起侧栏')
    .replace(/^(?:调出来?|打开|显示|展开)(?:这个|当前|本)项目的?(?:文件列表|文件树|文件面板)$/, '打开文件面板')
    .replace(/^(?:我想|我要)?(?:在这儿|在这里|在首页|在项目首页)?(?:加|添加|新增|建|新建)(?:一?张|一个)(?:任务卡|任务卡片)$/, '新建任务卡')
    .replace(/^(?:把|将)?(?:项目)?首页(?:上)?的?(?:全部|所有)?(?:任务)?卡片都?刷新(?:一下|一遍)?$/, '刷新任务卡')
    .replace(/^(?:让我)?看(?:一下|看)(.+?)([这那](?:一)?[条段])(?:对话|会话|聊天)$/, '打开$1$2对话')
    .replace(/^(?:再|重新)?(?:开|建|来|创建|新建|新开|另起|另开)(?:个|一个|一条|条)?新?(?:的)?(?:对话|聊天|会话|聊天窗口|聊天框|对话框)$/, '新建对话')
    .replace(/^(?:带我)?(?:回|回到|返回[到至]?|切回)(项目)?(?:主页|首页|主界面)$/, '回到$1首页')
    .replace(/^(?:带我)?(?:去|到|切换到|跳转到|打开)(项目)?(?:主页|首页|主界面)$/, '打开$1首页')
    .replace(/^(打开|切换到)(第[一二三四五六七八九十两0-9]+条)聊天记录$/, '$1$2对话')
    .replace(/^(?:把|将)?左边的栏(收起|展开)$/, '$1侧栏')
    .replace(/^收起左边的栏$/, '收起侧栏')
    .replace(/设置页(?:面)?$/, '设置')
    .replace(/^(?:去|到|跳到|跳转到|带我去|进到|进入|看看|看下|看一下|切到|回到|切回到|切回)(?=.+(?:设置|文档|对话|会话|聊天|项目|面板|卡片|任务卡|状态)$|设置$|文档页?$|项目文件$)/, '打开')
    .replace(/^(?:收起来|收拢|关掉|关闭|隐藏|收起|折叠)(?:左边的?|左侧的?|左)?(?:侧边栏|侧栏|边栏|项目栏|导航栏)$/, '收起侧栏')
    .replace(/^(?:展开|打开|显示|调出来?)(?:左边的?|左侧的?|左)?(?:侧边栏|侧栏|边栏|项目栏|导航栏)$/, '展开侧栏')
    .replace(/^(打开|展开|显示|关掉|隐藏|关闭|收起来?)(?:右边的?|右侧的?)?(?:文件列表|文件栏|文件面板|文件树|文件侧栏)$/, (_, verb: string) => /打开|展开|显示/.test(verb) ? '打开文件面板' : '关闭文件面板')
    .replace(/^(?:打开|访问)\s*(?:谷歌|google)\s*(?:网站|网页|主页|首页)?$/i, '打开谷歌页面')
    .replace(/^(?:调出来?|唤起|叫出)(?:全局)?搜索(?:框|栏|窗口)?$/, '打开全局搜索')
    .replace(/^(?:查找|找|搜|搜索)(?:项目)?(文件|记忆|知识|聊天|对话|会话|消息|技能|任务)$/, (_, scope: string) => '搜索' + (scope === '会话' ? '对话' : scope))
    .replace(/^(?:打开|显示|查看)\s*(?:智能体|代理|Agent)\s*状态(?:面板)?$/i, '打开Agent状态')
    .replace(/^刷新\s*(?:智能体|代理|Agent)\s*状态(?:面板)?$/i, '刷新Agent状态')
    .replace(/^打开(?:系统)?偏好设置$/, '打开系统设置')
    .replace(/^打开全局设置$/, '打开设置')
    .replace(/^打开服务设置$/, '打开MCP设置')
    .replace(/^打开\s*(?:代理|Agent\s*模式)\s*设置$/i, '打开智能体设置')
    .replace(/^(?:看看|查看|打开)(?:版本)?更新$/, '打开更新设置')
    .replace(/^(?:打开|新增|新建)任务卡片$/, '打开任务卡')
    .replace(/^(?:更新|刷新)(?:全部|所有)?任务卡片?$/, '刷新任务卡')
    .replace(/^(?:我|我们)?(?:现在|目前|当前)?(?:我|我们|这个对话)?(?:正在)?(?:用|在用|使用|用的|使用的|用的是|使用的是)(?:啥|什么|哪个)模型$/, '现在用的是哪个模型')
    .replace(/^(?:目前|当前|现在)(?:的)?(?:请求)?模型(?:是啥|是什么|是哪个)$/, '现在用的是哪个模型')
    .replace(/^(?:我|我们)?(?:配过|配置过|配置了)(?:多少个?|几个)模型厂商$/, '模型厂商数量')
    .replace(/^(?:现在|当前|目前)?(?:是(?:哪个|什么)模型|用的模型叫什么(?:名字)?)$/, '现在用的是哪个模型')
    .replace(/^(?:显示|查看)(?:当前|现在使用的)(?:请求)?模型$/, '现在用的是哪个模型')
    .replace(/^(?:这个页面|当前页面|这里)有什么$|^what is on this page$/i, '描述当前页面')
}

function normalizeObjects(text: string) {
  return text
    .replace(/^(?:把|将)?(?:当前)?模型(?:改成|改为|换为|切换为)\s*/, '切换到')
    .replace(/^(?:我想)?(?:用|改用)\s*([a-z][\w.\- ]*\d[\w.\- ]*)$/i, '切换到$1')
    .replace(/^(?:切到|换到|换成|切换成|把模型换成|把模型切到|把模型切换到|模型切换到|模型切到|切换模型为|切换模型到|换个模型用)\s*/, '切换到')
    .replace(/^(?:切换到|换成)(.+)模型$/, '切换到$1')
    .replace(/^(?:用|改用)(.+)模型$/, '使用$1模型')
    .replace(/^跑(?:个)?(.+)技能$/, '运行$1技能')
    .replace(/^(运行|执行|启动)(.+)这个技能$/, '$1$2技能')
    .replace(/^切换项目到(.+)$/, '切换到$1项目')
    .replace(/^(打开|进入|切换到)(.+)这个项目$/, '$1$2项目')
    .replace(/^(关掉|关闭|禁用|启用|打开)(?:这个|当前|本)?项目(?:的|里的?|中的?)\s*(.+?)\s*(?:MCP(?:\s*服务)?|服务)$/i, '$1这个项目的$2')
    .replace(/^(关掉|关闭|禁用|启用|打开)(?:当前|本)项目(?:的|里的?|中的?)\s*(.+)$/i, '$1这个项目的$2')
    .replace(/^(打开|关闭|归档|切换到|置顶|取消置顶)(.+)(?:会话|聊天)$/, '$1$2对话')
    // A title introduced by “名叫” is literal even when the title is “这个”.
    .replace(/^(打开|关闭|归档|切换到|置顶|取消置顶)(?:名)?叫(?:做)?(.+)的(对话|项目)$/, (_, verb: string, name: string, noun: string) =>
      verb + (noun === '对话' ? '「' + name + '」' : name) + noun)
    // Keep a thread pointer distinct from an explicit request for the active chat.
    .replace(/^(置顶|取消置顶|归档|关闭)(本|此|这(?:一)?[条个])(对话|项目)$/, (_, verb: string, ref: string, noun: string) =>
      verb + (noun === '对话' && ref.startsWith('这') ? '这个' : '当前') + noun)
    .replace(/^(?:打个|截个|截张|截一下)(?:屏|图)$/, '截屏')
    .replace(/^(?:帮忙)?(?:截个图|截屏|截图)(?:并|然后)?(?:拷贝|复制)(?:到)?剪贴板$/, '截图并复制到剪贴板')
    .replace(/^(?:打开)?(?:第)?(上一个|下一个)(?:的)?(?:对话|会话|聊天)$/, '打开$1对话')
    .replace(/^将(声音|音量)/, '把$1')
    .replace(/^打开勿扰(?:模式)?$/, '开启勿扰模式')
    .replace(/^关掉勿扰(?:模式)?$/, '关闭勿扰模式')
    .replace(/^打开(?:我的)?(桌面|下载)(?:目录|文件夹)$/, '打开$1文件夹')
    .trim()
}
