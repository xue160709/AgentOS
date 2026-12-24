/**
 * 可离线复现的合成阅读库。仅使用 Node 内置模块，不读取用户资料、运行日志或外部数据库。
 * 字段对应 IntelligentOS 的 data/runs/data.js、data/research/records.js 与阅读站索引。
 */
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const last = '2026-12-24'
const groups = { brief: '情报日报', tech: '技术日报', needs: '需求痛点日报', product: '产品日报', threads: '今日主线' }
const stages = ['ontology', 'maintenance', 'views', 'signal', 'judgment', 'daily', 'wiki']
const digest = data => createHash('sha256').update(data).digest('hex')
const iso = (date, time) => date + 'T' + time + ':00+08:00'
const clock = minutes => [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':')
const dateOf = i => new Date(Date.UTC(2026, 10, 25 + i)).toISOString().slice(0, 10)
const topics = [
  '把线索交给下一位编辑', '谁在看这份周报', '给拒绝预留一个选项', '两次打开之间', '能不能找到原件', '月末的最后一份稿',
  '恢复上次选中的文件夹', '把筛选词留在原处', '首次阅读该看到什么', '一条引语的上下文', '为什么这份稿晚到了',
  '重新载入之前', '让错误提示说明下一步', '把来源放在判断旁边', '分开记录采集和阅读', '从一条失败记录开始',
  '保留未完成的草稿', '安排一次跨日回看', '补交后的状态怎么记', '主目录改变以后', '两个窗口里的同一份稿',
  '从交付时间回到正文', '把本周选题交给同伴', '让新同事读懂文件名', '保留一份可核对的副本', '一次换页需要几步',
  '缺了一份技术日报', '把原文留在手边', '一张日历就够了', '上次读到哪里了',
]

// 用同一套统计生成日历、晨检、流程和交付记录，避免接口切换后出现矛盾。
function run(day, i) {
  const missing = day === '2026-12-21'
  const late = day === '2026-12-13'
  const checked = day !== '2026-12-05'
  const calls = 28 + i * 13 % 46
  const materials = 120 + i * 37 % 210
  const failures = missing ? 7 : i % 4
  const deferred = (i * 5) % 9
  const tokens = calls * 1420 + i * 134
  const output = calls * 262
  const start = 6 * 60 + i % 13
  const minutes = missing ? 174 : late ? 191 : 128 + i % 22
  const end = start + minutes
  const absent = missing ? ['技术日报'] : []
  const atDeadline = late ? ['产品日报'] : absent
  const existing = Object.values(groups).slice(0, 4).filter(name => !absent.includes(name))
  const reports = {}
  const stamps = {}
  for (const [index, [key, name]] of Object.entries(groups).entries()) {
    const success = !atDeadline.includes(name)
    const time = clock(Math.min(checked && success && key !== 'threads' ? 537 : 1440, end - [8, 18, 16, 10, 4][index]))
    stamps[key] = time
    if (checked && key !== 'threads') reports[name] = { ok: success, at: success ? time : null }
  }
  const stagePairs = stages.map(k => [k, missing && k === 'views' ? 'failed' : 'complete'])
  const stageTimes = [26, 38, minutes - 9, minutes - 8, minutes - 6, minutes - 3, minutes]
  const flow = Object.fromEntries(stagePairs.map(([key, status], j) =>
    [key, { status, at: iso(day, clock(start + stageTimes[j])) }]))
  const checkedAt = checked ? iso(day, '09:01') : null
  const stuck = atDeadline.length ? 'views' : ''
  const updated = iso(day, '09:45')
  const first = Math.floor(materials * 0.65)
  const second = Math.floor(materials * 0.22)
  const third = materials - first - second
  const jobs = { rss: first, arxiv: second, github_trending: third }
  const ok = first - failures - deferred
  const data = {
    seen: true, existing, reports, checked_at: checkedAt, stuck, start: clock(start), end: clock(end),
    run: missing ? 'partial' : 'complete', materials, calls, failures, deferred, minutes, tokens,
    cost: Number((tokens / 220000).toFixed(2)), attempts: materials - deferred + i % 3, input: tokens - output, output,
    hits: i * 800 + 3200, agents: 8, count: 8, priced: 8, review: [],
    front: [['collect', 'complete'], ['jev', 'complete'], ['bodies', failures ? 'partial' : 'complete']],
    stages: stagePairs, jevCounts: { calls, sent: materials - 12, cached: 12 },
    sources: { rss: { ok: 8 }, arxiv: { ok: 3 }, github_trending: { ok: 2 } },
    sourceReasons: {}, blocked_sites: [], paused_sites: [],
    bodyGroups: {
      article_body: { counts: { ready: ok, failed: failures, pending_budget: deferred }, reasons: failures ? { body_empty: failures } : {} },
      paper_full_text: { counts: { ready: second } },
      repo_readme: { counts: { ready: third } },
    },
    modules: Object.fromEntries(Object.entries(jobs).map(([key, n]) => [key, { status: 'complete', fetched: n + 6, new_items: n }])),
    lanes: { 'body.http': { ok: ok + third, failed: failures }, 'body.pdf': { ok: second } },
  }
  return { data, stamps, updated, flow, atDeadline, absent, checkedAt, stuck }
}

