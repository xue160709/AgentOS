// QuickJS entry. The only host channel is a data message, never a UI object.
import { createSDK, loadApp } from './modules.js'
import { mount } from './renderer.js'

const transmit = globalThis.send
let failed = false
let started = false
let dispatch
function fail(error) {
  if (failed) return
  failed = true
  let message = '项目应用运行失败'
  try { message = String(error || message).slice(0, 500) } catch {}
  transmit({ failed: message })
}
function send(message) {
  if (!failed) transmit(message)
}
const { sdk, respond } = createSDK(send)

globalThis.deliver = message => {
  if (failed || !message) return
  try {
    if (Number.isSafeInteger(message.event)) dispatch?.(message)
    else respond(message)
  } catch (error) { fail(error) }
}
globalThis.startProjectApp = modules => {
  if (started) return
  started = true
  try { dispatch = mount(loadApp(modules, sdk), send, fail) }
  catch (error) { fail(error) }
}
