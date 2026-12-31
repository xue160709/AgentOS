'use strict'

// All data stays in the harness. No task execution, scheduling, or save adapter.
const tasks = [
  ['01', '夜间巡检', ['检查告警', '提取要点']],
  ['04', '库存巡检'],
  ['05', '冒烟回归'],
  ['06', '每日推进'],
  ['07', '周报整理'],
  ['08', '月报', ['汇总', '数据校验']],
  ['09', '交付检查', ['核对附件', '生成摘要', '生成摘要']],
  ['10', '访谈分析', ['提炼原话', '归纳主题']],
  ['12', '日报检查'],
]
const extraSkills = ['提取要点', '撰写周报', '终稿审校']
const seventh = '第七项需要核对交付物的验收签字'

let fixtureSettings
exports.fixture = ({ adapter, workspace, skills, settings, agentSettings }) => {
  const data = settings.read()
  settings.save({ ...data, providers: data.providers.map((p) => ({ ...p, defaultSonnetModel: 'claude-sonnet-4-5' })) })
  fixtureSettings = agentSettings
  const root = workspace.projects[0].path
  const stamp = '2025-01-02T06:00:00.000Z'
  const titles = new Set([...extraSkills, ...tasks.flatMap(([, , steps = []]) => steps)])
  const projectSkills = [...titles].map((title, i) => ({
    name: title,
    title,
    kind: 'skill',
    scope: 'project',
    command: 'audit-' + i,
    path: root + '/.agents/skills/audit-' + i + '/SKILL.md',
    relativePath: '.agents/skills/audit-' + i + '/SKILL.md',
    description: title + '技能',
  }))
  skills.unshift(...projectSkills)
  const configs = new Map()
  const plugin = (slug, name, kind, id, data) => ({
    slug,
    rootPath: root,
    pluginPath: root + '/.agents/home-plugins/' + slug,
    status: 'ready',
    outputHash: 'fixture-' + slug,
    manifest: { id, name, kind, description: name, preferredSize: 'small' },
    messages: [{ version: 'v0.9', updateDataModel: { surfaceId: slug, path: '/', value: data } }],
  })
  const cards = tasks.map(([num, title, steps = []]) => {
    const slug = 'audit-' + num
    const task = {
      version: 1,
      slug,
      title,
      mode: steps.length ? 'skills' : 'agent',
      sessionMode: 'independent',
      runCount: 1,
      todoEnabled: false,
      enabled: true,
      schedule: { enabled: false, hour: 8, minute: 30, interval: 'off' },
      createdAt: stamp,
      updatedAt: stamp,
      skillSteps: steps.map((label, i) => {
        const { command, path, description } = projectSkills.find((s) => s.title === label)
        return { id: slug + '-step-' + i, title: label, command, path, description, addedAt: stamp }
      }),
    }
    configs.set(slug, task)
    return plugin(slug, title, 'task', 'agentos.task.' + slug, {
      task: {
        slug,
        title,
        statusLabel: '待执行',
        summary: '等待执行',
        modeLabel: steps.length ? '编排 Skills' : '基于当前AGENTS.md运行',
      },
    })
  })
  const todoRows = ['整理材料', '核对版本', '生成报告', '复核数据', '检查附件', '整理交付物', seventh]
  cards.push(
    plugin('audit-todo', 'TODO', 'data', 'agentos.todo-card', {
      todo: {
        phase: '交付',
        currentTask: todoRows[0],
        progress: '0/7',
        completed: 0,
        total: 7,
        percent: 0,
        tasks: todoRows.map((title, i) => ({ id: 'T' + (i + 1), title, checked: false })),
      },
    }),
  )
  const previous = adapter.runHomePlugin
  adapter.runHomePlugin = (event, dir, options) =>
    dir === root ? { ok: true, rootPath: root, plugins: cards } : previous(event, dir, options)
  adapter.getTaskHomePlugin = (_, dir, slug) =>
    dir === root && configs.has(slug)
      ? { ok: true, rootPath: root, slug, task: configs.get(slug), runtime: { status: 'idle' } }
      : { ok: false, message: '未找到示例任务' }
  const content = '# 交付清单\n\n' + todoRows.map((t) => '- [ ] ' + t).join('\n')
  adapter.readProjectFile = (_, dir, path) =>
    dir === root && path === root + '/TODO.md'
      ? {
          ok: true,
          rootPath: root,
          path,
          name: 'TODO.md',
          relativePath: 'TODO.md',
          kind: 'markdown',
          content,
          mimeType: 'text/markdown',
          size: Buffer.byteLength(content),
        }
      : { ok: false, rootPath: dir, path, message: '此夹具只提供待办清单' }
}

