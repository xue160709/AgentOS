/**
 * 在新目录准备可单独导入的项目，默认三套。加 --all 包含 Neon 创建的三套空白应用。
 * 需要 Node.js 22.18+。示例用法：node examples/project-apps/prepare.mjs /private/tmp/my-agentos-pages
 * 只写新建目录，不读取 IntelligentOS 的用户资料或运行记录。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { seedReader } from './reference-fixtures/index.mjs'
import { builderGuide, projectAppTypes } from '../../src/project-app/catalog.ts'

const includeNeon = process.argv[3] === '--all'
const minimal = process.argv[3] === '--basic'
if (process.argv.length !== (includeNeon || minimal ? 4 : 3) || !process.argv[2].trim() || process.argv[2].startsWith('--')) {
  throw new Error('请传入一个尚不存在的目标目录，其父目录应已存在。')
}
const root = resolve(process.argv[2])
try {
  mkdirSync(root, { mode: 0o700 })
} catch (error) {
  if (error.code === 'EEXIST') throw new Error('目标已存在，未覆盖任何文件。请换一个新目录。')
  throw error
}

function write(relative, content) {
  writeFileSync(join(root, relative), content, { flag: 'wx', mode: 0o600 })
}

const projects = ['calendar', 'reports', 'writing']
if (includeNeon) projects.push('watering', 'pantry', 'quotes')
for (const id of projects) {
  const home = join(id, '.agentos')
  const skill = join(home, '.agents', 'skills', 'agentos-app-builder')
  mkdirSync(join(root, home, 'client'), { recursive: true })
  mkdirSync(join(root, skill), { recursive: true })
  for (const file of ['agentos.json', 'client/App.tsx']) {
    write(join(home, file), readFileSync(new URL((minimal ? './basic/' : './') + id + '/' + file, import.meta.url)))
  }
  write(join(home, 'agentos.d.ts'), projectAppTypes + '\n')
  write(join(skill, 'SKILL.md'), builderGuide + '\n')
}

if (!minimal) {
  for (const name of ['calendar','reports','writing']) seedReader(join(root, name))
} else {
  // 沿用实际 daily 表的日期、更新时间及 JSON 统计结构。固定两个月边界，便于重复核对。
  const directory = join(root, 'calendar', 'runs', 'schedule')
  mkdirSync(directory, { recursive: true })
  const db = new DatabaseSync(join(directory, 'run-stats.sqlite'))
  try {
    db.exec('CREATE TABLE daily(day TEXT PRIMARY KEY, updated TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)))')
    const insert = db.prepare('INSERT INTO daily(day, updated, data) VALUES (?, ?, ?)')
    for (let day = 0; day < 30; day++) {
      const date = new Date(Date.UTC(2026, 10, 25 + day)).toISOString().slice(0, 10)
      const missing = ['2026-11-27', '2026-12-05', '2026-12-13', '2026-12-21'].includes(date)
      const reports = Object.fromEntries(['情报日报', '需求痛点日报', '技术日报', '产品日报'].map((title, i) => {
        const ok = !(missing && i === 2)
        const minute = String((day * 5 + 3 * i) % 30).padStart(2, '0')
        return [title, { ok, at: ok ? '0' + (6 + i) + ':' + minute : null }]
      }))
      const calls = 28 + (day * 13) % 46
      const record = {
        reports,
        materials: 120 + (day * 37) % 210,
        calls,
        tokens: calls * 1420 + day * 134,
        failures: missing ? 7 : day % 4,
      }
      insert.run(date, date + 'T09:45:00+08:00', JSON.stringify(record))
    }
  } finally { db.close() }

  const reports = {
    今日主线: {
      '2026-12-24 上次读到哪里了': `# 上次读到哪里了

周四早上，编辑把第三份日报读到一半，临时切去核对一条数据。回来时，页面又回到了第一篇。

这次走查把“回来”拆成了两个动作。先回到选中的那一期，再找到刚才读的段落。只记住栏目名称还不够。

## 今天要试的改动

- 在列表里标出当前期次，保留筛选条件。
- 切换栏目后，回到刚才那份原稿。
- 如果文件已经移走，保留原来的文件名，并提供重新选择的入口。

> 阅读进度是否可靠，可以从一次真实的中断开始检查。

## 明天怎么验证

用两篇同名、不同日期的原稿重复一次切换，记录回到正确段落需要几步。
`,
      '2026-12-23 一张日历就够了': `# 一张日历就够了

一位编辑想知道周一的技术日报为什么没有交付。她先翻到周一，再对照当天的采集量和失败记录。

## 从日期进入

把日期作为唯一选择。切换指标时，选中日和右侧明细都留在原处。

| 检查项 | 需要回答的问题 |
| --- | --- |
| 交付 | 哪一栏还没出稿？ |
| 采集 | 当天有哪些材料可用？ |
| 异常 | 哪一步需要重新处理？ |

无记录和零次失败要分别显示，空白不能代替一个明确的零。
`,
      '2026-12-22 把原文留在手边': `# 把原文留在手边

编辑在改写一句判断前，会先确认它来自原始采访还是后续转述。

## 一次小实验

在稿件旁显示资料标题、日期和来源。请另一位编辑核对一段引语，观察他是否能独立找到原文。

## 留给下一轮的问题

同一段话有多个版本时，手头有哪些证据能支持当前措辞？
`,
      '2026-12-21 两份同名文件': `# 两份同名文件

两个项目都包含一份“本周选题”。搜索只展示文件名时，团队需要先打开再确认来源。

## 本周检查

让结果同时显示项目文件夹和相对路径。切换主目录后再查一次，检查同名文件的来源是否仍然清楚。
`,
    },
    技术日报: {
      '2026-12-24 存盘前的最后一次比对': `# 存盘前的最后一次比对

写作窗口和外部编辑器可能同时打开同一份文稿。读取时保留原文，保存前把它与磁盘内容比对。

## 检查步骤

1. 打开一篇文稿，修改标题。
2. 在另一个编辑器给原文件添一行。
3. 回到写作窗口保存。

预期是保留两边的修改，让用户决定另存还是重读。`,
      '2026-12-23 只读查询的边界': `# 只读查询的边界

运行日历只用读取最近几周的统计。数据库文件与应用源码分开保存，查询不需要启动额外的服务。

## 复核

将数据库暂时移走，检查页面是否提示文件不可用。放回原处后点刷新，日期应重新出现。`,
    },
    产品日报: {
      '2026-12-24 异常也要能被找到': `# 异常也要能被找到

编辑关心的是哪一天还需要处理。在月历下方列出当月缺报的日期，点击后直达当天详情。

## 复查条件

如果该月全部交齐，待核对列表应收起。选择没有记录的日期时，也不应显示成“已交齐”。`,
      '2026-12-23 一次搜索能做完的事': `# 一次搜索能做完的事

今天改了资料目录的筛选规则。输入日期可以缩小范围，输入标题片段也应找到同一篇原稿。

## 下一步

把筛选词清空，观察刚才选中的文件是否仍能找到。`,
    },
  }

  for (const [group, issues] of Object.entries(reports)) {
    const path = join('reports', 'daily-reports', group)
    mkdirSync(join(root, path), { recursive: true })
    for (const [name, content] of Object.entries(issues)) write(join(path, name + '.md'), content.trimEnd() + '\n')
  }
}

const drafts = {
  '01 回到那一页': `# 回到那一页

上午九点，编辑把鼠标停在一句值得引用的话上。电话响了。十分钟后，她回来，屏幕上只剩下资料库的第一页。

她记得那句话，却想不起它在哪一期日报里。

## 暂停的地方

我们在走查中记录了三件事。读到了哪一篇，刚才筛选了什么，以及那句话在第几段。

> 读者重新打开一份材料，往往是为了接着做上一次没做完的事。

## 下一次打开

先保留当前文稿和筛选条件，再考虑段落位置。原文件被移动时，给读者一个清楚的提示，留下可以继续找的线索。
`,
  '02 核对一条引语': `# 核对一条引语

编辑记录了一句很有意思的话，但笔记里只剩下转述。

## 先找出处

- 找到原始采访，标出时间点。
- 把前后各两句一起读完。
- 如果无法确认原文，保留概述并删除引号。

## 下一步

把核对结果交给另一位编辑，请他从这份记录独立定位同一段内容。
`,
  '03 每周选题会': `# 每周选题会

## 讨论顺序

先说观察到的行为，再说我们如何解释它。最后列出哪条新证据可能改变判断。

| 选题 | 缺少的证据 |
| --- | --- |
| 被打断的阅读 | 回到原文的实际步骤 |
| 跨目录选稿 | 同名文件的选择记录 |
| 保存冲突 | 外部改稿后的恢复结果 |
`,
}

mkdirSync(join(root, 'writing', 'drafts'))
for (const [name, text] of Object.entries(drafts)) write(join('writing', 'drafts', name + '.md'), text)
if (includeNeon) write('使用说明.md', readFileSync(new URL('./使用说明.md', import.meta.url)))
console.log(JSON.stringify({ root, projects: projects.map(name => join(root, name)) }))
