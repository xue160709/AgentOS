import { lstatSync, realpathSync } from 'node:fs'
import type { AppState } from './releases'
import { digest, type SourceSnapshot } from './source'

type Folders = readonly { path: string }[]
type Stamps = (string | null)[]
export type PageFolderGrants = Record<string, Stamps>

const fingerprint = /^[a-f0-9]{64}$/
export function validPageFolderGrants(value: unknown) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.entries(value).every(([key, stamps]) => fingerprint.test(key) && Array.isArray(stamps) &&
      stamps.every(stamp => stamp === null || (typeof stamp === 'string' && fingerprint.test(stamp))))
}

// 只核对附加资料目录本身。增删目录中的文件不影响授权，路径与顺序已由版本授权键绑定。
function capture(folders: Folders): Stamps {
  return folders.slice(1).map(({ path }) => {
    try {
      const info = lstatSync(path, { bigint: true })
      if (info.isDirectory() && realpathSync.native(path) === path)
        return digest([path, String(info.dev), String(info.ino), String(info.birthtimeNs)])
    } catch { /* 离线的卷没有可确认的身份。 */ }
    return null
  })
}

// 合集只接受已核对且在线的资料。旧版没有身份清单，首次可信打开单项目时补齐。
export function pageFoldersGranted(state: AppState, key: string, folders: Folders) {
  if (!state.grants?.includes(key)) return false
  if (!state.pageFolderGrants) return true
  const expected = state.pageFolderGrants[key]
  if (!expected || expected.length !== folders.length - 1) return false
  return capture(folders).every((stamp, i) => stamp !== null && stamp === expected[i])
}

// 资料暂时离线时允许继续使用其他来源，保留上次确认的身份。初次离线的资料恢复后须先确认。
function matches(expected: Stamps | undefined, current: Stamps) {
  return expected?.length === current.length && current.every((stamp, i) => stamp === null || stamp === expected[i])
}

export function prepareAppGrant(state: AppState, key: string, folders: Folders, snapshot: SourceSnapshot) {
  const known = !!state.grants?.includes(key)
  const page = snapshot.manifest.permissions.some(p => p === 'reading' || p === 'writing')
  const observed = page && folders.length > 1 ? capture(folders) : undefined
  const previous = known ? state.pageFolderGrants?.[key] : undefined
  const legacy = !state.pageFolderGrants && (state.active === snapshot.revision || state.staged === snapshot.revision)
  const changed = known && !!observed && !legacy && !matches(previous, observed)
  const expected = observed?.map((stamp, i) => stamp ?? previous?.[i] ?? null)
  return {
    trusted: known && !changed,
    changed,
    offline: observed?.includes(null),
    // 确认框和构建完成之间，目录不能被换掉或刚好上线。
    unchanged: () => !observed || capture(folders).every((stamp, i) => stamp === observed[i]),
    current: () => !expected || matches(expected, capture(folders)),
    // 目录身份与同一版本的批准原子保存，随旧授权一并淘汰，回退不能借用另一版本的身份。
    update(latest: AppState) {
      const grants = [...new Set([...(latest.grants ?? []), key])].slice(-8)
      if (!expected && !latest.pageFolderGrants) return { grants }
      const pageFolderGrants: PageFolderGrants = {}
      for (const grant of grants) {
        const stamps = grant === key ? expected : latest.pageFolderGrants?.[grant]
        if (stamps) pageFolderGrants[grant] = stamps
      }
      return { grants, pageFolderGrants }
    },
  }
}