function article(key, day, topic, record) {
  const { materials, failures, deferred, calls } = record.data
  const gap = record.absent.length
  const title = {
    brief: '从一份原稿开始核对', tech: '存盘前的最后一次比对', needs: '找回刚才阅读的段落',
    product: '把恢复入口放在手边', threads: topic,
  }[key]
  const heading = day === last || key === 'threads' ? title : title + ' · ' + day.slice(5)
  const lead = {
    brief: `今天收到了 ${materials} 份材料，正文读取失败 ${failures} 份，暂缓 ${deferred} 份。`,
    tech: '用同一份 Markdown 文稿测试并发编辑，检查能否保留两边的修改。',
    needs: '同伴能记住原文中的一句话，却想不起当时打开的是哪一期日报。',
    product: '重新打开资料库时，读者最先寻找上一次选中的文件和段落。',
    threads: day === last ? '一通电话打断了阅读，编辑回来时，屏幕又停在资料库的第一页。' :
      gap ? '晨检发现技术日报尚未交付，值班编辑从日历进入当天的流程记录。' :
      `今天的选题是“${topic}”。编辑从不同栏目各取一条线索，重新核对交接过程。`,
  }[key]
  const detail = {
    brief: `这次观察从“${topic}”开始。记录里有 ${calls} 次初筛调用。先看原稿的日期和来源，再判断是否值得收录。`,
    tech: '在一个窗口改标题，再从另一个窗口增补一句话。保存前比较打开文件时的原文与当前磁盘内容。两者不同时保留草稿，允许另存副本。',
    needs: '编辑先按日期筛选，再逐篇寻找那段文字。换到另一份文稿后，她希望回来时仍能看到刚才选中的期次。',
    product: '列表上保留选中标记，标题下显示所属栏目。原文件移走时，说明缺少哪一份文稿，并留下重新选择的入口。',
    threads: gap ? '从晨检时间回看流程，专题日报步骤没有完成。其他三栏已有原稿，今天的主线只引用能打开的材料。' :
      '我们把“回来”拆成两个动作。先回到选中的那一期，再定位刚才读过的段落。只记住栏目名称还不够。',
  }[key]
  const links = key === 'threads' ? Object.values(groups).slice(0, 4)
    .filter(group => !record.absent.includes(group)).map(group => `[${group}](../${group}/${day}.md)`).join(' · ') : ''
  const entry = `B-${day}-1`
  const body = [
    '## 现场记录',
    key === 'brief' ? `### ${topic}〔${entry}〕` : '',
    detail,
    '## 交接时再看一眼',
    gap ? '后续补交时，保留早间检查的缺口，并在下一次核对中记录补交版本。' :
      '请另一位编辑从相同入口重新打开这一期，核对日期、标题和正文能否对应。',
    links,
  ].filter(Boolean).join('\n\n')
  const md = `# ${heading}\n\n<!-- lead:start -->\n${lead}\n<!-- lead:end -->\n\n<!-- body:start -->\n${body}\n<!-- body:end -->\n\n> ${day} · 隔离演示用合成资料\n`
  return { title: heading, lead, detail, entry, md, excerpt: [lead, body].join('\n\n') }
}

