// Exercise the production Transcript with incremental message snapshots in Chrome.
import { build } from 'esbuild'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const dir = await mkdtemp(join(tmpdir(), 'agentos-chat-ui-'))
const chrome = process.env.CHROME_BIN || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome')
const contents = `
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { I18nProvider } from './src/i18n/i18n'
import { Transcript } from './src/components/chat/Transcript'
import { ChatHtmlFallback } from './src/components/chat/GenerativeWidget'
import { GENERATIVE_UI_SYSTEM_PROMPT as prompt } from './electron/generative-ui-prompt'
import './src/theme/tokens.css'
import './src/styles/buttons.css'
import './src/styles/chat-message.css'
// Pin the media query to the requested palette even on dark-mode macOS.
const theme = location.hash.slice(1)
for (const sheet of document.styleSheets) {
  for (const rule of sheet.cssRules) {
    if (rule instanceof CSSMediaRule && rule.conditionText.includes('prefers-color-scheme: dark'))
      rule.media.mediaText = theme === 'dark' ? 'all' : 'not all'
  }
}
document.querySelector('main').style.width = theme === 'light' ? '354px' : '720px'

const root = createRoot(document.querySelector('main'))
const tick = String.fromCharCode(96).repeat(3)
const example = prompt.slice(prompt.indexOf(tick),prompt.lastIndexOf(tick)+3)
const draw = (content, streaming=false, allow=true, readOnly=false) => flushSync(() =>
  root.render(<I18nProvider><ChatHtmlFallback.Provider value={allow}>
    <Transcript readOnly={readOnly} items={[{id:'answer',type:'message',role:'assistant',content,status:streaming?'streaming':'done'}]}/>
  </ChatHtmlFallback.Provider></I18nProvider>))
const expect = (ok, reason) => { if(!ok) throw Error(reason) }
const first = selector => document.querySelector(selector)
try {
  draw(example.slice(0,example.indexOf('{"type":"metric"')),true)
  const input = first('input')
  expect(input, 'streaming input missing')
  input.focus()
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'8')
  input.dispatchEvent(new Event('input',{bubbles:true}))
  draw(example + '\\n' + example)
  expect(input === first('input') && input.value === '8' && document.activeElement === input,'state or focus lost')
  expect(first('output').textContent.includes('30') && document.querySelectorAll('output')[1].textContent.includes('60'),'wrong calculation or cross-block state')
  flushSync(() => first('.aui button').click())
  expect(input.value === '4','reset failed')
  const rows = [
    {type:'number',id:'price',label:'Price',min:0,max:100,value:12},
    {type:'toggle',id:'extra',label:'Extra'},
    {type:'select',id:'tier',label:'Tier',options:['Free','Standard']},
    {type:'metric',label:'Total',value:['+','extra',['*','price','tier']]},
    {type:'line',label:'History',labels:['A','B'],values:[-1,'price']},
    {type:'table',columns:['A','B'],rows:[['first',1]]}
  ]
  draw([tick+'agent-ui',...rows.map(v => JSON.stringify(v)),tick].join('\\n'))
  flushSync(() => first('input[type=checkbox]').click())
  first('select').value='1'
  first('select').dispatchEvent(new Event('change',{bubbles:true}))
  flushSync(() => {})
  expect(first('output').textContent==='13' && first('polyline') && first('td'), 'extra controls')
  const html = [tick+'chat-html', JSON.stringify({title:'diagram',missing:'diagram',html:'<svg><circle r="4"/></svg><img src="bad" onerror="bad()"><a href="bad">a</a>'}),tick].join('\\n')
  draw(html,false,false)
  expect(!first('iframe') && first('details'), 'HTML outside chat')
  draw(html,false,true,true)
  expect(!first('iframe'), 'HTML in read-only history')
  draw(html)
  const frame = first('iframe')
  expect(frame && frame.getAttribute('sandbox') === '' && frame.srcdoc.includes('default-src') && frame.srcdoc.includes('<circle') && !/script>|<img|href=|onerror=/.test(frame.srcdoc),'HTML isolation')
  draw([tick+'show-widget','{"widget_code":"<script>bad()</script>"}',tick].join('\\n'))
  expect(!first('iframe') && first('details pre'),'legacy script path')
  draw(example.replace('Shared cost','聚餐费用').replace('People','用餐人数').replace('Per person','人均费用').replace('Costs','费用对比').replace('Total','合计').replace('Per person','人均').replace(' USD',' 元'))
  expect(first('.aui').scrollWidth <= first('.aui').clientWidth + 1, 'overflow')
  expect(first('.aui').getBoundingClientRect().right <= (theme==='light'?372:850), 'card outside viewport')
  expect(getComputedStyle(document.documentElement).colorScheme.includes(theme), 'incorrect theme')
  document.title = 'PASS'
} catch (error) {document.title = 'FAIL ' + error.message}
`
await build({ jsx:'automatic', stdin: {contents, resolveDir:process.cwd(), loader:'tsx'}, outfile:join(dir,'app.js'), bundle:true,
  define:{'process.env.NODE_ENV':'"production"'},format:'esm',loader:{'.woff':'empty','.woff2':'empty','.ttf':'empty'} })
await writeFile(join(dir,'index.html'), '<!doctype html><meta charset="utf-8"><title>loading</title><link rel="stylesheet" href="app.css"><style>body{font:14px system-ui;margin:18px;color:var(--color-token-foreground);background:var(--color-token-main-surface-primary)}main{max-width:720px;margin:0}</style><main></main><script type="module" src="app.js"></script>')
for (const [width,theme] of [[390,'light'],[850,'dark']]) {
  const file = join(dir,theme+'.png')
  const out = execFileSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--user-data-dir='+join(dir,theme),'--allow-file-access-from-files','--window-size='+width+',560','--screenshot='+file,
    ...(theme==='dark'?['--force-dark-mode']:[]),'--dump-dom',pathToFileURL(join(dir,'index.html')).href+'#'+theme],
    {encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']})
  console.log(file)
  assert.equal(out.match(/<title>(.*?)<\/title>/)?.[1],'PASS')
}
