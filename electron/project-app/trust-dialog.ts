import { BrowserWindow, screen } from 'electron'

export type TrustReview = {
  name: string
  detail: string
  permissions: string[]
  node: boolean
  warning: string
  approvals: string[]
  dependencies: string
}

// 仅加载宿主静态模板。项目名称、路径、依赖和服务参数一律作为纯文本插入。
const page = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>AgentOS · 项目应用授权</title>
<style>
:root{color-scheme:light dark;font:14px/1.55 system-ui;color:CanvasText;background:Canvas}
body{margin:0;height:100vh;display:grid;grid-template-rows:auto minmax(0,1fr) auto}
header,footer{padding:14px 22px}
h1{font-size:18px;margin:0 0 4px}
#name{overflow-wrap:anywhere;max-height:3.1em;overflow:auto}
main{overflow:auto;overflow-wrap:anywhere;padding:0 22px 12px;white-space:pre-wrap}
#warning:not(:empty){padding:12px;background:#efaa211f;border-radius:10px;margin-bottom:12px;font-weight:500}
section{margin:12px 0;padding-bottom:10px;border-bottom:1px solid #8883}
strong{font-size:15px}
small{display:block;opacity:.75;margin-top:5px}
label,details{display:block;margin-top:6px;font-size:13px}
summary{opacity:.8}
#next{margin-right:auto;padding:4px;background:none;text-decoration:underline;font-size:13px}
input{margin:0 8px 0 0;vertical-align:middle}
summary,label,button{cursor:pointer}
.list{font:12px/1.7 ui-monospace,monospace;margin-top:8px}
footer{display:flex;justify-content:flex-end;gap:10px;border-top:1px solid #8884}
button{border:0;border-radius:9px;padding:7px 18px;background:#8882;color:inherit;font:500 14px system-ui}
#allow{background:CanvasText;color:Canvas}
button:disabled{opacity:.4;cursor:default}
button:hover{filter:brightness(.85)}
</style>
<header><h1></h1><div id="name"></div></header>
<main tabindex="0"><div id="warning"></div><div id="items"></div></main>
<footer><button id="next" hidden></button><button id="cancel">取消</button><button id="allow" disabled></button></footer>`

export async function reviewTrust(parent: BrowserWindow, message: string, reviews: TrustReview[], zh: boolean) {
  const area = screen.getDisplayMatching(parent.getBounds()).workArea
  const modal = new BrowserWindow({
    parent, modal: true, show: false, autoHideMenuBar: true, minimizable: false, fullscreenable: false,
    width: Math.min(560, area.width), height: Math.min(540, area.height - 80, parent.getContentBounds().height),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  const contents = modal.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => event.preventDefault())
  const cancel = () => { if (!modal.isDestroyed()) modal.destroy() }
  parent.once('closed', cancel)
  try {
    const closed = new Promise<boolean>(resolve => {
      modal.once('closed', () => resolve(false))
      contents.once('render-process-gone', cancel)
    })
    await modal.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page))
    const data = JSON.stringify({ reviews, message, zh })
    const decision = contents.executeJavaScript(`new Promise(resolve => {
      const data = ${data}
      const get = selector => document.querySelector(selector)
      get('h1').textContent = data.message
      const node = data.reviews.find(r => r.node)
      get('#name').textContent = '仅授权下列版本，打开时才运行。代码或目录变化后会重新询问。'
      get('#warning').textContent = node?.warning || ''
      const allow = get('#allow')
      const checks = []
      const next = get('#next')
      next.onclick = () => {
        const box = checks.find(c => !c.checked)
        box?.scrollIntoView({ block:'center' })
        box?.focus()
      }
      function update() {
        const count = checks.filter(c => !c.checked).length
        allow.disabled = count > 0
        next.hidden = !count
        next.textContent = data.zh ? '待确认 ' + count + ' 项' : count + ' pending'
      }
      function add(parent, tag, text = '') {
        const el = document.createElement(tag)
        el.textContent = text
        parent.append(el)
        return el
      }
      for (const item of data.reviews) {
        const section = add(get('#items'), 'section')
        add(section, 'strong', item.name)
        add(section, 'small', item.permissions.join(' · ') || '仅访问项目目录和应用存储')
        for (const text of item.approvals) {
          const label = add(section, 'label')
          const box = add(label, 'input')
          box.type = 'checkbox'
          label.append(text)
          checks.push(box)
          box.onchange = update
        }
        const info = add(section, 'details')
        add(info, 'summary', item.dependencies ? '来源、目录与依赖明细' : '来源与目录')
        add(info, 'div', item.detail)
        if (item.dependencies) add(info, 'div', item.dependencies).className = 'list'
      }
      update()
      allow.textContent = data.zh ? '信任所列应用' : 'Trust listed apps'
      allow.onclick = () => resolve(checks.every(c => c.checked))
      get('#cancel').textContent = data.zh ? '取消' : 'Cancel'
      get('#cancel').onclick = () => resolve(false)
      get('#cancel').focus()
      onkeydown = e => { if (e.key === 'Escape') resolve(false) }
    })`)
    modal.show()
    return (await Promise.race([closed, decision])) === true
  } catch {
    return false
  } finally {
    parent.removeListener('closed', cancel)
    cancel()
  }
}
