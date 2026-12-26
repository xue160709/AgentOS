// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
// Historical labels identify local bookmarks even when the same number now belongs to another direction.
const changes = new Map([
  ['future-22', { id: 'future-17', title: '我把事情交给 AI，对方凭什么承认它能代表我？' }],
  [
    'judgment-f-22-a1',
    {
      id: 'judgment-f-17-a2',
      title: '用户端授权相同时，让接收机构核对具体委托范围，能提高跨机构代办完成率，且不增加越权承诺。',
    },
  ],
  ['future-23', { id: 'future-18', title: '答案已经做出来了，人什么时候才算真正弄懂它？' }],
  [
    'judgment-f-23-a1',
    {
      id: 'judgment-f-18-a2',
      title:
        '接手同一份已验证程序时，先预测改动后果再核对，比等时阅读完整解说更能提高对陌生变更的影响判断和修改成功率。',
    },
  ],
  ['future-24', { id: 'future-19', title: '专家不在场时，他的判断还能在哪些地方继续起作用？' }],
  [
    'judgment-f-24-a1',
    {
      id: 'judgment-f-19-a2',
      title: '专家不在场时，保留改判理由和反例能让不同助教在未见作业上少套错旧办法，并保留必要的求助。',
    },
  ],
  ['future-25', { id: 'future-20', title: '我没有用你的 AI，能决定它对我做什么吗？' }],
  [
    'judgment-f-25-a1',
    {
      id: 'judgment-f-20-a2',
      title: '保留实时字幕时，让未注册的参会者直接限制课后留存，比请主持人代设更少遗漏拒绝请求，且不降低参与率。',
    },
  ],
  ['future-26', { id: 'future-21', title: 'AI 会先接手简单的工作，还是容易验对的工作？' }],
  [
    'judgment-f-26-a1',
    {
      id: 'judgment-f-21-a2',
      title: '在同等时间预算下，获得即时可靠反馈的较难任务比反馈延迟的较易任务更常被 AI 独立做对。',
    },
  ],
  ['future-27', { id: 'future-22', title: '一个人能做出完整版本，团队还在哪些时候需要彼此？' }],
  [
    'judgment-f-27-a1',
    {
      id: 'judgment-f-22-a2',
      title: '在可低成本试用的项目中，体验过两种分工的团队会更多选择由一人完成首版，把同伴参与集中在定题和评审。',
    },
  ],
  ['future-28', { id: 'future-23', title: 'AI 随时能回答，人还愿意为什么样的真人参与付费？' }],
  [
    'judgment-f-28-a1',
    {
      id: 'judgment-f-23-a2',
      title: '在同等等待和点评质量下，学员更愿意再次付费请老师跟进修改，单次署名复核的复购率较低。',
    },
  ],
])

export function previousDirection(id: string) {
  return changes.get(id)
}
