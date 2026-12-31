import { createHash } from 'node:crypto'
import { constants, lstatSync, realpathSync } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkFile } from './npm-install'

export function checkDirectory(directory: string) {
  if (!lstatSync(directory).isDirectory() || realpathSync.native(directory) !== directory) throw Error('构建目录无效或包含文件链接。')
}

// 保持旧依赖回执的遍历次序与摘要格式。边复制边核对实际副本，避免串行遍历两遍
// 数千个小文件。每批都等所有写入结束，再允许取消、清理或重新安装。
export async function copyTree(source: string, destination: string, signal: AbortSignal) {
  const hash = createHash('sha256')
  async function visit(from: string, to: string) {
    signal.throwIfAborted()
    checkDirectory(from)
    await mkdir(to, { mode: 0o700 })
    const entries = (await readdir(from, { withFileTypes: true }))
      .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    for (let i = 0; i < entries.length; i += 8) {
      signal.throwIfAborted()
      const batch = entries.slice(i, i + 8)
      const results = await Promise.allSettled(batch.map(async item => {
        if (item.isDirectory()) return
        if (!item.isFile()) throw Error('未获准的缓存文件链接。')
        const file = join(to, item.name)
        await copyFile(join(from, item.name), file, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
        return createHash('sha256').update(await readFile(file)).digest()
      }))
      for (const [index, result] of results.entries()) {
        if (result.status === 'rejected') throw result.reason
        const name = batch[index].name
        const file = join(to, name)
        hash.update(JSON.stringify(file.slice(destination.length)))
        if (result.value) hash.update(result.value)
        else await visit(join(from, name), file)
      }
    }
  }
  await visit(source, destination)
  signal.throwIfAborted()
  return hash.digest('hex')
}

// 一页只保留最近三份构建。使用中的视图持有独立副本，清理不会影响它们，
// 也不碰 npm 依赖、尚未发布的临时目录和用户资料。
async function trimWebBuilds(cache: string, saved: string) {
  const others = (await readdir(cache, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && /^web-[a-f0-9]{64}$/.test(entry.name))
    .map(entry => join(cache, entry.name)).filter(path => path !== saved)
  if (others.length <= 2) return
  const entries = await Promise.all(others.map(async path => ({ path, time: (await lstat(path)).mtimeMs })))
  for (const { path } of entries.sort((a, b) => b.time - a.time).slice(2)) {
    await rm(path, { recursive: true, force: true })
  }
}

// 只复用获准的浏览器产物。身份含项目、源码版本、目录授权，构建器和 SDK
// 按实际文件内容区分。在独立目录核验副本后才交给 WebContentsView。
export async function webBuildCache(cache: string, identity: string, runtime: string, environment: string, signal: AbortSignal) {
  const lib = join(runtime, 'lib')
  const tools = ['bundle-v2.cjs', 'esbuild.cjs', process.platform === 'win32' ? 'esbuild.exe' : 'esbuild',
    'web/sdk.js', 'web/ui.js', 'web/ui.css']
  const inputs = await Promise.all(tools.map(async name => {
    const file = join(lib, name)
    checkFile(file)
    return createHash('sha256').update(await readFile(file, { signal })).digest('hex')
  }))
  const key = createHash('sha256').update(JSON.stringify(['web-v1', identity, environment, inputs])).digest('hex')
  await mkdir(cache, { recursive: true, mode: 0o700 })
  checkDirectory(cache)
  const root = join(cache, 'web-' + key)
  const receipt = (digest: string) => createHash('sha256').update(key).update(digest).digest('hex')
  return {
    async restore(directory: string) {
      if (!lstatSync(root, { throwIfNoEntry: false })) return
      const temp = await mkdtemp(join(directory, 'web-'))
      const out = join(temp, 'files')
      try {
        checkDirectory(root)
        const complete = join(root, 'complete')
        checkFile(complete)
        const expected = await readFile(complete, 'utf8')
        const actual = await copyTree(join(root, 'files'), out, signal)
        if (receipt(actual) === expected) {
          checkFile(join(out, 'index.html'))
          checkFile(join(out, 'main.js'))
          return out
        }
      } catch { signal.throwIfAborted() }
      // 只丢弃可再生的派生文件。损坏、缺失或不完整时走原来的完整构建。
      await rm(temp, { recursive: true, force: true })
      await rm(root, { recursive: true, force: true })
    },
    async save(out: string, check: () => void) {
      const temp = await mkdtemp(join(cache, '.web-'))
      try {
        const digest = await copyTree(out, join(temp, 'files'), signal)
        await writeFile(join(temp, 'complete'), receipt(digest), { flag: 'wx', mode: 0o600 })
        signal.throwIfAborted()
        check()
        await rename(temp, root)
        await trimWebBuilds(cache, root)
      } finally {
        await rm(temp, { recursive: true, force: true })
      }
    },
  }
}
