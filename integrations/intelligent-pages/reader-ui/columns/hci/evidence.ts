export const sources: Record<string, string> = {
  observed: '研究观察',
  reported: '参与者自述',
  cited: '引用数据',
  asserted: '作者判断',
  atlas: '图谱分级',
}

export const tierLabels: Record<string, string> = {
  '1': '图谱一手材料',
  '2': '图谱引用',
  '3': '图谱作者判断',
}

export const groups: Record<string, string> = {
  'hn7.control_agency': '控制与自主',
  'hn7.information_understanding': '信息与理解',
  'hn7.efficiency': '效率',
  'hn7.collaboration': '协作',
  'hn7.creation': '创造',
  'hn7.natural_expression': '自然表达',
  'hn7.lower_cognitive_load': '降低认知负荷',
  'fallback.body': '身体相关（补充分类）',
  'need7.other': '其他',
  'need7.untagged': '未标注一级需求',
}

export function sourceName(row: { evidence?: string; tier: number }) {
  if (!row.evidence || row.evidence === 'atlas') {
    return ['', '图谱一手材料', '图谱引用', '图谱作者判断'][row.tier] || '分级待核实'
  }
  return sources[row.evidence] || '分级待核实'
}
