const LIBRARY_SUBCOLUMN_NAMES: Record<string, string> = {
  inspiration: "创意库",
  quote: "金句",
  note: "读书笔记",
  trend: "趋势",
  future: "未来",
  need: "痛点库",
  opportunity: "机会",
};

const TOP_LEVEL_COLUMN_NAMES: Record<string, string> = {
  ...LIBRARY_SUBCOLUMN_NAMES,
  library: "书库",
  desk: "书桌",
  pitches: "选题",
  people: "人物", deep: "深读原文库", monthly: "月度分析",
  today: "今天",
  decisions: "我的判断",
  research: "研究",
  attention: "关注",
  novelty: "发现",
  followers: "粉丝看板",
  discovery: "发现",
  worldState: "世界状态",
  Ontology: "本体",
  hci: "HCI",
};

export function columnName(pathname: string): string | undefined {
  const segments = pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (segments.length === 0) {
    return undefined;
  }

  const [first, second] = segments;

  if (first === "library") {
    if (!second) {
      return TOP_LEVEL_COLUMN_NAMES.library;
    }
    if (second === "report" || second === "thread") {
      return undefined;
    }
    return Object.hasOwn(LIBRARY_SUBCOLUMN_NAMES, second) ? LIBRARY_SUBCOLUMN_NAMES[second] : TOP_LEVEL_COLUMN_NAMES.library;
  }

  return Object.hasOwn(TOP_LEVEL_COLUMN_NAMES, first) ? TOP_LEVEL_COLUMN_NAMES[first] : undefined;
}

export function isColumnHome(path: string) {
  if (path.startsWith('/library/')) return Object.hasOwn(LIBRARY_SUBCOLUMN_NAMES, path.slice(9))
  return /^\/(people|deep|monthly|today|desk|pitches|research|attention|novelty|followers|decisions|worldState|Ontology|hci)$/.test(path)
}
