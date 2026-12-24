import React from 'react'
import jsx from 'react/jsx-runtime'
import { PROJECT_APP_METHODS } from '../../../src/project-app/contract.ts'
import { ui } from './ui.js'

// The compiler supplies CommonJS factories, not source strings. Resolve only modules
// from this application's snapshot. QuickJS never receives a host require function.
function resolveLocal(from, specifier) {
  if (!/^\.{1,2}\/[a-zA-Z0-9_./-]+$/.test(specifier)) throw new Error('不支持的应用导入 ' + specifier)
  const parts = from.split('/')
  parts.pop()
  for (const part of specifier.split('/')) {
    if (part === '..') {
      if (parts.length === 1) throw new Error('导入超出 client 目录')
      parts.pop()
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/').replace(/\.tsx?$/, '')
}

export function loadApp(modules, sdk) {
  const base = new Map([
    ['react', React], ['react/jsx-runtime', jsx], ['@agentos/ui', ui], ['@agentos/sdk', sdk],
  ])
  const cache = new Map()
  function load(name) {
    if (cache.has(name)) return cache.get(name).exports
    if (!Object.prototype.hasOwnProperty.call(modules, name) || typeof modules[name] !== 'function') {
      throw new Error('找不到应用模块 ' + name)
    }
    const module = { exports: {} }
    cache.set(name, module)
    const importer = specifier => {
      if (base.has(specifier)) return base.get(specifier)
      return load(resolveLocal(name, specifier))
    }
    const factory = modules[name]
    factory(importer, module, module.exports)
    return module.exports
  }
  const App = load('client/App').default
  if (!App) throw new Error('client/App.tsx 需要默认导出 React 组件')
  return App
}

export function createSDK(send) {
  let serial = 0
  const requests = new Map()
  const sdk = {}
  for (const method of Object.keys(PROJECT_APP_METHODS)) {
    const [service, name] = method.split('.')
    // 阅读和写作使用宿主的内置页面，不能从应用脚本访问它们的私有方法。
    if (service === 'reading' || service === 'writing') continue
    const group = sdk[service] ??= {}
    group[name] = (...args) => new Promise((resolve, reject) => {
      // JSON encodes undefined array items as null. A missing expected revision
      // or skill must remain omitted, while an explicit SQLite null is data.
      while (args.length && args[args.length - 1] === undefined) args.pop()
      const id = ++serial
      requests.set(id, { resolve, reject })
      try { send({ id, method, args }) }
      catch (error) { requests.delete(id); reject(error) }
    })
  }
  return {
    sdk,
    respond({ id, ok, value, message }) {
      const request = requests.get(id)
      if (!request) return
      requests.delete(id)
      if (ok === true) request.resolve(value)
      else request.reject(new Error(typeof message === 'string' ? message : '宿主请求失败'))
    },
  }
}