// 原稿只固定当时能看到的版本。后续进度来自独立的判断索引和问题记录。
function seedTracking(json) {
  const id = 'reading-resume'
  const questionId = 'q-20261224-1'
  const pinned = { id, version: 1 }
  const first = {
    headline: '重新打开时回到上次的文稿',
    statement: '短暂离开后，编辑只要能回到离开前选中的那份稿件，就可以继续阅读。',
    lifecycle: 'proposed',
    revision: { outcome: 'registered', reason: '起初观察的是从列表里重新找到文件要花多长时间。' },
  }
  const current = {
    headline: '恢复阅读还要定位到原段落',
    statement: '长稿里只恢复文件名仍需重新寻找段落。正文没有变化时，应同时恢复编辑离开时的阅读位置。',
    lifecycle: 'published',
    revision: {
      outcome: 'narrowed',
      reason: '复盘发现，选中原稿和找到中断的句子是两个动作。',
      after: '把结论限定在正文未变化的长稿，原文改版后的定位方式仍待验证。',
    },
  }
  const base = 'cortexOS/judgments/' + id + '/versions/'
  json(base + '00000001.json', { ...pinned, base_version: 0, saved_at: iso(last, '07:20'), record: first })
  json(base + '00000002.json', { id, version: 2, base_version: 1, saved_at: iso(last, '15:40'), record: current })
  const { headline, statement, lifecycle } = current
  json('cortexOS/index.json', { judgments: [{ id, version: 2, headline, statement, lifecycle }] })
  const remaining = '还需核对原段落被移走、改写或删除时，编辑能否确认所处的位置。'
  json('cortexOS/pending/' + questionId + '.json', {
    id: questionId, question: '原文改版后，怎么找回上次读到的那一段？',
    since: last, created_at: iso(last, '08:05'), status: 'partial', remaining,
    origin: { path: 'daily-reports/情报日报/' + last + '.md', entry: 'B-' + last + '-1' },
    judgment: pinned,
    condition: {
      subject: '阅读中断后重新打开长稿的编辑',
      source_requirement: '保留修改前后的两份文稿，并记录读者重新定位的过程。',
    },
    events: [
      { at: iso(last, '08:05'), kind: 'open', status: 'open', note: '先记录中断前正在读的句子。', remaining: '比较原稿未改与改版后的两种情形。' },
      { at: iso(last, '16:10'), kind: 'progress', status: 'partial', note: '已核对正文未变化时的段落定位。', remaining },
    ],
  })
  return { judgments: [pinned], pending: [questionId] }
}

