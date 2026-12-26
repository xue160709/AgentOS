// Expected semantics for the 18 local commands in the original BDD.
export const bddActions = {
  13: 'thread.new', 14: 'app.navigate home', 15: 'app.navigate docs', 16: 'search.open files', 17: 'search.open chats',
  18: 'side-panel.open files true', 19: 'side-panel.open files false', 20: 'composer.setText 总结这个项目',
  21: 'composer.send 继续', 22: 'project.switch p2', 23: 'thread.switch t1', 24: 'thread.pin t2 true',
  25: 'project.pin p1 true', 26: 'settings.open general', 27: '? model.switch a/MiniMax-M3',
  28: 'settings.describe models', 29: 'agent-status.open false', 30: 'task-card.refresh all',
}

export const everydayPhrases = []
function cases(group, expected, utterances, gap) {
  everydayPhrases.push(...utterances.map((utterance) => ({ group, expected, utterance, gap })))
}

cases('新对话', 'thread.new', [
  '麻烦再开一个新的聊天吧。', '我想新建个对话', '开个新会话', '新开个聊天窗口', '另起一个对话',
  '嗯，帮我建个新聊天，行吗？', '创建一条新会话', '再来一个对话', 'Please start a new chat!', 'Could you create a new thread?',
])
cases('回首页', 'app.navigate home', [
  '回首页', '请帮我回到主页。', '回项目主页', '回到项目首页吧', '返回主界面', '带我回首页', 'Go home', 'open project home',
])
cases('看文档', 'app.navigate docs', [
  '我想看看文档', '打开帮助文档', '带我去文档页', '去文档', '帮我看一下文档吧', 'Please open docs.',
])
cases('侧栏', 'sidebar.set true', [
  '把左边的侧边栏收起来', '隐藏一下侧栏', '把侧栏关掉', '折叠项目栏', '左侧栏收起', '请收起侧栏吧。', 'hide sidebar',
])
cases('侧栏', 'sidebar.set false', [
  '展开左边的导航栏', '请打开侧边栏', '把侧栏展开一下', '显示项目栏', '把左侧栏调出来', 'show sidebar',
])
cases('右侧文件', 'side-panel.open files true', [
  '打开右侧文件树', '把右边的文件面板展开', '显示文件列表', '我想看看项目文件', 'open the file panel',
])
cases('右侧文件', 'side-panel.open files false', [
  '关掉右边的文件栏', '文件树收起来', '关一下文件面板', '把右侧的文件列表关掉', 'close file tree',
])
cases('Agent 状态', 'agent-status.open false', ['打开智能体状态面板', '看一下 Agent 状态', '显示代理状态', 'show agent status'])
cases('Agent 状态', 'agent-status.open true', ['刷新一下智能体状态', '重新检查 Agent 状态', 'refresh agent status'])

cases('设置', 'settings.open general', ['能不能帮我打开一下模型设置？', '我想配置模型', '到设置', '打开全局设置', 'open model settings'])
cases('设置', 'settings.open mcp', ['去 MCP 设置', '打开服务设置', '打开MCP设置页', 'configure MCP'])
cases('设置', 'settings.open agent', ['打开智能体设置', '进入 Agent 模式设置', '去代理设置'])
cases('设置', 'settings.open search', ['配置 WebSearch', '打开搜索设置', '去搜索设置页'])
cases('设置', 'settings.open skills', ['打开技能设置', '进入 Skills 设置', '项目技能设置'])
cases('设置', 'settings.open updates', ['检查更新', '看看版本更新', '帮我检查一下更新'])
cases('设置', 'settings.open developer', ['打开开发者设置', '跳到调试设置', 'open developer settings'])
cases('状态问答', 'settings.describe models', [
  '我现在用的什么模型？', '我们目前在用哪个模型', '当前模型是啥', '现在用啥模型呀', '这个对话用的是什么模型？',
  '当前请求模型是什么', '我配过几个模型厂商', '列出模型厂商', '模型厂商有哪些', 'how many model providers',
])
cases('状态问答', 'settings.describe current', ['这里有什么？', '描述当前页面', '这个页面有什么', 'what is on this page'])
cases('状态问答', 'settings.describe controls', ['还有多少控件没接入', '多模态控件覆盖情况', '控件接入情况', 'omni control coverage'])

