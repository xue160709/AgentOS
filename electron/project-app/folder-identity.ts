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

// 只记录目录身份。修改其中的文件不会改变授权，源码内容由版本快照另外核对。
// v2 的主目录必须在线。来源和附加目录离线只保留旧身份，链接、非目录等无效路径不能当成离线。
function capture(paths: string[], strict = false): Stamps | undefined {
  const result: Stamps = []
  for (const path of paths) {
    let stamp: string | null = null
    try {
      const info = lstatSync(path, { bigint: true })
      if (info.isDirectory() && realpathSync.native(path) === path) {
        stamp = digest([path, String(info.dev), String(info.ino), String(info.birthtimeNs)])
      } else if (strict) return
    } catch (error) {
      if (strict && !['ENOENT','ENODEV','ENXIO','ESTALE'].includes((error as NodeJS.ErrnoException).code ?? '')) return
    }
    if (strict && result.length === 0 && stamp === null) return
    result.push(stamp)
  }
  return result
}

// 合集只接受已核对且在线的资料。原生合集仍只使用 v1 的附加目录记录。
export function pageFoldersGranted(state: AppState, key: string, folders: Folders) {
  if (!state.grants?.includes(key)) return false
  if (!state.pageFolderGrants) return true
  const expected = state.pageFolderGrants[key]
  if (!expected || expected.length !== folders.length - 1) return false
  return capture(folders.slice(1).map(f => f.path))?.every((stamp, i) => stamp !== null && stamp === expected[i]) === true
}

function matches(expected: Stamps | undefined, current: Stamps | undefined) {
  return !!current && current.length === expected?.length &&
    current.every((stamp, i) => stamp === null || stamp === expected[i])
}

const invalidDirectory = '项目或应用目录已变化，请重新打开并确认授权。'

export function prepareAppGrant(state: AppState, key: string, folders: Folders, snapshot: SourceSnapshot, root?: string) {
  const known = !!state.grants?.includes(key)
  const v2 = snapshot.manifest.api === 2
  const page = snapshot.manifest.permissions.some(p => p === 'reading' || p === 'writing')
  // v1 授权格式不变。v2 按 [主目录, ...附加目录, 实际版本来源] 保存，回退时用原版本的来源。
  const source = root ?? state.origins?.[snapshot.revision] ?? state.linkedRoot
  if (v2 && (!folders.length || !source)) throw new Error(invalidDirectory)
  const paths = v2 ? [...folders.map(f => f.path), source!] : page ? folders.slice(1).map(f => f.path) : []
  const read = () => capture(paths, v2)
  const observed = paths.length ? read() : undefined
  if (v2 && !observed) throw new Error(invalidDirectory)
  const previous = known ? state.pageFolderGrants?.[key] : undefined
  const legacy = !v2 && !state.pageFolderGrants && (state.active === snapshot.revision || state.staged === snapshot.revision)
  const changed = known && !!observed && !legacy && !matches(previous, observed)
  const baseline = previous?.length === observed?.length ? previous : undefined
  const expected = observed?.map((stamp, i) => stamp ?? baseline?.[i] ?? null)
  // 授权和构建期间要逐项完全相同，已运行期间才允许暂时离线及原设备回接。
  const unchanged = () => !observed || read()?.every((stamp, i) => stamp === observed[i]) === true
  return {
    identity: v2 ? digest([key, expected]) : key,
    trusted: known && !changed,
    changed,
    offline: observed?.includes(null),
    unchanged,
    current: () => !expected || matches(expected, read()),
    update(latest: AppState) {
      if (v2 && !unchanged()) throw new Error(invalidDirectory)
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