function createReaderDb(db) {
  db.exec(`
    CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE item(id TEXT PRIMARY KEY, kind TEXT, grp TEXT, title TEXT, lead TEXT, day TEXT,
                      ord INTEGER, search TEXT, payload TEXT);
    CREATE TABLE edge(a TEXT, b TEXT, reason TEXT, weight INTEGER);
    CREATE TABLE source(id TEXT, path TEXT);
    CREATE TABLE source_file(path TEXT PRIMARY KEY, sha256 TEXT, proof TEXT);
    CREATE TABLE report_card(issue TEXT, card TEXT, token TEXT, role TEXT, pos INTEGER);
    CREATE INDEX items_by_kind_day ON item(kind, day, ord);
  `)
  return {
    item: db.prepare('INSERT INTO item VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    edge: db.prepare('INSERT INTO edge VALUES (?, ?, ?, ?)'),
  }
}

function fill(root, reader, runs, write) {
  const { item, edge } = createReaderDb(reader)
  runs.exec('CREATE TABLE daily(day TEXT PRIMARY KEY, updated TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)))')
  const daily = runs.prepare('INSERT INTO daily(day, updated, data) VALUES (?, ?, ?)')
  const json = (path, data) => write(path, JSON.stringify(data) + '\n')
  const tracking = seedTracking(json)
  const ids = {}
  let links = 0
  let reports = 0
  for (const [i, topic] of topics.entries()) {
    const day = dateOf(i)
    const record = run(day, i)
    const { data, stamps, updated, flow, atDeadline, absent, checkedAt, stuck } = record
    const prefix = 'runs/delivery/' + day
    daily.run(day, updated, JSON.stringify(data))
    json('runs/pipeline/' + day + '/status.json', { collection_date: day, started_at: iso(day, data.start) })
    json('runs/pipeline/' + day + '/analysis.json', { date: day, stages: flow })
    if (checkedAt) json('runs/schedule/deadline-' + day + '.json', {
      date: day, checked_at: checkedAt, missing: atDeadline, stuck: stuck ? { stage: stuck } : null,
    })

    // 依赖回执先于主线生成。主线引用当天实际存在的版本，缺报日不添加虚构的引用。
    const sources = {}
    const dependencies = {}
    const threadInputs = {}
    const parts = []
    const dateIds = ids[day] = {}
    const order = (topics.length - i) * 10
    for (const [key, group] of Object.entries(groups)) {
      if (absent.includes(group)) continue
      const filename = group + '/' + day + '.md'
      const { title, lead, detail, entry, md, excerpt } = article(key, day, topic, record)
      const id = 'report-' + digest(filename).slice(0, 20)
      const sha = digest(md)
      const state = 'has_results'
      const inputs = { date: day, source: key, report_md_sha: sha }
      write('daily-reports/' + filename, md)
      if (key === 'brief') {
        inputs.projection_sha = json('daily-reports/' + group + '/' + day + '.json', {
          schema_version: 1, date: day, md_sha256: sha, report: 'daily-reports/' + filename,
          items: [{ id: entry, title: topic, section: '现场记录', links: day === last ? tracking : { judgments: [], pending: [] } }],
        })
      } else if (key === 'threads') {
        inputs.dep_reports = dependencies
        inputs.daily_json_sha = json('daily-reports/' + group + '/' + day + '.json', {
          schema_version: 1, date: day, inputs: threadInputs,
        })
      }
      const version = digest(JSON.stringify(inputs)).slice(0, 16)
      const content_version = digest(excerpt).slice(0, 12)
      const verified_at = iso(day, stamps[key])
      const published = {
        date: day, source: key, state, version, content_version, verified_at, checked: true, inputs,
        items: [{ title, summary: lead }], limitations: ['本地合成样本'],
      }
      sources[key] = {
        key, date: day, checked: true, state, version: version.slice(0, 12), content_version, summary: lead,
      }
      json(prefix + '/sources/' + key + '.json', {
        schema_version: 2, date: day, source: key, current_state: state, published,
      })
      if (key !== 'threads') {
        const md_sha = digest(excerpt)
        dependencies[key] = { verified: true, nonempty: true, version, content_version, state, md_sha }
        threadInputs[group] = md_sha
        parts.push({ title: group, body: detail })
      }
      dateIds[key] = id
      item.run(id, 'report', group, title, lead, day, order + Object.keys(sources).length, [group, day, title, lead, md].join(' '),
        JSON.stringify({ filename, md, reader_md_sha: sha, source_md_sha: sha, blocks: [] }))
      reports++
    }
    json(prefix + '/manifest.json', { schema_version: 2, date: day, updated_at: updated, sources })
    const threadId = 'thread-' + digest(day).slice(0,20)
    const overview = article('threads', day, topic, record)
    item.run(threadId, 'thread', '今日主线', topic, overview.lead, day, order,
      [day, topic, overview.lead].join(' '), JSON.stringify({ blocks: parts }))
    for (const key of Object.keys(dependencies)) {
      edge.run(threadId, dateIds[key], '主线引用', 90)
      links++
    }
    dateIds.thread = threadId
  }
  reader.prepare('INSERT INTO meta VALUES (?, ?)').run('stats', JSON.stringify({
    generated: iso(last, '09:45'), version: 'reference-fixture-v1', edition: last, reports: last,
    pitches: last, dialogue: last, needs: last, opportunity: last, channels: Object.keys(groups).length,
    items: reports + topics.length, relations: links, feeds: {}, counts: { report: reports, thread: topics.length },
    integrity: { thread_links: links, cards: { day: 0, snapshot: 0 }, originals: { body: 0 } },
  }))
  return { root, first: dateOf(0), last, reports, days: topics.length, ids }
}

/** 同步建库，目标可以先放应用源码。数据目录必须全新，任何已存在的数据项都会让整个请求在写入前停止。 */
export function seedReader(target) {
  if (typeof target !== 'string' || !target.trim()) throw new Error('需要一个全新的项目目录')
  const requested = resolve(target)
  const protectedPath = file => file.split(sep).some(name => name.toLowerCase() === 'newagentos')
  if (protectedPath(requested)) throw new Error('请在独立测试目录中创建样本')
  const path = join(realpathSync.native(dirname(requested)), basename(requested))
  if (protectedPath(path)) throw new Error('请在独立测试目录中创建样本')
  const initial = lstatSync(path, { throwIfNoEntry: false })
  if (initial && !initial.isDirectory()) throw new Error('目标必须为普通目录')
  if (!initial) mkdirSync(path, { mode: 0o700 })
  const root = realpathSync.native(path)
  const roots = ['learningOS', 'runs', 'daily-reports', 'cortexOS'].map(folder => join(root, folder))
  if (roots.some(folder => lstatSync(folder, { throwIfNoEntry: false }))) {
    throw new Error('目标已有阅读数据，未覆盖任何文件。请使用新目录。')
  }
  for (const folder of roots) mkdirSync(folder, { mode: 0o700 })
  function write(relative, data) {
    const file = join(root, relative)
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(file, data, { flag: 'wx', mode: 0o600 })
    return digest(data)
  }
  function create(relative) {
    write(relative, '')
    const db = new DatabaseSync(join(root, relative), { allowExtension: false })
    db.exec('BEGIN')
    return db
  }
  const reader = create('learningOS/personal/weread/阅读站.sqlite')
  let runs
  try {
    runs = create('runs/schedule/run-stats.sqlite')
    const summary = fill(root, reader, runs, write)
    reader.exec('COMMIT')
    runs.exec('COMMIT')
    return summary
  } finally {
    reader.close()
    runs?.close()
  }
}
