import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { redactRuntimeLine } from '../local-app-runtime/child-process'
import type { SourceSnapshot } from './source'

/** Only an explicit development build writes diagnostics; normal imports never touch user sources. */
export function reportBuild(root: string, phase: string, error?: unknown, revision?: string) {
  const temp = path.join(root, '.agentos-' + randomUUID() + '.tmp')
  try {
    if (realpathSync.native(root) !== root) return
    const file = path.join(root, '.agentos-build.json')
    if (existsSync(file)) {
      const st = lstatSync(file)
      if (!st.isFile() || st.size > 16384 || JSON.parse(readFileSync(file, 'utf8')).owner !== 'agentos') return
    }
    const message =
      error instanceof Error
        ? redactRuntimeLine(error.message, 1000)
        : error
          ? '构建未完成'
          : phase === 'ready'
            ? '页面已就绪，当前版本已启用'
            : '候选版本已构建，等待页面就绪'
    writeFileSync(
      temp,
      JSON.stringify({ owner: 'agentos', ok: !error, phase, revision, message, updatedAt: Date.now() }, null, 2),
      { flag: 'wx', mode: 0o600 },
    )
    renameSync(temp, file)
  } catch {
    /* 无写权限时仍通过开发窗口报告构建状态，不覆盖已有手写文件。 */
  } finally {
    try {
      unlinkSync(temp)
    } catch {
      /* already moved */
    }
  }
}

export function dependencyNotes(current: SourceSnapshot, previous?: SourceSnapshot) {
  const entries = (source?: SourceSnapshot) => {
    const list = new Map<string, string>()
    for (const folder of ['client', 'server']) {
      const json = source?.files[folder + '/package.json']
      if (!json) continue
      const pkg = JSON.parse(json)
      for (const [name, version] of Object.entries({ ...pkg?.dependencies, ...pkg?.optionalDependencies })) {
        list.set(folder + '/' + name, String(version))
      }
    }
    return list
  }
  const old = entries(previous)
  const notes: string[] = []
  for (const [key, version] of entries(current)) {
    const before = old.get(key)
    notes.push(
      (before === undefined ? '新增 ' : before === version ? '保留 ' : '更新 ' + before + ' → ') + key + '@' + version,
    )
    old.delete(key)
  }
  for (const key of old.keys()) notes.push('移除 ' + key)
  for (const dir of ['client', 'server']) {
    const lock = dir + '/package-lock.json'
    if (current.files[lock] && current.files[lock] !== previous?.files[lock])
      notes.push(lock + ' 已变化，核对传递依赖后再安装')
  }
  for (const plan of current.manifest.services ?? []) {
    if (plan.kind !== 'python' || !plan.requirements) continue
    const file = 'services/' + plan.id + '/' + plan.requirements
    const entries =
      current.files[file]
        ?.split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#')) ?? []
    if (entries.length) {
      notes.push(file + (current.files[file] === previous?.files[file] ? ' 未变化' : ' 新增或变化'))
      for (const line of entries) {
        const locked = line.match(/^[a-zA-Z0-9][\w.-]*==[a-zA-Z0-9][\w.+!-]*(?=\s|$)/)?.[0]
        notes.push(locked || '依赖格式无效。请检查固定版本。')
      }
    }
  }
  return notes
    .map((s) => redactRuntimeLine(s, 180))
    .join('\n')
    .slice(0, 3500)
}