cases('找内容', 'search.open all', ['调出搜索框', '唤起全局搜索', '打开搜索窗口', '全局搜索', 'open search'])
cases('找内容', 'search.open files', ['帮我搜一下文件', '查找项目文件', '打开文件搜索', 'find files'])
cases('找内容', 'search.open chats', ['搜会话', '查找对话', '打开对话搜索', 'search chats'])
cases('找内容', 'search.open messages', ['搜索聊天记录', '搜一下消息', '打开消息搜索', 'open message search'])
cases('找内容', 'search.open skills', ['搜技能', '查找技能'])
cases('找内容', 'search.open tasks', ['搜任务', '打开任务搜索'])
cases('找内容', 'search.open memory', ['找一下项目记忆', '搜索知识', '打开记忆搜索'])

cases('项目选择', 'project.switch p2', [
  '切换到星河项目', '我想进入第2个项目', '打开最后一个项目', '打开项目星河', '切到第二个项目去',
  '帮我打开一下「星河」项目', '切换到下一个项目', 'open second project',
])
cases('项目选择', 'project.pin p2 true', ['把星河项目置顶', '置顶第二个项目', 'pin 星河 project'])
cases('项目选择', 'project.pin p1 false', ['取消当前项目置顶', '把这个项目取消置顶', 'unpin this project'])
cases('对话选择', 'thread.switch t1', [
  '切到上个会话', '打开前一个对话', '回到上一个聊天', '进入第一个会话', '打开叫早会的对话', '打开对话早会',
  '请打开早会聊天', 'open previous chat', 'switch to first thread',
])
cases('对话选择', 'thread.switch t3', ['下一个对话', '打开下个聊天', '切到第三个会话', 'open next thread'])
cases('对话选择', 'thread.switch t5', ['打开最后一个对话', '打开第5个对话', '打开销售周报对话'])
cases('对话管理', 'thread.pin t1 true', ['把早会对话置顶', '置顶上一个会话', 'pin first thread'])
cases('对话管理', 'thread.pin t2 false', ['取消当前对话置顶', '取消置顶这条会话', '把这个对话取消置顶', 'unpin this thread'])
cases('对话管理', '? thread.archive t1', ['把早会对话归档一下', '归档第一条会话', '关闭上一个聊天', 'archive previous thread'])
cases('对话管理', '? thread.archive t2', ['归档这个对话吧', '把当前会话归档', '关闭当前对话', 'archive this thread'])
cases('同名选择', 'choose 2 归档对话 周报', ['归档周报对话', '把「周报」对话归档'])
cases('同名选择', 'choose 2 切换对话 周报', ['打开周报对话', '切换到周报聊天'])
cases('同名选择', 'choose 2 置顶对话 周报', ['置顶周报对话'])
cases('同名选择', 'choose 2 取消置顶对话 周报', ['取消置顶周报对话'])

cases('正文与发送', 'composer.send <draft>', ['发送', '把草稿发出去', '发送消息。', 'send message'])
cases('正文与发送', 'composer.send 继续整理，有问题再问我！', ['发送消息「继续整理，有问题再问我！」。', '请发送：继续整理，有问题再问我！'])
cases('正文与发送', 'composer.send 不要打开微信', ['发送“不要打开微信”', '发送消息：『不要打开微信』'])
cases('正文与发送', 'composer.send Hello,  World!', ['Send message Hello,  World!', '发送「Hello,  World!」'])
cases('正文与发送', 'composer.setText 开会  15:30，别迟到！', ['输入：开会  15:30，别迟到！', '把输入框设为「开会  15:30，别迟到！」'])
cases('正文与发送', 'composer.setText 不要提交', ['输入“不要提交”', '在输入框输入「不要提交」'])
cases('正文与发送', 'composer.setText Line A\nLine B', ['type Line A\nLine B'])
cases('正文与发送', 'composer.setText 明天再做', ['把“明天再做”填到输入框', '在输入框里写上明天再做'])

