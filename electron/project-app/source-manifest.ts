import { validNavigation } from '../../src/project-app/navigation'
import { APP_CAPABILITIES, type AppManifest } from '../../src/project-app/contract'
import type { ServicePlan } from '../../src/project-app/extensions'

const classic = new Set(['files.read', 'files.write', 'sqlite.read', 'sqlite.write', 'tasks', 'node', 'reading', 'writing'])
const control = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/
const restricted = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const serviceFields = new Set(['id', 'kind', 'entry', 'args', 'url', 'port', 'health', 'requirements'])
const manifestFields = new Set(['id', 'name', 'version', 'api', 'mode', 'permissions', 'origins', 'services', 'installScripts', 'navigation', 'replaces'])

/** V2 路径在各平台使用同一组规则，避免还原到大小写不敏感或有设备名的文件系统时改变含义。 */
export function validSourceName(name: string) {
  return /^[\p{L}\p{N}_@-][\p{L}\p{M}\p{N}_@. -]{0,159}$/u.test(name) && !/[. ]$/.test(name) && !restricted.test(name)
}

function serviceFile(value: unknown, extension: string) {
  return typeof value === 'string' && value.endsWith(extension) && value.length <= 512 && value.split('/').every(validSourceName)
}

function localPath(value: unknown) {
  return typeof value === 'string' && value.startsWith('/') && value.length <= 512 &&
    !value.includes('//') && !/[?#\\]/.test(value) && !control.test(value)
}

function validateService(plan: ServicePlan) {
  const invalid = () => new Error('服务声明无效，请检查服务标识、入口、参数及本机地址')
  if (!plan || typeof plan !== 'object' || Array.isArray(plan) || Object.keys(plan).some(k => !serviceFields.has(k)) ||
    typeof plan.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(plan.id) || !validSourceName(plan.id) ||
    (plan.health !== undefined && !localPath(plan.health))) throw invalid()
  if (plan.kind === 'http') {
    // 只允许显式本机 HTTP，禁用短写 IP、协议相对路径、凭据和隐含重定向目标。
    if (typeof plan.url !== 'string' || plan.url.length > 1024 || plan.entry !== undefined ||
      plan.args !== undefined || plan.port !== undefined || plan.requirements !== undefined) throw invalid()
    const url = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):([1-9]\d{0,4})(\/.*)?$/.exec(plan.url)
    if (!url || Number(url[1]) === 80 || Number(url[1]) > 65535 || !localPath(url[2] ?? '/')) throw invalid()
    return
  }
  if (plan.url !== undefined ||
    (plan.args !== undefined && (!Array.isArray(plan.args) || plan.args.length > 64 ||
      plan.args.some(arg => typeof arg !== 'string' || arg.length > 2048 || control.test(arg)))) ||
    (plan.port !== undefined && (!Number.isInteger(plan.port) || plan.port < 1024 || plan.port > 65535)) ||
    (plan.health !== undefined && plan.port === undefined)) throw invalid()
  if (plan.kind === 'python') {
    if (!serviceFile(plan.entry, '.py') || (plan.requirements !== undefined && !serviceFile(plan.requirements, '.txt'))) throw invalid()
  } else if (plan.kind !== 'cli' || typeof plan.entry !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.+-]{0,127}$/.test(plan.entry) ||
    restricted.test(plan.entry) || plan.entry.endsWith('.') || plan.requirements !== undefined) throw invalid()
}

function webOrigin(value: unknown) {
  if (typeof value !== 'string' || value.length > 512) return false
  try {
    const parsed = new URL(value)
    // 这些来源还会组合成 CSP，只接受标准化的主机和端口。
    return parsed.protocol === 'https:' && parsed.origin === value &&
      /^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/.test(parsed.hostname)
  } catch { return false }
}

export function checkManifest(text: string): AppManifest {
  let value: AppManifest
  try { value = JSON.parse(text) }
  catch { throw new Error('agentos.json 不是有效的 JSON') }
  const valid = (s: unknown, re: RegExp) => typeof s === 'string' && re.test(s)
  if (!value || !valid(value.id, /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/) ||
    !valid(value.name, /^[^\x00-\x1f\u202a-\u202e\u2066-\u2069]{1,100}$/) || !value.name.trim() ||
    !valid(value.version, /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[\w.-]{1,30})?$/) ||
    (value.api !== 1 && value.api !== 2) || !Array.isArray(value.permissions) || new Set(value.permissions).size !== value.permissions.length ||
    !value.permissions.every(p => APP_CAPABILITIES.includes(p))) {
    throw new Error('agentos.json 不兼容，请检查 id、name、version、api 和 permissions')
  }
  if (value.navigation !== undefined && !validNavigation(value.navigation)) throw new Error('二级菜单格式无效，请检查菜单标识、名称和图标')
  if (value.replaces !== undefined && (!value.replaces || typeof value.replaces !== 'object' || Array.isArray(value.replaces) ||
    Object.entries(value.replaces).some(([key,item]) => !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(key) ||
      typeof item !== 'string' || (item && !value.navigation?.some(n=>n.id===item))))) throw Error('页面迁移声明无效')
  const { id, name, version, permissions, mode, services, origins, installScripts } = value
  if (value.api === 1) {
    // 历史版本按旧字段投影，不让过去被忽略的扩展字段或权限获得新含义。
    if (permissions.some(p => !classic.has(p))) throw new Error('agentos.json 不兼容，新增权限需要 api: 2')
    return { id, name, version, permissions, api: 1, ...(value.navigation && { navigation: value.navigation }) }
  }
  if (!['web','native'].includes(mode ?? '') || Object.keys(value).some(field => !manifestFields.has(field)) ||
    (installScripts !== undefined && typeof installScripts !== 'boolean')) {
    throw new Error('agentos.json 不兼容，api: 2 需要明确 mode 为 native 或 web，并使用受支持字段')
  }
  if (permissions.some(p => ['history','tools','group','services'].includes(p)) && !permissions.includes('agent')) {
    throw new Error('history、tools、group 和 services 权限需要同时声明 agent')
  }
  if (mode === 'web' && (permissions.includes('reading') || permissions.includes('writing'))) {
    throw new Error('阅读与写作权限仅可用于原生页面')
  }
  if (origins !== undefined && (!Array.isArray(origins) || origins.length > 32 || new Set(origins).size !== origins.length ||
    !origins.every(webOrigin) || (origins.length && mode !== 'web'))) {
    throw new Error('origins 仅允许 Web 页面明确列出不重复的 HTTPS 来源，不含路径或通配符')
  }
  if (services !== undefined && (!Array.isArray(services) || services.length > 16)) throw new Error('服务清单应为不超过 16 项的数组')
  if (permissions.includes('services') !== Boolean(services?.length)) throw new Error('请同时声明 services 权限和服务清单')
  const ids = new Set<string>()
  for (const service of services ?? []) {
    validateService(service)
    const key = service.id.toLowerCase()
    if (ids.has(key)) throw new Error('服务标识重复')
    ids.add(key)
  }
  return value
}
