import { useEffect, useState } from 'react'

// 侧栏只收未读线程 ID。关上抽屉后无需接收每次输出的消息正文。
export function useUnreadThreads() {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => {
    let revision = -1
    let active = true
    function apply(notice: { revision: number; unread?: string[] }) {
      if (!active || !notice.unread || notice.revision < revision) return
      revision = notice.revision
      const next = notice.unread
      setIds((old) => (next.length === old.size && next.every((id) => old.has(id)) ? old : new Set(next)))
    }
    const off = window.desktop?.onCollaborationChanged?.(apply)
    void window.desktop
      ?.collaborate?.({ kind: 'inbox' })
      .then((r) => {
        if (r.ok) apply(r.value)
      })
      .catch(() => {})
    return () => {
      active = false
      off?.()
    }
  }, [])
  return ids
}