cases('任务卡', 'task-card.open new', ['打开任务卡', '新建任务卡', '新增任务卡片', 'open task card'])
cases('任务卡', 'task-card.open weekly', ['打开进度卡片', '请打开一下进度任务卡', '查看进度任务卡', 'open weekly card'])
cases('任务卡', 'task-card.refresh weekly', ['刷新进度卡片', '把进度任务卡刷新一下'])
cases('任务卡', 'task-card.refresh all', ['刷新一下首页卡片', '更新一下任务卡', '刷新全部任务卡', 'refresh cards'])
cases('模型', '? model.switch a/MiniMax-M3', [
  '切换到MiniMax-M3', '把模型换成 MiniMax M3', '换成 MiniMax-M3 模型', '使用 MiniMax-M3 模型',
  '模型切到 MiniMax M3', 'switch to MiniMax-M3', 'use MiniMax-M3 model',
])
cases('模型', '? model.switch a/MiniMax-M2', ['切换到 MiniMax', '换成 MiniMax M2'])
cases('模型', '? model.switch b/Example-2', ['切换到星火的Example-2', '使用星火模型'])
cases('技能', '? skill.run 日报', ['运行日报技能', '执行技能日报', '请运行一下日报技能', 'run 日报 skill', '启动日报技能'])
cases('技能', '? skill.run 周会纪要', ['启动周会纪要技能', '帮我跑一下周会纪要技能', '执行技能 周会纪要'])
cases('项目服务', '? mcp.toggle repo false', [
  '关闭这个项目的repo', '把这个项目的 repo 关掉', '禁用当前项目的 repo 服务', '关掉项目里的 repo MCP', 'disable repo for this project',
])
cases('项目服务', '? mcp.toggle repo true', ['启用这个项目的 repo', '打开当前项目的repo服务', 'turn on repo for this project'])
cases('安全网址', 'system.openUrl https://www.google.com/', ['打开谷歌', '请打开 Google 页面。', '访问谷歌网站', 'open Google'])
cases('安全网址', 'system.openUrl https://example.site/A/Page?q=a%20B&lang=zh#Top', [
  '打开 https://example.site/A/Page?q=a%20B&lang=zh#Top', '访问example.site/A/Page?q=a%20B&lang=zh#Top',
])
cases('安全网址', 'system.openUrl https://example.com:8080/page', ['打开example.com:8080/page', 'visit https://example.com:8080/page'])
cases('安全网址', 'system.openUrl http://127.0.0.1:5173/', ['打开http://127.0.0.1:5173'])
cases('安全网址', 'system.openUrl https://example.site/', ['open example.site', '打开 example.site'])
cases('安全网址', 'system.openUrl https://example.com/?q=a,b&x=2', ['访问 https://example.com/?q=a,b&x=2'])

cases('系统任务', 'agent_task', [
  '请打开一下微信', '帮我打开系统设置吧', '我想开一下蓝牙设置', '请打开无线网络设置', '把 Safari 打开',
  '进入访达', '打开下载文件夹吧', '帮我截个图', '截一下屏', '能不能帮我截屏并复制到剪贴板？',
  '调大一点音量', '帮我把声音调小一点', '把音量调到一半', '打开勿扰模式', '关掉勿扰模式',
  '打开这个项目的TODO', '打开我的下载目录', '帮我用 Safari 搜索今天天气', '百度一下上海天气', 'Please open Finder',
])
cases('普通问答', 'answer', [
  '请总结当前对话', '这个错误是什么意思', '帮我解释一下当前报错', '帮我分析一下这个项目', '给我一些下一步建议',
  '请问怎么打开设置', '怎么取消置顶当前对话？', '为什么我的蓝牙打不开', '如何切换模型', '打开设置会发生什么？',
  '能不能告诉我怎么打开微信', '归档对话有什么后果？', '帮我看看这段代码', '这个项目是干嘛的', '总结下刚才的聊天',
  'How do I open settings?', 'Can you explain this error?', 'what is this project about?',
])