exports.run = async ({ direct, variants, test, go, see, home, dom, until, wait, main, value, assert }) => {
  const modal = '.project-home-modal--task'
  const titleInput = modal + ' input[maxlength="64"]'
  const stepNames = () =>
    dom(() =>
      Array.from(
        document.querySelectorAll('.project-home-modal--task .project-home-selected-skill-row__copy > span:first-child'),
        (n) => n.textContent.trim(),
      ),
    )
  const onTask = async (title) => (await see(titleInput)) && (await value(main, titleInput)) === title
  const hasSteps = async (names) => JSON.stringify(await stepNames()) === JSON.stringify(names)
  const card = (num) => '[data-home-card-slug="audit-' + num + '"]'
  const show = async (selector) => {
    await until(() => see(selector), 'render ' + selector)
    await dom((s) => document.querySelector(s).scrollIntoView({ block: 'center', behavior: 'instant' }), selector)
    await wait(100)
  }
  const edit = async (num) => {
    const button = card(num) + ' .project-home-card__menu-button'
    await show(card(num))
    // Keyboard focus exposes the same menu as hovering, including in offscreen windows.
    await dom((s) => document.querySelector(s).focus({ preventScroll: true }), button)
    await until(() => dom((s) => Number(getComputedStyle(document.querySelector(s)).opacity) > 0, button), 'show task menu')
    await go(button)
    await go(card(num) + ' .project-home-card__menu-popover button[role="menuitem"]')
    await until(() => onTask(tasks.find(([n]) => n === num)[1]), 'loaded task ' + num)
    assert.ok(
      await dom(
        () =>
          document.activeElement?.matches('.project-home-modal--task') &&
          !!document.querySelector('.project-home-card-grid[inert]'),
      ),
      'Dialog owns keyboard focus and covers the cards',
    )
  }
  const cancelDraft = async () => {
    await go(modal + ' .project-home-modal__footer .agent-card-secondary-button')
    await until(async () => !(await see(modal)), 'dismiss unsaved draft')
  }
  const draft = async (num, check, description) => {
    const [, title, steps = []] = tasks.find(([n]) => n === num)
    if (direct) await show(card(num))
    else {
      await edit(num)
      assert.deepEqual(await stepNames(), steps)
    }
    await test('tasks' + num, async () => (await onTask(title)) && (await check()), description + '，未保存。')
    await cancelDraft()
  }
  await home()
  const [target, label, steps = []] = tasks[variants ? 1 : 0]
  await show(card(target))
  await test(
    'tasks01',
    async () => (await onTask(label)) && (await hasSteps(steps)),
    '打开' + label + '的修改窗口，回显原任务标题和步骤。',
  )
  await cancelDraft()

  const schedule = modal + ' .project-home-schedule-grid'
  const clock = schedule + ' input[type=time]'
  const interval = schedule + ' select'
  // The decorative switch track is aria-hidden. Click the visible native label
  // and verify its associated enabled checkbox, not the decoration.
  const taskSwitch = (label) =>
    modal + ' label.project-home-task-switch:has(input[type=checkbox]:enabled[data-mm-label="' + label + '"])'
  const scheduleSwitch = taskSwitch('开启定时执行')
  const checked = (label) => see(label + ':has(input:checked)')
  await draft(
    '04',
    async () =>
      (await checked(scheduleSwitch)) &&
      (await see(clock)) &&
      (await value(main, clock)) === '09:00' &&
      (await value(main, interval)) === '2h',
    '库存巡检的编辑草稿中已展开定时设置，显示 09:00 和两小时间隔',
  )
  const repeat = modal + ' input[type=number]'
  await draft('05', async () => (await value(main, repeat)) === '3', '冒烟回归的草稿运行次数显示为 3')
  const todoSwitch = taskSwitch('开启 TODO 模式')
  await draft('06', () => checked(todoSwitch), '每日推进任务内的 TODO 模式开关已经选中')
  await draft('07', () => hasSteps(['提取要点', '撰写周报']), '周报整理草稿已切到技能编排，依次显示提取要点、撰写周报')
  await draft('08', () => hasSteps(['数据校验', '汇总']), '月报草稿由汇总在前变为数据校验在前')
  await draft('09', () => hasSteps(['核对附件', '生成摘要']), '交付检查草稿中移除第三步后保留核对附件和一次生成摘要')
  const session = modal + ' select[data-mm-label="会话方式"]'
  await draft(
    '10',
    async () => (await value(main, session)) === 'shared' && (await hasSteps(['提炼原话', '归纳主题'])),
    '访谈分析草稿的会话方式选中所有 Skill 共用会话，两个步骤仍在',
  )

  await show(card('todo'))
  await test(
    'tasks11',
    async () =>
      (await see('.project-file-preview-markdown')) &&
      (await dom(
        (text) =>
          document.querySelector('.project-file-preview-header')?.dataset.workspacePath?.endsWith('/TODO.md') === true &&
          document.querySelector('.project-file-preview-markdown')?.innerText.includes(text) === true,
        seventh,
      )),
    '在应用内的 TODO.md 预览读到小卡未展示的第七项。',
  )
  await go('.project-file-preview-close')

  const skillModel = '.agent-skill-model-row select[data-mm-aliases="/audit-2"]'
  const showModel = async () => {
    await go('.project-home-toolbar button[data-mm-label="排序"]')
    await go('.agent-settings-nav button[data-mm-label="Skills"]')
    await show(skillModel)
  }
  const selected = async () =>
    (await see(skillModel)) &&
    (await dom((s) => document.querySelector(s).selectedOptions[0].textContent.includes('Claude Sonnet'), skillModel))
  const saved = () =>
    Object.entries(fixtureSettings.skillModelOverrides ?? {}).some(
      ([path, pick]) => path.endsWith('/audit-2/SKILL.md') && pick.anthropicModel === 'sonnet',
    )
  if (!direct) await showModel()
  await test(
    'tasks16',
    async () => saved() && (direct || (await selected())),
    '回读终稿审校的模型选择器与模拟保存结果，都为准确的 Claude Sonnet 原生别名。',
  )
  if (direct) {
    await showModel()
    await until(selected, '从首页直接修改后，打开技能设置核对 Sonnet')
  }
  await go('.project-home-modal--agent-settings .project-home-modal__header button')
}
