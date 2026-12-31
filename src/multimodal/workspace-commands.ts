// 只解析本地工作区的单个操作。这里只产生语义和槽位，不接受选择器、业务 ID 或任意调用。
type Phrase = { zh: string; en: string; patterns: RegExp[]; confirm: boolean }
const read = (zh: string, en: string, ...patterns: RegExp[]): Phrase => ({ zh, en, patterns, confirm: false })
const review = (zh: string, en: string, ...patterns: RegExp[]): Phrase => ({ zh, en, patterns, confirm: true })

export const workspaceCommands = {
  // 项目、目录与侧栏
  projectList: read('展开项目目录列表', 'Show projects and paths', /^(?:展开|打开|显示|查看)(?:项目)?(?:首页上?的?)?(?:这个|那个)?(?:(?:能看到|带|有)(?:文件夹|目录)?路径的)?项目(?:列表|下拉菜单|选择器)$/),
  addProject: read('打开新增项目', 'Open the new project form', /^(?:打开|调出|显示)?(?:新增|添加|新建)(?:一?个)?项目(?:的?(?:窗口|弹窗|表单|对话框))?$/),
  revealProject: read('在文件管理器定位项目', 'Reveal project folder', /^(?:在|用)(?:访达|Finder|文件管理器)(?:里|中)?(?:定位到?|选中|显示)(.+?)的?项目(?:文件夹|目录)$/i),
  relocateFolder: read('重新定位项目文件夹', 'Locate project folder again', /^(?:给|为)(?:这个|当前|本)?项目里?的?(.+?)文件夹重新(?:选个位置|选择位置|定位)$/, /^重新定位(?:项目里的?)?(.+?)文件夹$/),
  addFolder: read('选择项目附加目录', 'Choose an additional project folder', /^(?:给|为|在)(?:这个|当前|本)?项目(?:里|中)?再?(?:加|添加|追加)(?:一?个|一?份)?(?:资料|新)?(?:文件夹|目录)$/),
  primaryFolder: read('预选项目主目录', 'Select primary folder in draft', /^(?:把|将)(.+?)设(?:成|为)(?:这个|当前|本)?项目的?主(?:文件夹|目录)$/),
  unbindFolder: review('从设置草稿移除目录关联', 'Remove folder link from draft', /^(?:把|将)(.+?)从(?:这个|当前|本)?项目的?(?:文件夹|目录)列表里?(?:拿掉|移除|去掉)$/),
  moveProject: review('调整项目顺序', 'Reorder projects', /^(?:把|将)(.+?)项目(?:挪|移|移动|排)到(.+?)项目(?:的)?(下面|后面|前面|上面)$/),
  collapseProject: read('折叠一个项目', 'Collapse one project', /^只?(?:收起|折叠)(.+?)(?:项目)?下面的(?:内容|对话|列表|技能)$/, /^只?(?:收起|折叠)(.+?)项目$/),
  widenSidebar: read('调整左侧栏宽度', 'Resize sidebar', /^(?:把|将)?左(?:(?:边|侧)的?侧|边|侧)?栏再?(?:拉|调|变)(宽|窄)(?:一点|一些|些)?$/),
  expandSkills: read('展开项目全部技能', 'Expand project skills', /^(?:把|将)(.+?)项目的?技能(?:列表)?展开(?:看全|看看)?$/, /^(?:展开|显示)(.+?)项目的?(?:全部|所有)技能$/),
  hideSkill: review('隐藏项目技能入口', 'Hide a project skill', /^(?:把|将)(.+?)(?:这个|这项)?技能从项目侧(?:边)?栏(?:藏起来|隐藏|移除)$/),
  previousProject: read('返回上一项目', 'Return to previous project', /^(?:退回|回到|切回|返回)(?:刚才看(?:过)?的那个|刚刚的|上一个|上一)项目$/),
  showProjectPage: read('预选在侧栏显示项目页面', 'Show project page in sidebar draft', /^(?:把|将)(.+?)(?:放到|放进|移到)侧(?:边)?栏的?页面区$/),
  disableNewChat: read('关闭新建对话入口草稿', 'Hide new conversation in draft', /^(?:把|将)(.+?)项目的?新建对话入口(?:关掉|关闭|隐藏)$/),
  websiteHome: read('预选网页作为首页', 'Choose website home in draft', /^(?:把|将)(.+?)(?:这个|该)?网页设(?:成|为)(?:当前|这个)?项目首页$/),
  inheritModel: read('预选继承全局模型', 'Inherit model in draft', /^(?:让)?(?:这个|当前|本)?项目(?:以后)?(?:跟着|继承|使用|跟随)全局默认模型走?$/),

  // 已有任务和布局。编辑只改表单，运行和保存仍由用户决定。
  editTask: read('编辑已有任务卡', 'Edit an existing task', /^(?:把|将)(.+?)(?:这张|那张)?任务卡(?:片)?的?(?:配置|设置)(?:调出来?|打开|展开)$/, /^(?:编辑|修改|配置|打开|查看)(.+?)(?:这张|那张)?任务卡片?的?(?:配置|设置|编辑窗口)$/, /^(?:编辑|修改)(.+?)(?:这张)?任务卡片?$/),
  scheduleTask: read('填写任务定时设置', 'Set draft task schedule', /^(?:给|为|把|将)?(.+?)(?:(?:这张任务卡)?设(?:置|个)?定时|(?:这[个张])?定时任务(?:改成|改为|设成|设为))[，, ]*(早上|上午|下午|晚上)?([零〇一二两三四五六七八九十\d]+)(?:点|:|：)([零〇一二两三四五六七八九十\d]+)?分?开始[，, ]*每隔?([一二两三四五六七八九十\d]+)(小时|分钟|天)(?:跑|执行|运行)?一次$/),
  taskRounds: read('填写执行轮数', 'Set draft run count', /^(?:把|将)(.+?)(?:这张任务卡)?(?:改成|改为|设为)每次(?:启动)?(?:连跑|执行|运行)([一二两三四五六七八九十百\d]+)轮$/),
  taskTodo: read('选用项目待办计划', 'Use the project to-do list', /^(?:让|把)(.+?)(?:这张|那张)?任务卡(?:按照?|照着|使用)(?:项目的?)?待办清单(?:做|执行)?$/),
  taskSteps: review('替换草稿中的技能步骤', 'Set skill steps', /^(?:把|将)(.+?)(?:这张任务卡)?(?:改成|改为|设为)([^，,]+?)(?:这|共)([一二两三四五六七八九十\d]+)步$/),
  moveStep: read('调整任务步骤顺序', 'Move a task step', /^(?:把|将)(.+?)里的?(.+?)(?:挪|移|移动|调)到(.+?)(前面|后面|之前|之后)$/),
  removeStep: review('移除草稿中的指定步骤', 'Remove a draft step', /^(?:去掉|删除|移除)(.+?)里的?第([一二两三四五六七八九十\d]+)步(?:重复的|的)?(.+)$/),
  shareTaskThread: read('预选共用任务对话', 'Share a task conversation', /^让(.+?)的(?:几个|所有|全部)?步骤(?:共用|复用|使用)(?:同一|一)(?:个|条)(?:对话|会话)$/),
  todoPreview: read('打开项目待办原文', 'Preview the project to-do file', /^(?:在应用里|在项目里)?(?:预览|打开|查看)(?:待办卡对应的|(?:本|当前|这个)?项目的?)\s*TODO(?:\.md)?\s*(?:文件)?原文$/i),
  orderCard: review('保存首页卡片顺序', 'Save home card order', /^(?:把|将)(.+?)(?:这张|那张)?(?:任务)?卡片?(?:排|挪|移|放)到首页第([一二两三四五六七八九十\d]+)张$/),
  sizeCard: review('保存首页卡片尺寸', 'Save home card size', /^(?:把|将)(?:首页的?)?(.+?)\s*(?:这张|那张)?(?:任务)?卡片?(?:调成|改为|设为|改成)(?:([一二两三123])列的?)?([大中小])卡(?:片)?$/),
  skillModel: review('指定项目技能模型', 'Set the model for a project skill', /^(?:让|给|把|将)?(?:这个|当前|本)?项目(?:里|中)?的?(.+?)技能(?:固定用|指定|使用|改用)\s*(.+)$/),
  recentTasks: read('筛选最近更新的任务', 'Filter recently updated tasks', /^(?:只看|查询|查找|显示)最近?([一二两三四五六七八九十\d]+)天更新过?的(.+?)任务记录$/),

  // 项目页面
  openPage: read('打开侧栏页面', 'Open a sidebar page', /^(?:把|将)左(?:边|侧)(?:栏的?|的)(.+?)(?:页面)?(?:调出来?|打开)$/, /^打开(?:侧栏|左边|左侧栏)的?(.+?)页面$/),
  expandPage: read('展开页面栏目', 'Expand page sections', /^展开(.+?)的(?:栏目|子页面|子栏目)(?:给我看看|列表)?$/),
  pageSection: read('切换页面栏目', 'Switch page section', /^(?:切到|切换到|进入|打开|跳到)(.+?)(?:里面的|里的|下面的|中的)(.+?)(?:这个栏目|栏目)?$/, /^(?:把|将)(.+?)(?:页面)?(?:切换到|切到)(.+?视图)$/),
  renamePage: review('更改本机页面显示名', 'Rename a page on this device', /^(?:把|将)(.+?)(?:那边的|里面的|下的)(.+?)(?:入口|页面)?(?:改叫|改成|重命名为)(.+)$/),
  pageDetails: read('查看页面版本和位置', 'View page details', /^(?:查看|显示|调出|打开)(.+?)的(?:版本号?和文件夹位置|来源与版本|页面信息|页面详情)$/, /^(?:带我|帮我)?(?:找到|找找|定位到|打开)(.+?)(解除绑定|解绑)的(?:地方|入口|位置)$/),
  developPage: review('打开项目开发界面', 'Open project development', /^(?:打开|进入|调出|切到)(?:这个|当前|本)?项目的?开发界面$/),
  retryPage: read('重新加载项目页面', 'Reload the project page', /^(?:重新打开|重试|重新加载)(?:刚才)?(?:没加载出来|没打开|加载失败|打不开)的(.+?)(?:页面|页)?$/, /^(?:重试|重新打开|重新加载)(?:一下)?(?:这个|当前)(?:没打开|没加载出来|加载失败|打不开)的项目首页$/),
  pageJobs: read('打开后台任务列表', 'Show background tasks', /^(?:打开|显示|查看|展开)(?:项目页面的?|页面的?)?后台任务(?:列表|面板)$/),

  // 最近对话、搜索与消息
  recentGroup: read('按日期分组最近对话', 'Group recent conversations by date', /^(?:把|将)?最近的?(?:对话|聊天|记录)按(?:时间|日期)分组(?:[，, ]*我想看(?:今天|昨天|前天)那一栏)?$/),
  recentSort: read('调整最近对话顺序', 'Sort recent conversations', /^最近(?:这个列表|的?对话|记录)(?:给我)?(?:排成|改成|按)(最早|最新)的?在前面$/),
  recentFilter: read('筛选最近对话', 'Filter recent conversations', /^最近(?:这栏|的?对话|记录)只(?:留|看|显示)近([零一二两三四五六七八九十\d]+)天用\s*(.+?)\s*(?:聊过的|的对话|的记录)$/i),
  recentRefresh: read('重新扫描本机对话', 'Refresh local conversations', /^(?:刷新|重新扫描|重新加载)(?:一下)?最近的?本机(?:聊天|对话)记录$/),
  recentOpen: read('查看本机只读对话', 'Read a local conversation', /^(?:打开|查看)(?:(今天|昨天|前天)在)?\s*(.+?)\s*终端里?的?(?:那条|这条)?(.+?)(?:聊天|对话)?记录$/i),
  allProjects: read('在所有项目中搜索', 'Search across projects', /^(?:把|将)(.+?)这次(?:消息|文件|对话)?搜索(?:扩大|扩展)到(?:所有|全部)项目$/, /^(?:把|将)(?:这次|当前)(?:文件|消息|对话)?搜索的?范围(?:扩大|扩展|切换)到(?:全部|所有)项目$/),
  includeArchived: read('在搜索中包括归档对话', 'Include archived results', /^(?:搜|搜索)(.+?)时(?:把|将)归档的对话也(?:算上|列出来|包括在内)$/, /^(?:让)?(?:这次|当前)?搜索(?:结果)?(?:也)?(?:包括|包含)已?归档(?:的)?对话$/, /^(?:把|将)(.+?)已(?:经)?归档的(运行记录|任务记录)也(?:列出来|显示出来|算上)$/),
  searchHit: read('定位搜索结果原文', 'Go to the matched message', /^(?:带我到|跳到|定位到|打开)第([一二两三四五六七八九十\d]+)条搜索结果(?:那句原话的位置|的原文|对应的消息)?$/),
  searchDev: review('在开发窗口打开搜索结果', 'Open a search result in development', /^(?:把|将)搜到的(.+?)那条修改对话在开发窗口打开$/),
  branchReply: review('从回复分出新对话', 'Branch from a reply', /^从(最初|最早|最后|第[一二两三四五六七八九十\d]+)那?条(.*?)回复分(?:个|出|一个|出一个)新对话(?:出来)?$/),
  editMessage: read('编辑历史消息', 'Edit a previous message', /^打开我(?:的)?(最早|最后|第[一二两三四五六七八九十\d]+)条消息的?编辑框$/, /^(?:修改|编辑|改)(?:一下)?我(?:发过?|发送)?的(最早|最后|第[一二两三四五六七八九十\d]+)条消息$/),
  conversationEnd: read('定位最新消息', 'Go to the latest message', /^(?:跳|滚动|回)到(?:这个|当前|本)?(?:对话|聊天)(?:的)?(?:最底下|底部|末尾|最后一条消息)$/),
  showProcess: read('展开本轮执行过程', 'Show execution details', /^(?:把|将)?(?:刚才|当前)?这(?:一)?轮的?(?:执行过程|过程记录)(?:全部|都)?展开$/, /^展开(?:这|本)(?:一)?轮的?全部执行过程$/),
  failedCommand: read('查看失败命令详情', 'View a failed command', /^(?:展开|打开|查看)(?:看看|一下)?(?:刚才|最近)?(?:那条|这条|一条)?失败的命令(?:[，, ]*(?:我想|我要)?看报错原文|的?错误详情|报了什么错)?$/),
  subagentDetail: read('查看当前对话子代理', 'View a subagent in this conversation', /^(?:查看|打开|展开)(.+?)(?:这个|那个)?子代理的?详情$/),
  summary: read('展开上下文压缩摘要', 'Show the context summary', /^(?:展开|打开|查看)(?:上次|最近一次)?(?:压缩上下文|上下文压缩)(?:留下的|的)?摘要$/),
  copyReply: review('复制整条回复到剪贴板', 'Copy the entire reply to the clipboard', /^(?:把|将)?(?:你|助手)?(最后|最初|第[一二两三四五六七八九十\d]+)(?:一|那|这)?条回复(?:整段|全部|完整)?复制(?:下来|到剪贴板)?$/, /^复制(最后|最初|第[一二两三四五六七八九十\d]+)(?:一)?条(?:完整)?回复$/),
  copyCode: review('复制代码块到剪贴板', 'Copy code to the clipboard', /^只?复制(?:刚才|上面)?(?:那段|这段)?\s*([A-Za-z0-9+#._-]+)\s*代码(?:块)?$/i),
  downloadChart: review('导出流程图为 SVG', 'Export a diagram as SVG', /^(?:把|将)?(?:这张|那张|当前)?流程图(?:下载|导出|保存)(?:成|为)\s*SVG$/i),
  resetWidget: review('重置回复中的交互卡片', 'Reset the interactive card', /^(?:把|将)?(?:这张|那张|当前)?(?:测算|计算|交互)卡片?恢复(?:到|成)(?:刚生成时|最初|初始)的?(?:数值|状态|值)$/),

  // 输入框。只在未发送内容上工作。
  listAccounts: read('显示可接入账号', 'Show account options', /^(?:把|将)?(?:这里|输入框里?)能(?:接|接入|用)的账号列出来(?:[，, ]*我选一个)?$/, /^(?:列出|展开|显示)输入框的?(?:可用|可接入)账号$/),
  reloadModels: read('重新加载对话模型', 'Reload the model list', /^(?:重新加载|重试加载|刷新)(?:一下)?(?:输入框|对话框)的?模型列表$/),
  chooseBackend: read('展开指定工具的型号', 'Show models for a chat tool', /^(?:把|将)?(?:这个|当前|本)对话(?:换到|切到|切换到)\s*([^，,]+?)[，, ]*(?:型号|模型)我(?:自己)?(?:挑|选)$/i),
  setEffort: review('更改当前对话思考强度', 'Change reasoning effort', /^(?:把|将)?(?:这个|当前|本)?对话的?思考强度(?:调到|改成|设为|调为)\s*(最低|低|中|高|很高|最高|超高|minimal|low|medium|high|xhigh|max)$/i),
  showPermissions: read('展开高级权限说明', 'Show advanced permissions', /^(?:把|将)?输入框(?:里|中)?的?高级权限展开(?:给我看|看看)?$/, /^展开(?:输入框的?)?高级权限(?:说明|选项)?$/),
  citeFile: read('把项目文件引用到草稿', 'Reference a project file in the draft', /^(?:把|将)(?:当前|这个)?项目(?:里|中)?(?:的|那份|这份)?(.+?)(?:作为附件)?引用到(?:现在|当前的)?(?:这条|当前|这份)?草稿里?$/),
  citeMessage: read('在草稿中引用指定消息', 'Quote a message in the draft', /^(?:把|将)(.+?)里(?:说定|提到|包含|说到)(.+?)的那(?:一)?条(?:消息)?(?:单独)?引用(?:过来|到草稿里?)$/),
  previewAttachment: read('预览草稿附件', 'Preview a draft attachment', /^(?:让我)?(?:预览|打开|查看)(?:一下)?草稿(?:里|上|中)(?:的|那份|这份|那张|这张)?(.+)$/),
  removeAttachment: review('从草稿移除附件', 'Remove an attachment from the draft', /^(?:把|将)?草稿(?:上|里|中)(?:的|那张|这张|那份|这份)?(.+?)(?:拿掉|移除|去掉)(?:就行)?(?:[，, ]*其[他它]的?(?:留着|保留|不变))?$/),
  dismissSuggestions: read('收起输入建议，保留文字', 'Dismiss suggestions without editing', /^(?:收起|关闭)(?:这些|当前的?)?(?:输入|联想|补全)?候选(?:列表)?(?:[，, ]*原样留着\s*(.+))?$/),
  prependSkill: read('把技能命令插入草稿开头', 'Prefix draft with a skill command', /^在(?:这段|这条|当前)?草稿开头(?:加上|插入|加)(.+?)技能的?命令$/),
  replaceDraft: review('替换草稿中的一处文字', 'Replace one occurrence in the draft', /^(?:把|将)(?:草稿|输入框)(?:里|中)?的?[「『“"](.+?)[」』”"](?:改成|替换成|替换为|换成|改为)[「『“"](.+?)[」』”"]$/, /^(?:把|将)?(?:草稿|输入框)(?:里|中)(?:的|那个|这个)?([^「」『』“”"。！？，,]+?)(?:改成|替换成|替换为|换成|改为)([^「」『』“”"。！？，,]+)$/),
  clearText: review('清空草稿文字，保留附件', 'Clear draft text and keep attachments', /^(?:清掉|清空|删掉)(?:输入框|草稿)(?:里|中)?的?(?:字|文字|正文)[，, ]*(?:附件都?(?:留着|保留)|保留(?:所有)?附件)$/, /^(?:把|将)?(?:输入框|草稿)(?:里|中)?的?(?:字|文字|正文)(?:都|全|全部)?(?:清掉|清空|删掉)[，, ]*(?:附件都?(?:留着|保留)|保留(?:所有)?附件)$/),
  retryDraft: read('重试读取本机草稿', 'Retry loading the local draft', /^(?:再试一次[，, ]*加载|重新加载|重试读取)(?:这个|本|当前)?对话的?本机草稿$/),
  clearBadRefs: review('清除未能恢复的草稿引用', 'Clear unavailable draft references', /^(?:把|将)(?:这份|这条|当前)?草稿(?:里|中)(?:恢复不了|未能恢复|恢复失败)的引用(?:清掉|清除|移除)$/),

  // 文件、预览和变更审阅
  fileRoot: read('切换文件树根目录', 'Switch file tree root', /^(?:把|将)?(?:右边|右侧)?的?文件树(?:切换到|切到|换成)(.+)$/),
  expandFolder: read('展开文件树中的文件夹', 'Expand a folder', /^(?:把|将)(?:右边的?)?文件树(?:里|中)的?(.+?)展开$/, /^展开(?:右边的?)?文件树(?:里|中)的?(.+)$/),
  refreshFiles: read('刷新文件列表', 'Refresh file list', /^(?:重新读|刷新|重载)(?:一下)?(?:右边|右侧|(?:这个|当前|本)项目)的?(?:文件列表|文件树)$/),
  openChild: read('打开指定目录中的文件', 'Open a file in a folder', /^(?:把|将)(.+?)(?:下面的|文件夹里?的|目录下的)(.+?)打开(?:给我看|看看)?$/, /^打开(.+?)(?:文件夹里?的|目录下的)(.+)$/),
  copyPath: review('复制当前文件完整路径', 'Copy the full file path', /^复制(?:我正在看的|正在预览的)?(?:这个|当前|本)?文件的?完整路径$/),
  revealFile: read('在文件管理器定位当前文件', 'Reveal the current file', /^(?:在|用)(?:访达|Finder|文件管理器)(?:里|中)?(?:帮我)?(?:定位到?|选中|显示)(?:这张|这个|当前|这份)(.+)$/i),
  pickSearchFile: read('保留关键词并选择搜索文件', 'Choose search file and keep query', /^(?:留着|保留)(.+?)(?:这个词|这个关键词)?[，, ]*让我选(?:一份|个|一个)文件(?:查|搜)正文$/),
  pickDirectory: read('切换文件选择目录', 'Browse a search folder', /^只?在(.+?)(?:这个)?(?:目录|文件夹)里(?:挑|选择?|找)文件$/),
  repeatSearch: read('按相同范围重新搜索', 'Repeat search in current scope', /^按(?:刚才|原来|当前)的?(?:范围|条件)重新(?:搜|查找|搜索)(?:一次|一下)?(.+)$/),
  findInPreview: read('在文件预览中查找', 'Find in file preview', /^在(?:这份|这张|这个|当前的?)(?!项目|对话|聊天|消息|任务|资料库|记忆|文件夹)(.+?)(?:里|中)(?:找|搜索|搜|查找)(?:一下)?(.+)$/),
  nextInPreview: read('定位下一处匹配', 'Find the next occurrence', /^(?:跳到|定位到|找|查找)(?:当前)?预览(?:里|中)的?下一处匹配(?:项)?$/, /^(?:跳到|定位到|找|查找)下一处(.+)$/),
  showChanges: read('展开本轮文件更改', 'Expand changed files', /^展开(?:这|本)轮(?:的)?(?:更改|文件修改|变更)(?:[，, ]*我要看动过哪些文件)?$/),
  showDiff: read('查看指定文件的差异', 'Show a file diff', /^(?:看一下|看看|查看)(.+?)(?:这份稿子|这个文件)?(?:具体改了哪几行|的变更明细|的差异|的改动)$/),
  markReviewed: review('将本批文件标成已审核', 'Mark changes as reviewed', /^(?:这|本)(?:一)?批文件(?:我看完了)?[，, ]*(?:标成|标为|标记为)已审核$/),

  // 右侧工作区与项目预览
  newBrowser: read('添加空白浏览器标签', 'Add an empty browser tab', /^(?:在)?(?:右边|右侧)再?(?:开|新建|打开)(?:一?个)?空白浏览器标签(?:页)?$/),
  browseSide: review('在右侧浏览器打开网址', 'Navigate in the side browser', /^(?:在|用)(?:右边|右侧)(?:的|这个)?浏览器(?:里)?(?:打开|访问)\s*(\S+)$/),
  browserBack: read('右侧浏览器后退', 'Go back in side browser', /^(?:右边|右侧)(?:的|这个)?(?:网页|浏览器)(?:退回|回到|返回)上一页$/),
  browserReload: read('刷新右侧网页', 'Reload the side browser', /^(?:刷新|重载|重新加载)(?:一下)?(?:右边|右侧)(?:的|这个)?(?:测试)?(?:网页|浏览器)$/),
  newTerminal: review('添加项目终端', 'Add a project terminal', /^(?:在)?(?:(?:这个|当前|本)?项目)?(?:右边|右侧)再?(?:新开|打开|新建|开)(?:一?个)?终端$/),
  terminalRoot: review('选择终端启动目录', 'Set the terminal working folder', /^(?:把|将)(?:这个|当前|右边的)?终端的?启动目录(?:选成|改成|设为|换成)(.+)$/),
  restartTerminal: review('重启已退出的终端', 'Restart an exited terminal', /^(?:把|将)?(?:刚|已经|已)?退出的?(?:这个|当前)?终端(?:重新启动|重启)$/, /^(?:重新启动|重启)(?:刚|已经|已)?退出的?(?:这个|当前)?终端$/),
  selectTerminal: read('切换右侧终端', 'Switch terminals', /^(?:切回|切到|切换到)(?:右边|右侧)的?终端\s*([一二两三四五六七八九十\d]+)$/),
  closeSideTab: review('关闭指定的右侧标签', 'Close a side tab', /^(?:把|将)(?:右边|右侧)(?:那个|的|这个)?(.+?)标签(?:页)?(?:关掉|关闭)$/, /^关闭(?:右边|右侧)(?:那个|的|这个)?(.+?)标签(?:页)?$/),
  resizeSide: read('调整右侧工作区宽度', 'Resize the side workspace', /^(?:把|将)?(?:右边|右侧)的?(?:工作区|面板)再?(?:拉|调|变)(宽|窄)(?:一点|一些|些)?$/),
  previewArtifact: read('在右侧预览消息中的文件', 'Preview a message file in the side pane', /^(?:把|将)(?:上|上一|最后一)条消息里的?(.+?)(?:放到|放在|拿到)(?:右侧|右边)预览$/),
  playMedia: read('继续播放右侧媒体', 'Resume playback in side pane', /^(?:接着播放?|继续播放|恢复播放|播放)(?:右边|右侧)(?:预览里的?|这段|这个|的)?(?:访谈|会议)?(录音|视频|音频)$/),
  retryMedia: read('重试右侧媒体预览', 'Retry media preview', /^(?:再试一次|重试|重新加载)(?:右边|右侧)(?:这段|这个|的)?(视频|音频|录音)预览$/),
  copyMediaUrl: review('复制媒体原网址', 'Copy the original media URL', /^(?:把|将)(?:右边|右侧)(?:这段|这个|的)?(视频|音频|录音)的?原(?:网址|链接)复制(?:一下|下来)?$/),
  projectInterface: read('查看已有项目界面', 'Open the existing project interface', /^(?:切到|打开|查看|切换到)(?:这个|当前|本)?项目(?:已经做好|已做完|已有|现有)的?界面$/),
  runtimeLog: read('展开项目运行日志', 'Expand project runtime logs', /^(?:展开|打开|查看)(?:这个|当前|本)?项目界面(?:刚才)?的?运行日志$/),
  previewWidth: read('设置项目预览宽度', 'Set the preview width', /^(?:把|将)?项目界面的?预览框(?:调到|改成|设为)\s*([零〇一二两三四五六七八九十百千\d]+)\s*(?:像素|px)宽?$/i),
  openSite: read('打开项目关联网页', 'Open a linked website', /^(?:打开|查看|切到)(?:这个|当前|本)?项目(?:挂着|关联|绑定)的(.+?)网页$/),
  siteDetails: read('查看关联网页技术详情', 'View site technical details', /^(?:调出|打开|查看|显示)(.+?)的技术详情$/),
  retrySite: read('重试当前网页预览', 'Retry site preview', /^(?:单独)?(?:重试加载|重试|重新加载)(?:这个|当前)网页的?预览$/),

  // 团队与协作。表单只预填，不发起邀请、协作或转发。
  duplicateBot: read('预填角色副本草稿', 'Draft a copy of a bot', /^(?:拿|用)(.+?)(?:做|建)(?:一?个)?副本[，, ]*(?:先)?(?:给我看|让我看)草稿$/),
  botThreads: read('查看角色的项目对话', 'Show project chats for a bot', /^(?:列出|打开|查看|看看|显示)(.+?)参与过?(?:的|哪些)项目对话$/),
  resumeGroup: read('继续暂存的群聊草稿', 'Continue the saved group draft', /^(?:接着填|打开|继续填写|恢复)(?:刚才)?暂存的群聊草稿$/, /^(?:把|将)我?(?:上次|刚才)?暂存的群聊草稿(?:打开|调出来?|恢复)$/),
  tokenLimit: read('预选群聊 Token 停止线', 'Set the draft group token limit', /^(?:把|将)?(?:这轮|当前|本轮)?群聊的?\s*(?:Token|令牌)\s*(?:停止线|上限)(?:先)?(?:选|改成|设为)\s*([零〇一二两三四五六七八九十百千万\d]+)$/i),
  memberSpeech: read('展开成员最近一次发言', 'Expand the latest member message', /^(?:展开|打开|查看)(.+?)(?:最后|最新|最近)(?:那|一)条发言的?详情$/),
  childDraft: read('打开转为子对话的标题草稿', 'Draft a sub-conversation title', /^(?:把|将)(?:这位|当前|选中的)模型成员(?:转成|转为)子对话[，, ]*(?:先)?让我填标题$/),
  reinviteList: read('查看原成员邀请名单', 'View re-invitation candidates', /^(?:调出|打开|展开|查看|看看)重新邀请(?:原成员|原来那群人|原来的成员)时?的?(?:成员)?名单$/),
  selectionGoal: read('用选区预填协作目标', 'Use selection as the collaboration goal', /^(?:把|将)我?选中(?:的)?这段(?:话|文字)?(?:当成|作为|设为|填到|放进)自主协作的?目标里?$/),
  parentDraft: read('打开给父对话的传信草稿', 'Draft a message to the parent chat', /^(?:给|为)父对话(?:开|打开|新建)(?:一?个)?传信草稿$/),
  appendConclusion: read('追加协作结论到主对话草稿', 'Append the conclusion to the main draft', /^(?:把|将)(?:这次|本次|这轮)协作的?结论(?:接到|加到|追加到)主对话草稿(?:后面|末尾)$/),
  resumeDiscussion: read('沿用成员和问题补充条件', 'Add conditions to the previous collaboration', /^(?:沿用|保留)上次协作的成员和问题[，, ]*打开补充条件的地方$/),
  restoreAside: read('恢复失败旁聊和引文', 'Restore a failed side chat with its quote', /^(?:把|将)(?:刚才)?(?:没问成|失败)的旁聊(?:连着|带上|和)引文(?:调回|恢复到|放回)输入框$/),

  // 设置。沿用原表单的保存、权限与重启边界。
  language: review('更改界面语言', 'Change display language', /^(?:把|将)\s*AgentOS\s*的?(?:界面|语言)(?:改成|换成|切到|设为)(英文|英语|中文|简体中文)(?:[，, ]*先别退出)?$/i),
  keepTray: review('关闭窗口后保留托盘', 'Keep running in tray when the window closes', /^(?:我)?关(?:闭)?窗口(?:以)?后[，, ]*让\s*AgentOS\s*(?:留在|保留在|驻留)托盘里?$/i, /^(?:把|将)\s*AgentOS\s*(?:设成|设为|设置成|改为)关(?:掉|闭)?窗口(?:以)?后(?:留在|保留在|驻留)托盘里?$/i),
  sidebarSkills: review('在侧栏显示项目技能', 'Show project skills in sidebar', /^(?:把|将)项目技能(?:放回|显示在|放到)(?:左边栏|左侧栏|侧边栏|侧栏)$/),
  checkUpdates: read('重新检查聊天工具更新', 'Check chat tools for updates again', /^(?:再查一遍|重新检查|再检查一下|刷新)聊天工具的?更新(?:[，, ]*别用刚才的结果)?$/),
  newProvider: read('打开自定义服务商表单', 'Open custom model provider form', /^(?:打开|调出|展开)(?:新增|添加)?自定义模型服务商的?(?:添加|新建)?表单$/),
  usagePeriod: read('切换模型用量统计周期', 'Set model usage period', /^(?:把|将)?模型用量(?:改成看|切换到|改为|只看)(?:最近|近)([一二两三四五六七八九十百\d]+)天$/, /^(?:看|查看|显示)(?:一下)?(?:最近|近)([一二两三四五六七八九十百\d]+)天(?:各个|各|每个)?模型的?用量$/),
  usageModels: read('展开模型用量明细', 'Expand usage by model', /^(?:展开|打开|查看)(?:模型)?用量明细(?:[，, ]*我想看哪个模型用得最多)?$/),
  searchService: review('更改联网搜索服务', 'Change the web search service', /^(?:把|将)?联网搜索服务(?:换成|改成|设为|切换到)\s*([A-Za-z0-9 ._-]+)$/i),
  mcpDetails: read('展开已有 MCP 测试详情', 'Expand stored MCP test details', /^(?:展开|查看|显示|调出)\s*(.+?)\s*(?:这个)?\s*MCP\s*(?:上次检测到的|上次测出来的|已测试的|的)(?:工具和权限|测试详情)$/i),
  projectSection: read('切换项目首页栏目', 'Switch project home section', /^(?:切到|切换到|进入|打开|跳到)(.+?)项目(?:里面的|下面的|里的|中的)(.+?)(?:这个栏目|栏目)?$/),
  latestDiff: read('定位最近一次文件更改', 'Go to the last set of file changes', /^(?:带我)?(?:跳到|定位到|找到)(?:这段|这条|这个|当前)对话(?:里)?(?:最近|最后)一次(?:改文件|修改文件|更改文件)的(?:地方|位置)$/),
  copyBrowserUrl: review('复制右侧网页的网址', 'Copy the side browser URL', /^复制(?:一下)?(?:右侧|右边)的?浏览器(?:现在|当前)?(?:这个|的)?(?:网址|链接|地址)$/),
}

export type WorkspaceOp = keyof typeof workspaceCommands
export type WorkspaceRequest = { op: WorkspaceOp; args: string[] }
export const workspaceOps = Object.keys(workspaceCommands) as WorkspaceOp[]

// Generic page sections have two free-text slots. More specific commands
// such as “打开终端里的…记录” and “跳到预览里的下一处匹配” take precedence.
const parseOrder: WorkspaceOp[] = [...workspaceOps.filter(op => op !== 'pageSection'), 'pageSection']
const wrappers: Record<string, string> = { '「': '」', '『': '』', '“': '”', '"': '"' }
export function parseWorkspaceCommand(input: string): WorkspaceRequest | undefined {
  const text = input.trim().replace(/[。！!]+$/u, '').trim()
    .replace(/^(?:(?:请你?|帮我|麻烦你?|给我|替我|我想要?|我要|让我)[，,\s]*)+/u, '')
  if (!text || text.length > 512 || /[\n\r；;？?]|(?:然后|顺便|并且)(?:帮我)?(?:打开|关闭|发送|运行|删除|设置|把|将)/u.test(text)) return
  for (const op of parseOrder) {
    for (const pattern of workspaceCommands[op].patterns) {
      const match = pattern.exec(text)
      if (!match) continue
      const args = match.slice(1).map((arg) => {
        const value = (arg ?? '').trim()
        return wrappers[value[0]] === value.at(-1) ? value.slice(1, -1).trim() : value
      })
      if (args.some((arg, index) => (match[index + 1] && !arg) || /[「」『』“”"]/u.test(arg))) continue
      return { op, args }
    }
  }
}