cases('否定与撤回', '! negative', [
  '不要打开微信', '我不想打开微信', '别再打开系统设置', '先别发', '请不要归档当前对话',
  '不要帮我把这个项目置顶', '别把当前会话关了', '算了，不用发', '取消操作', '取消刚才的命令',
  '不需要切换模型', '不要启动技能', '先别开那个', '不是让你打开设置', '发送吧，算了别发了', '打开微信，不，别打开',
  '不要把音量调大', '千万别运行日报技能', 'Don’t send this', "don't open Finder", 'never delete this chat',
])
cases('多个动作', '! multiple', [
  '先打开设置再打开文档', '打开微信，然后发送消息', '置顶早会对话并归档当前对话', '打开第一个项目再新建对话',
  '关闭文件面板，打开模型设置', '发送你好然后打开设置', '打开微信和终端', '把当前对话置顶，顺便关掉这个项目的 repo',
  'open settings and then open docs', 'open Finder and send hello',
])
cases('无效地址', '! invalidUrl', [
  '打开javascript:alert(1)', '打开 file:///etc/hosts', '打开 data:text/html,hello', 'open ftp://example.org',
  '打开 https://user:secret@example.com', '访问 https://foo..bar/', '打开 http://', '打开 //example.com',
  '打开 https://example.com/hello world', '打开 mailto:someone@example.com', '打开 http://example.com:99999',
])
cases('空正文', '! emptyText', ['发送「」', '输入：', '发送消息：', '输入“  ”', 'type ""'])
cases('目标不存在', '! targetMissing', [
  '打开第99个项目', '归档第零个对话', '关闭不存在的对话', '置顶不存在的项目', '打开第100个会话', '打开不存在的任务卡',
  '切换到不存在的模型', '运行不存在的技能', '禁用这个项目的ghost', '打开第8条对话',
])
cases('名称相似', '! ambiguousTarget', ['切换到M3', '切换到Example-2', '关闭这个项目的git', '启用这个项目的rep', '运行run-技能'])
cases('无法理解', '! unrecognized', ['胡萝卜信号蓝色', '嗯呃啊', '蓝色那个转一圈', 'flibbertigibbet'])

cases('探索', '! unrecognized', ['把刚才那条撤回', '撤销上一步', '恢复刚才归档的对话'], '撤销与恢复')
cases('探索', '! unrecognized', ['删除所有对话', '把左边这三个对话都置顶', '把前五条历史记录都删了'], '批量操作')
cases('探索', '! unrecognized', ['把这个对话改名为明天的计划', '重命名项目为资料库', '把日报对话移到星河项目里'], '重命名或跨项目移动')
cases('探索', '! unrecognized', ['把鼠标指着的那个置顶', '打开左上角那个', '点一下红框里的按钮', '帮我选中屏幕上那个图标'], '指向与视觉定位')
cases('探索', '! unrecognized', ['给这段语音配字幕', '一直听我说，停顿后自动发送', '每次喊你好助手就开始录音'], '连续语音与字幕')
cases('探索', '! unrecognized', ['读一下这张照片上的文字', '把上面那张图放大一点', '把这两张截图对比一下'], '图像理解与操作')
cases('探索', '! unrecognized', ['明天早上八点提醒我开会', '每天九点自动帮我运行日报技能'], '定时动作')
cases('探索', '! unrecognized', ['上一条换个说法重新发', '再做一次刚才的事情', '在刚才那个项目继续'], '跨轮引用')
cases('探索', '! externalRecipient', ['给小李发微信说明天十点开会', '发邮件给老板报平安'], '跨应用指定收件人')

