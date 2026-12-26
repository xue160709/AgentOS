// 这里与 QuickJS 共享方法表，但浏览器只能通过当前视图的专用源与宿主通信。
import { PROJECT_APP_METHODS } from '../../../src/project-app/contract'

function group(name) {
  const api = {}
  for (const method of Object.keys(PROJECT_APP_METHODS)) {
    const [service, op] = method.split('.')
    if (service !== name) continue
    api[op] = async (...args) => {
      while (args.length && args[args.length - 1] === undefined) args.pop()
      const response = await fetch('/sdk', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, args }), credentials: 'omit', redirect: 'error',
      })
      const reply = await response.json()
      if (!response.ok || reply.ok !== true) throw new Error(reply.message || '无法完成应用请求')
      return reply.value
    }
  }
  return Object.freeze(api)
}

export const pages = group('pages')
export const project = group('project')
export const storage = group('storage')
export const files = group('files')
export const database = group('database')
export const tasks = group('tasks')
export const server = group('server')
export const agent = group('agent')
