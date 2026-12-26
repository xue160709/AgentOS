// 合成资料，单位均为秒。两项测量都没有提供准确率数据。
const measurements = [
  { id: 'check', label: '核查时间', before: 50, after: 34, quote: '提供来源预览后，参与者的核查时间从 50 秒降至 34 秒。' },
  { id: 'find', label: '定位来源时间', before: 30, after: 24, quote: '提供来源预览后，参与者定位来源所需的时间从 30 秒降至 24 秒。' },
]

export function metrics() {
  return measurements.map(row => ({
    ...row, version: 'v1',
    reduction: Math.round((row.before - row.after) / row.before * 100),
  }))
}