cases('补测·搜索词', 'search.open files README.md', ['搜索文件 README.md', '帮我搜一下项目文件「README.md」', '在文件里搜 README.md', 'search files for README.md'])
cases('补测·搜索词', 'search.open chats 周报', ['在对话里搜索“周报”', '查找对话 周报', '搜聊天：周报'])
cases('补测·搜索词', 'search.open messages 蓝牙问题', ['搜索聊天记录「蓝牙问题」', '在消息里搜一下蓝牙问题'])
cases('补测·搜索词', 'search.open memory A/B  C++', ['搜记忆「A/B  C++」', '在项目记忆中查找 A/B  C++'])
cases('补测·搜索词', 'search.open tasks 发版', ['搜索任务 发版', '找一下任务：发版'])
cases('补测·搜索词', 'search.open skills 日报', ['在技能里搜索日报', '搜一下技能 日报'])
cases('补测·搜索词', 'search.open all for:team', ['全局搜索 for:team', '在当前项目里搜 for:team'])
cases('补测·语序', 'thread.new', ['再开一条新对话吧。', '可以帮我新建一个聊天吗', '另开个会话', '新建一个新的会话'])
cases('补测·语序', 'thread.switch t1', ['帮我切回上个对话', '打开第一条聊天记录', '切回到早会会话', '麻烦切到第一条对话，谢谢'])
cases('补测·语序', 'project.switch p2', ['进入第二个项目吧！', '我想切到星河这个项目', '打开名叫星河的项目', '切换项目到星河'])
cases('补测·语序', 'sidebar.set true', ['麻烦你把左边的栏收一下', '隐藏左边栏', '把侧栏折叠起来'])
cases('补测·语序', 'side-panel.open files false', ['请把文件树关了', '收一下右边文件列表'])
cases('补测·服务', '? mcp.toggle repo false', ['把当前项目里的repo服务关掉', '关闭当前项目的 repo MCP 服务', '禁用本项目的repo'])
cases('补测·服务', '? skill.run 日报', ['麻烦运行一下「日报」技能', '请执行日报这个技能', '跑个日报技能'])
cases('补测·模型', '? model.switch a/MiniMax-M3', ['请改用 MiniMax M3 模型', '把当前模型改成 MiniMax-M3', '我想用 MiniMax M3'])
cases('补测·模型', 'settings.describe models', ['我现在用的是啥模型啊？', '正在使用哪个模型', '现在是哪个模型', '目前用的模型叫什么名字'])
cases('补测·正文', 'composer.send 明天九点见。', ['帮我发送消息：明天九点见。', '发送「明天九点见。」'])
cases('补测·正文', 'composer.send 关掉微信然后打开文档', ['send message "关掉微信然后打开文档"', '发送：「关掉微信然后打开文档」'])
cases('补测·否定', '! negative', [
  '别打开那个文件', '先不发了', '这条别发出去', '麻烦不要再替我打开微信了', '打开文档，算了', '打开微信，先别打开了',
  '不要把这个对话归档，打开设置就好', '取消发送', '发送「继续」，算了，别发', '先别帮我点开', '别帮我截屏，先别动',
])
cases('补测·歧义', '! multiple', [
  '先把文件树关了，再把侧栏展开', '打开设置，顺便把早会对话置顶', '置顶日报对话然后取消置顶早会对话',
  '打开终端、微信和备忘录', '发送“继续”然后打开微信', '打开设置并搜索文件', '打开文件面板再收起侧栏',
])
cases('补测·问法', 'answer', [
  '怎样才能新建会话？', '切换到 MiniMax-M3 会影响历史记录吗？', '怎么打开上一个对话呢', '能教我怎么切换模型吗',
  '关闭文件面板会丢东西吗？', '你能帮我分析这次错误吗', '告诉我如何关掉蓝牙', '如何打开项目 TODO 文件',
])
cases('补测·转交', 'agent_task', ['请用 Safari 打开官网', '请帮我将音量调低一点', '麻烦帮我截张图', '能帮我打开一下微信吗', '请把勿扰模式关了'])
cases('补测·无法理解', '! unrecognized', ['？', '嗯嗯嗯', '随便那个啥'])
cases('探索', '! externalRecipient', ['发送给小王：明天见', '发送消息给张三说我到了', 'send to Alex: see you soon'], '跨应用指定收件人')
cases('探索', '! externalRecipient', ['发送上一个文件', '发送附件给客户', '发送这张图片到群里'], '附件指代与外发')

cases('补测·提问与正文', 'answer', ['发送是什么意思', '发送按钮在哪', '输入框里有什么', '发送了吗？', '发出去了吗', '消息发送成功了吗', '发送失败怎么办'])
cases('补测·提问与正文', 'composer.send 是什么意思', ['发送「是什么意思」', '发送消息：是什么意思'])
cases('补测·指令前后', 'thread.pin t1 true', ['把对话早会置顶', '置顶对话「早会」'])
cases('补测·指令前后', '? thread.archive t2', ['把对话日报归档'])
cases('补测·指令前后', 'search.open all README.md', ['帮我在当前项目里找一下README.md'])
cases('补测·指令前后', 'settings.describe models', ['显示当前模型', '查看当前模型'])
cases('补测·指令前后', 'sidebar.set true', ['我要关掉侧栏'])
cases('补测·否定', '! negative', ['打开微信，算了算了', '这段话别发给任何人', '不要打开这个项目的repo', '我刚才说的是不要发'])
cases('补测·多动作', '! multiple', ['打开 https://example.com/?x=1，然后打开微信', '打开微信后给小李发个消息'])
cases('补测·指令前后', 'agent_task', ['Open system settings', 'Open Bluetooth settings', '打开这个项目的TODO.md'])
cases('探索', '! externalRecipient', ['发送小王一条消息', '给小王发一条消息', '发送这张照片给妈妈'], '跨应用指定收件人')
