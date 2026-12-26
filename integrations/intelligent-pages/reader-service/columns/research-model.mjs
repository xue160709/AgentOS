const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const DAY_RE = /(?:^|\D)(\d{4}-\d{2}-\d{2})(?:\D|$)/;
const OBS_RE = /(^|[-_])(obs|observation)([-_]|$)/i;
const INS_RE = /(^|[-_])(ins|insight)([-_]|$)/i;

const STATUS_ZH = {
  proposed: '已提出', retired: '已停用', open: '进行中', active: '进行中', pending: '待定', waiting: '等待中', blocked: '受阻',
  paused: '已暂停', watching: '观察中', monitoring: '监测中', resolved: '已解决', closed: '已关闭',
  completed: '已完成', done: '已完成', archived: '已归档', expired: '已过期', withdrawn: '已撤回',
  superseded: '已替代', revised: '已修订', draft: '草稿', provisional: '暂定', published: '已发布',
  confirmed: '已确认', supported: '已支持', strengthened: '已增强', weakened: '已削弱', unchanged: '未变化',
  refuted: '已证伪', falsified: '已证伪', invalidated: '已失效', validated: '已验证',
  passed: '已通过', pass: '通过', failed: '未通过', fail: '未通过', partial: '部分解决',
  inconclusive: '尚无定论', adopt: '采纳', adopted: '已采纳', defer: '暂缓', deferred: '已暂缓',
  reject: '否决', rejected: '已否决', watch: '观察', keep: '保留', discard: '舍弃',
  promote: '升级', promoted: '已升级', cancelled: '已取消', canceled: '已取消', abandoned: '已放弃',
};

const TAG_ZH = {
  question: '问题', judgment: '判断', mission: '任务', observation: '观测', insight: '洞察',
  macro: '宏观', micro: '微观', tech: '技术', policy: '政策', market: '市场', finance: '金融',
  industry: '产业', science: '科学', engineering: '工程', product: '产品', strategy: '战略',
  economics: '经济', geopolitics: '地缘', energy: '能源', health: '医疗', society: '社会',
};

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v : []);
const str = (v, max = 280) => {
  const s = typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
  const c = s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  return c.length > max ? `${c.slice(0, max - 1)}…` : c;
};
const idOf = (v) => (typeof v === 'string' && ID_RE.test(v.trim()) && !v.includes('..') ? v.trim() : '');
const dayOf = (v) => (typeof v === 'string' ? (v.match(DAY_RE)?.[1] ?? '') : '');
const loc = (map, v) => { const s = str(v, 48); return s ? (Object.hasOwn(map, s.toLowerCase()) ? map[s.toLowerCase()] : s) : ''; };
const kv = (k, v) => (v ? `${k}：${v}` : '');
const join = (xs, sep = '；') => xs.filter(Boolean).join(sep);
const joinList = (v, pick = (x) => x) => (typeof v === 'string' ? str(v) : join(list(v).map((x) => str(pick(x), 180))));
const verTag = (v) => { const s = str(v, 24).replace(/^v/i, ''); return s ? `v${s}` : ''; };
const hrefOf = (id, prefix = '', ver = '') => {
  if (!id) return '';
  const slug = prefix && !id.startsWith(prefix) ? `${prefix}${id}` : id;
  const v = str(ver, 32);
  return `/research/${slug}${v ? `?v=${encodeURIComponent(v)}` : ''}`;
};
const row = (d) => ({
  id: d.id || '', title: d.title || '', day: d.day || '', status: d.status || '',
  description: d.description || '', href: d.href || '',
  tags: [...new Set((d.tags || []).filter(Boolean))],
  links: (d.links || []).filter((x) => x.title && x.href),
  sections: (d.sections || []).filter((x) => x.title && x.text),
  events: (d.events || []).filter((x) => x && (x.day || x.status || x.text)),
  versions: [],
});

export function asQuestion(q) {
  const x = obj(q), id = idOf(x.id), since = dayOf(x.since), round = str(x.round, 16);
  const facets = list(x.facets).map((f) => {
    const o = obj(f), st = loc(STATUS_ZH, o.status);
    return join([st && `[${st}]`, str(o.text, 160), kv('待解', str(o.remaining, 120))], ' ');
  });
  return row({
    id, title: str(x.title, 1000), day: dayOf(x.day) || since, status: loc(STATUS_ZH, x.status),
    description: str(x.condition, 240) || str(x.remaining, 240), href: hrefOf(id),
    tags: ['问题', loc(TAG_ZH, x.subject), round && `第${round}轮`, verTag(x.version)],
    links: [{ title: '关联判断', href: hrefOf(idOf(x.judgment), 'judgment-', x.version) }],
    sections: [
      { title: '前提条件', text: str(x.condition, 1000) }, { title: '待解事项', text: str(x.remaining, 1000) },
      { title: '时间范围', text: join([kv('起始', since), kv('截止', dayOf(x.expires))]) },
      { title: '拆解维度', text: join(facets) },
    ],
    events: list(x.events).map((e) => {
      const o = obj(e);
      return { day: dayOf(o.day), status: loc(STATUS_ZH, o.status), text: join([str(o.note, 1400), kv('待解', str(o.remaining, 140))]) };
    }),
  });
}

