// 设置面板按需加载。已打开时直接聚焦，首次加载时等字段挂载，不猜测分包加载时长。
let focusUntil = 0
export function requestKeyFocus() {
  focusUntil = Date.now() + 5000
  focusKeyIfRequested()
}
export function focusKeyIfRequested() {
  if (focusUntil < Date.now()) return
  const input = document.getElementById('gemini-live-key')
  if (!input) return
  focusUntil = 0
  // 已在视口内时保留页标题，小窗口则连同说明和保存状态一起滚入视口。
  const section = input.closest('.settings-section') ?? input
  section.scrollIntoView({ block: 'nearest' })
  input.focus({ preventScroll: true })
}
