// Adapted from IntelligentOS-APP (MIT), agentos/ui/components/ResearchParts.tsx.
export function selectionStateMeta(state: unknown) {
  const s = typeof state === 'string' ? state.trim() : ''
  const map: Record<string, { label: string; tone: string; group: string; note: string }> = {
    picked_must: {
      label: '必读深读候选',
      tone: 'allocated',
      group: 'active',
      note: '已选入深读候选，尚未完成原件核证或改判',
    },
    picked_deep: {
      label: '全文深读候选',
      tone: 'allocated',
      group: 'active',
      note: '已选入深读候选，尚未完成原件核证或改判',
    },
    picked_contrary: {
      label: '反证深读候选',
      tone: 'allocated',
      group: 'active',
      note: '已选入反证核查候选，尚未完成核证或改判',
    },
    picked_explore: {
      label: '探索深读候选',
      tone: 'allocated',
      group: 'active',
      note: '已选入自由探索候选，尚未完成核证或改判',
    },
    queued_deep: {
      label: '已入深读队列',
      tone: 'allocated',
      group: 'active',
      note: '仅进入深读队列，核证、答题与改判仍须另行确认',
    },
    short_verify: {
      label: '短材料定点核读',
      tone: 'allocated',
      group: 'active',
      note: '安排短材料定点核读，不占深读名额，也不等于已答',
    },
    needs_new_source: {
      label: '需换独立来源',
      tone: 'candidate',
      group: 'tracking',
      note: '已有材料同源重复，等待新的独立来源方向',
    },
    multi_day: {
      label: '跨日继续追查',
      tone: 'neutral',
      group: 'tracking',
      note: '本批暂无合格深读命中，留待后续继续追踪',
    },
    library_lookup_ready: {
      label: '库内有旧材可回查',
      tone: 'candidate',
      group: 'tracking',
      note: '仅提示库内有相关旧原件可供回查，不等于已回答',
    },
    library_covered: {
      label: '库内已有旧材（待核）',
      tone: 'candidate',
      group: 'tracking',
      note: '库内已有相关旧材料供核对，尚未证实也不等于已回答',
    },
    pending_lookup: {
      label: '待查候选（未核实）',
      tone: 'candidate',
      group: 'tracking',
      note: '仅为待查候选，尚未核实，不等于已回答',
    },
    awaiting_index: {
      label: '等待入库（非回执）',
      tone: 'candidate',
      group: 'tracking',
      note: '相关材料尚在等待入库，不是已核答题或复查回执',
    },
    invalid_source: {
      label: '来源未通过核验',
      tone: 'muted',
      group: 'exited',
      note: '来源校验未通过，未纳入本轮阅读安排',
    },
    already_consumed: {
      label: '前批已处理',
      tone: 'muted',
      group: 'exited',
      note: '更早批次已跟进，本批不重复安排',
    },
    paused: { label: '已暂停', tone: 'muted', group: 'exited', note: '已退出本轮专属选择' },
    stopped: { label: '已停止', tone: 'muted', group: 'exited', note: '已退出本轮专属选择' },
    closed: { label: '已结案', tone: 'muted', group: 'exited', note: '已结项，不再安排追查' },
    expired: { label: '已过期', tone: 'muted', group: 'exited', note: '已过观察期，退出专属选择' },
    excluded: { label: '本轮未纳入', tone: 'muted', group: 'exited', note: '未进入本轮阅读安排' },
    deep_read: { label: '安排深读', tone: 'allocated', group: 'active', note: '仅阅读安排，不等于改判' },
    deep: { label: '安排深读', tone: 'allocated', group: 'active', note: '仅阅读安排，不等于改判' },
    full_read: { label: '全文深读', tone: 'allocated', group: 'active', note: '仅阅读安排，不等于改判' },
    selected: { label: '入选深读', tone: 'allocated', group: 'active', note: '仅阅读安排，不等于改判' },
    queued: { label: '已入深读队列', tone: 'allocated', group: 'active', note: '仅进入队列，尚未核证或改判' },
    spot_check: { label: '定点核读', tone: 'allocated', group: 'active', note: '仅阅读安排，不等于已答' },
    short_read: { label: '短材料核读', tone: 'allocated', group: 'active', note: '仅阅读安排，不等于已答' },
    targeted: { label: '定点核读', tone: 'allocated', group: 'active', note: '仅阅读安排，不等于已答' },
    cross_day: { label: '跨日调查', tone: 'neutral', group: 'tracking', note: '留待后续批次继续追踪' },
    investigate: { label: '跨日调查', tone: 'neutral', group: 'tracking', note: '留待后续批次继续追踪' },
    mission: { label: '专项调查', tone: 'allocated', group: 'active', note: '仅任务安排，不等于改判' },
    dropped: { label: '未入选', tone: 'muted', group: 'exited', note: '本轮未入选' },
    rejected: { label: '未入选', tone: 'muted', group: 'exited', note: '本轮未入选' },
    skipped: { label: '跳过', tone: 'muted', group: 'exited', note: '本轮跳过' },
    deferred: { label: '暂缓顺延', tone: 'muted', group: 'tracking', note: '留待下一轮继续观察' },
    paywall: { label: '来源受限', tone: 'muted', group: 'tracking', note: '原文受限，转跨日寻找公开原件' },
  }
  return Object.hasOwn(map, s)
    ? map[s]
    : { label: '阅读安排', tone: 'neutral', group: 'tracking', note: '仅为阅读排期，不等于已答或改判' }
}