export function asJudgment(j) {
  const x = obj(j), r = obj(x.record), id = idOf(x.id), day = dayOf(x.saved_at);
  const rev = obj(r.revision), revOut = loc(STATUS_ZH, rev.outcome);
  const revText = join([kv('修订后', str(rev.after, 180)), kv('原因', str(rev.reason, 12000))]);
  return row({
    id, title: str(r.headline || r.statement, 160), day, status: loc(STATUS_ZH, r.lifecycle),
    description: str(r.statement, 240), href: hrefOf(id, 'judgment-'),
    tags: ['判断', verTag(x.version), revOut],
    sections: [
      { title: '核心陈述', text: str(r.statement,12000) },
      { title: '适用条件', text: joinList(obj(r.scope).conditions) },
      { title: '支持条件', text: joinList(r.support_conditions, (c) => obj(c).text) },
      { title: '反证条件', text: joinList(r.counter_conditions, (c) => obj(c).text) },
      { title: '备选解释', text: joinList(r.alternatives) }, { title: '边界与限制', text: joinList(r.limits) },
    ],
    events: revOut || revText ? [{ day, status: revOut, text: revText }] : [],
  });
}

export function asMission(m) {
  const x = obj(m), r = obj(x.record), id = idOf(x.id), day = dayOf(x.saved_at);
  const a = obj(r.assessment), n = obj(r.next_action), v = obj(r.validation);
  const criteria = list(v.criteria).map((c) => [str(obj(c).id, 64), str(obj(c).rule, 160)]);
  const rules = new Map(criteria.filter(([k, t]) => k && t));
  return row({
    id, title: str(r.question, 160), day, status: loc(STATUS_ZH, r.status),
    description: str(a.after, 240) || str(n.waiting_for, 200) || str(a.before, 240),
    href: hrefOf(id, 'mission-'), tags: ['任务', verTag(x.version)],
    links: [{ title: '关联问题', href: hrefOf(idOf(r.question)) }],
    sections: [
      { title: '阶段评估', text: join([kv('前', str(a.before, 160)), kv('后', str(a.after, 160)), kv('限制', joinList(a.limits))]) },
      { title: '下一步动作', text: join([kv('等待', str(n.waiting_for, 160)), kv('原因', str(n.reason, 180))]) },
      { title: '验证标准', text: join(criteria.map(([, rule]) => rule)) },
    ],
    events: list(v.evaluations).map((e) => {
      const o = obj(e), cid = str(o.criterion_id, 64), st = loc(STATUS_ZH, o.outcome);
      const text = join([rules.get(cid) || cid, str(o.result, 180)], '：');
      return st || text ? { day, status: st, text } : null;
    }),
  });
}

export function asFinding(f) {
  const x = obj(f), id = idOf(x.id), dec = str(x.decision, 200), status = Object.hasOwn(STATUS_ZH, dec.toLowerCase()) ? STATUS_ZH[dec.toLowerCase()] : '';
  const kind = OBS_RE.test(id) ? '观察问题' : INS_RE.test(id) ? '洞察' : '';
  return row({
    id, title: str(x.title, 1000), day: dayOf(x.day) || dayOf(id), status,
    description: str(x.signal, 240) || str(x.hypothesis, 240), href: hrefOf(id),
    tags: [kind, loc(TAG_ZH, x.subject), ...list(x.disciplines).map((d) => loc(TAG_ZH, d))],
    links: [
      { title: '关联问题', href: hrefOf(idOf(x.question)) },
      { title: '关联判断', href: hrefOf(idOf(x.judgment), 'judgment-', x.judgment_version) },
    ],
    sections: [
      { title: '信号', text: str(x.signal,4000) }, { title: '观测', text: str(x.observation) },
      { title: '假设', text: str(x.hypothesis,3000) }, { title: '推理依据', text: str(x.reasoning,5000) },
      { title: '作者解释', text: str(x.author_explanation,4000) },
      { title: '讨论', text: str(x.discussion,4000) },
      { title: '备选解释', text: str(x.alternative,4000) }, { title: '决策', text: status || dec },
      { title: '撤回条件', text: str(x.withdraw_if) }, { title: '来源要求', text: str(x.source_requirement) },
      { title: '有效期至', text: dayOf(x.expires) || str(x.expires, 32) },
    ],
  });
}
