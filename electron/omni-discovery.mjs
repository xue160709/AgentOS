import { lstat, readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDiscovery, verifyDiscovery } from '../.agents/skills/omniui/scripts/interface.mjs'
import { isManualDestination, navigationRoutes } from '../src/multimodal/catalog-routes.mjs'

// No renderer-supplied URLs, paths or selectors. Only the installation's
// renderer (ASAR in production) or the generated development tree.
const catalogFile = /^\/interface\/(?:index|vocabulary|catalog-[a-f0-9]{16}(?:-[1-9][0-9]*)?|[\w-]+-[a-f0-9]{16})\.md$/
export function createCatalogReader(root) {
  const absolute = resolve(root)
  return async file => {
    if (typeof file !== 'string' || (file !== '/llms.txt' && !catalogFile.test(file))) {
      throw Error('OmniUI: unsupported document')
    }
    const base = await realpath(absolute)
    const location = join(base, file)
    const info = await lstat(location)
    if (!info.isFile() || info.size > 1_000_000 || await realpath(location) !== location) {
      throw Error('OmniUI: invalid document')
    }
    return readFile(location, 'utf8')
  }
}

// Require a single explicit navigation request. Never extract quoted commands.
const zh = /^(?:(?:嗯|呃|那个|麻烦你?|劳驾|请你?|帮我|替我|给我|我想要?|我需要|我要|能不能|能否|可以)[，,\s]*)*(?:带我去|带我到|前往|转到|跳转[到至]|切换[到至]|切到|跳到|回到|返回[到至]?|进入|打开|显示|查看|看看|看一下|看下|去|调出|唤起)(?:一下)?\s*(.+)$/u
const en = /^(?:(?:please|could you|would you|can you)\s+)*(?:open|go to|take me to|switch to|navigate to|show|view|back to)\s+(?:the\s+)?(.+)$/i
const compact = text => text.toLowerCase().replace(/\s+/gu, '')
// 这些名称已经包含动词。只接受完整命令，不能把“打开应用”解析为“返回应用”。
const commandNames = new Set(navigationRoutes
  .filter(route => route.action === 'settings.leave' || route.action === 'sidebar.set')
  .flatMap(route => [route.label, ...route.aliases].map(compact)))
const correctable = new Set(['settings.general', 'settings.agent', 'settings.website-bindings', 'library'])
const withoutSurface = name => name.replace(/(?:页面|窗口|界面|页|面板|page|window|screen)$/iu, '').trim()
function destination(text) {
  // An explicit polite request may end in 吗. Do not treat a generic question
  // about a capability or a quoted command as an instruction.
  if (/^(?:能不能|能否|可以|请你?)(?:帮我|替我|带我|给我|打开|切换|跳转|进入|前往|调出)/u.test(text.trim())) {
    text = text.trim().replace(/(?:好?吗|么)[?？。]?$/u, '')
  }
  if (!text || text.length > 256 || /[\r\n「」『』“”"'‘’：:;；?？/\\]|然后|顺便|接着|同时|别|不要|取消|禁止|发送|输入|提交|删除|归档|保存|执行|为什么|如何|怎么/u.test(text)) return null
  const clean = text.trim().replace(/[。.!！]+$/u, '').replace(/[，,\s]*(?:一下|好吗|谢谢你?|吧|啊|呀)$/u, '').trim()
  // 同时核对主进程收到的原始口语，仍须匹配已安装目录中的唯一目的地。
  const browse = /^(?:(?:请你?|帮我|我想要?|我要|麻烦你?)[，,\s]*)*(?:(?:进|进入|去|打开)(资料库|记忆(?:库)?)看看|(?:让我)?看看(资料库|记忆)(?:里(?:面)?都?(?:存了|有)些什么)?)$/u.exec(clean)
  if (browse) return browse[1] || browse[2]
  if (commandNames.has(compact(clean))) return compact(clean)
  const match = zh.exec(clean) ?? en.exec(clean)
  const name = match && compact(match[1])
  return name && !commandNames.has(name) ? name : null
}

// Local aliases narrow an exact label lookup. Never select the first substring
// result, or execute action metadata supplied by a public document.
function lookup(index, name) {
  if (!name || isManualDestination(name)) return null
  const exact = term => navigationRoutes.filter(row =>
    [row.label, ...row.aliases].some(alias => compact(alias) === term))
  let routes = exact(name)
  if (!routes.length) routes = exact(withoutSurface(name))
  if (routes.length === 0) return undefined
  if (routes.length !== 1) return null
  const [route] = routes
  const hits = index.find(route.label).filter(row => row.label === route.label)
  return hits.length === 1 && hits[0].id === route.id && hits[0].page === route.path
    ? route.id : null
}

// The answer comes from a reviewed purpose row only. Questions never enter
// correction, search the user's records or dispatch the matching action.
async function describe(index, name) {
  // A read-only description is also available for manual-only pages and
  // guarded actions. Keep exact names (e.g. 项目页面) ahead of suffix aliases.
  const exact = term => index.find(term).filter(row => compact(row.label) === compact(term))
  let hits = exact(name)
  if (!hits.length && withoutSurface(name)) hits = exact(withoutSurface(name))
  if (hits.length > 1) return null
  const id = hits[0]?.id ?? lookup(index, compact(name))
  if (!id) return id
  const rows = await index.detail(id, owner => owner === id)
  const purpose = rows.find(row => row.kind === 'Capability' && row.id === id)?.purpose
  return purpose ? { purpose } : null
}

export function createOmniDiscovery(root) {
  const read = createCatalogReader(root)
  const load = createDiscovery(read)
  return {
    verify: () => verifyDiscovery(read),
    async resolve(utterance, verbatim) {
      const question = /^(?:请问|介绍一下)?([\p{L}\p{N} &-]{1,48}?)(?:有什么用|是做什么的|有什么功能|支持哪些范围)[?？。]?$/u.exec(utterance.trim())
      const name = destination(utterance)
      if (!name && !question) return
      if (!question && isManualDestination(name)) return null
      try {
        const index = await load()
        if (question) return await describe(index, question[1])
        const original = lookup(index, name)
        if (original !== undefined || !verbatim) return original
        const correction = index.correctNavigation(utterance, text => lookup(index, destination(text)))
        if (correction && correctable.has(correction.target)) return correction.target
      } catch {
        // No guessing from a broken catalog. The pre-existing, independently
        // authorized local command rules still work when no index is available.
        return undefined
      }
    },
  }
}

