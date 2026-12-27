import { useEffect, useState } from 'react'
import type { MemoryMatches } from '../../memory-contract'
import { isInternalHome } from '../../bot-profiles'
import type { WorkspaceProject } from '../types'
import { call } from './common'

export type MemorySource = 'personal' | 'project' | 'bot'
const empty: MemoryMatches = { items: [], partial: false, connected: false }

export function useMemoryLookup(
  source: MemorySource,
  projects: WorkspaceProject[],
  query: string,
  includeArchived: boolean,
  recentDays?: number,
) {
  const roots = source === 'project'
    ? projects.filter(p => !p.pathMissing && !isInternalHome(p.id)).map(p => [p.id, p.path])
    : []
  // 搜索弹层不读取 Bot。用请求自身的来源与目录标识结果，切换后第一帧就隐藏旧摘要。
  const key = !query || source === 'bot' || (source === 'project' && !roots.length)
    ? ''
    : JSON.stringify([source, roots, query, includeArchived, recentDays])
  const [result, setResult] = useState<{ key: string; matches?: MemoryMatches }>()
  useEffect(() => {
    if (!key) {
      setResult(undefined)
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void call<MemoryMatches>('memory_search', {
        source, query, projectIds: roots.map(([id]) => id), includeArchived, recentDays,
      }).then(matches => {
        if (!cancelled) setResult({ key, matches })
      }, () => {
        if (!cancelled) setResult({ key })
      })
    }, 150)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [key])
  const ready = !!key && result?.key === key
  return {
    loading: !!key && !ready,
    failed: ready && !result.matches,
    matches: (ready && result.matches) || empty,
  }
}
