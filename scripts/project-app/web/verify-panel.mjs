/** Optional isolated browser smoke. No Electron APIs, applications or model
 * providers are used. Set PLAYWRIGHT_PACKAGE to an installed Playwright module
 * and CHROMIUM_EXECUTABLE_PATH if using a preinstalled headless executable. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PACKAGE || 'playwright')
const output = await mkdtemp(join(tmpdir(), 'agentos-chat-panel-'))
const root = fileURLToPath(new URL('../../../', import.meta.url))
const sdk = join(output,'mock-sdk.js')
// Keep the original Chinese fixtures and screenshot paths. Repeat the entire
// matrix in English, including longer action labels and localized data.
const scenarios = {
  zh: {
    title:'研究助手',intro:'示例论文 · 模拟回复',heading:'来源预览如何影响信息核查效率？',excerpt:'核查时间从 50 秒降到 34 秒。',
    subject:'实验结果 · 表 2',question:'这个结论站得住吗？',draft:'未发的核查问题',letter:'长',
    answer:'核查用时从 50 秒降至 34 秒，降幅为 32%。这只能说明核查更快，不能说明判断更准确。',
    members:['数据研究员','方法审稿人'],lines:['表 2 的统计口径一致，核查速度提高。','缺少准确率指标。'],
    steps:['分配任务','核实数字','汇总意见'],detail:'查看执行过程',approved:'等待授权',completed:'已完成',
    use:'采用结果',open:'打开独立窗口',expand:'展开',collapse:'收起',file:'在独立窗口中添加附件',
    send:'发送',target:'追问对象',compose:'继续追问',followup:'能否说明判断更准确？',reply:'请提供准确率指标。',
    editing:'草稿仍在编辑',external:'独立窗口追加的公开结论。',stale:'选区或原文已变化',
    start:'开始执行',launch:'执行并打开对话',stop:'停止',retry:'重试',
  },
  en: {
    title:'Research assistant',intro:'Sample paper · Simulated replies',heading:'Do source previews speed up fact checking?',
    excerpt:'Verification time fell from 50 to 34 seconds.',subject:'Results · Table 2',question:'Does the evidence support this conclusion?',
    draft:'Unsent question about the sample size. ',letter:'x',
    answer:'Verification time fell by 32%, from 50 to 34 seconds. The result shows faster checks, but says nothing about accuracy.',
    members:['Data analyst','Methods reviewer'],lines:['Table 2 uses consistent units. The checks were faster.','Accuracy was not measured.'],
    steps:['Assign tasks','Check the figures','Summarize findings'],detail:'View progress',approved:'Awaiting approval',completed:'Completed',
    use:'Use result',open:'Open chat window',expand:'Expand',collapse:'Collapse',file:'Add an attachment in the chat window',
    send:'Send',target:'Send to',compose:'Ask a follow-up',followup:'Does this show better accuracy?',reply:'Please provide accuracy data.',
    editing:'Still editing this draft',external:'Follow-up result from the separate window.',stale:'The selection or text has changed',
    start:'Start',launch:'Run and open chat',stop:'Stop',retry:'Retry',
  },
}
await writeFile(sdk, `
export const locale=new URLSearchParams(location.search).get('locale')
export const words=${JSON.stringify(scenarios)}[locale]
export const permissions=['agent','group']
const subject={id:'paper',version:'1',label:words.subject}
const result={id:'one',text:words.answer,key:'check',kind:'group',
  threadId:'thread',status:'completed',sequence:5,createdAt:1,subject,
  events:[
    {sequence:1,at:1,status:'queued'}, {sequence:2,at:2000,status:'approving'},
    {sequence:3,at:3000,status:'running',progress:words.steps[0]}, {sequence:4,at:4000,status:'running',progress:words.steps[1]},
    {sequence:5,at:5000,status:'completed',progress:words.steps[2]}
  ],
  result:{members:[{id:'one',name:words.members[0]},{id:'two',name:words.members[1]}]},
  lines:words.lines.map((text,i)=>({speaker:words.members[i],text}))}
let current=result
window.historyCalls=0;window.commands=[]
window.externalReply=()=>{current={...result,followup:true,id:'in-window',key:'external',rootKey:'check',createdAt:3,text:words.external}}
window.loadKind=kind=>{current={...result,kind,id:kind,key:kind+'-demo',result:undefined,lines:[]}}
window.blank=()=>{current=undefined}
export const agent={
  async get(id){if(id!==current.id)throw Error('wrong run');return current},
  async list(){return current?[{...current,text:'summary'}]:[]},
  async history(){window.historyCalls++;throw Error('History was not granted')},
  async run(input){
    window.commands.push(['run',input.key])
    if (current || !input.key.startsWith('manual-')) throw Error('unexpected submit')
    return current={...input,id:input.key,threadId:'thread',status:'running',sequence:1,createdAt:4,text:''}
  },
  async cancel(id){
    if (id!==current.id) throw Error('wrong cancellation')
    window.commands.push(['cancel',id])
    return current={...current,status:'cancelled',sequence:2}
  },
  async retry(id,key,input){
    if (id!==current.id || !key || !input || input.key!==id) throw Error('wrong retry')
    window.commands.push(['retry',id])
    return current={...current,id:'after-retry',key,rootKey:id,status:'completed',createdAt:5,text:words.answer}
  },
  async open(id){window.opens.push(id);return {threadId:'thread'}},
  async followup(...args){window.messages.push(args);return current={...result,followup:true,rootKey:'check',createdAt:2,key:args[2],id:'next',text:words.reply}}
}
export const project={async get(){return {locale,permissions}}}
`)
for (const surface of ['native','web']) {
  const entry = `
    import {createRoot} from 'react-dom/client'
    import {useState} from 'react'
    import {ChatPanel} from './scripts/project-app/web/ui.jsx'
    import {agent,locale,permissions,words} from '@agentos/sdk'
    ${surface==='native' ? "import { renderProject } from './src/project-app/NativeTree'; import './src/theme/tokens.css'; import './src/project-app/ProjectAppHome.css'" : ''}
    window.opens=[];window.messages=[];window.used=[]
    const session={locale,permissions,request:(method,args)=>agent[method.split('.')[1]](...args),
      dispatch:(event,text)=>window.used.push(text)}
    function App(){
      const [mode,setMode]=useState('direct')
      const [version,setVersion]=useState('1')
      const [theme,setTheme]=useState('auto')
      const [preferred,setPreferred]=useState(390)
      const [kind,setKind]=useState('group')
      const [manualKey,setManualKey]=useState()
      window.newTask=mode=>{window.blank();setMode(mode);setKind('chat');setManualKey('manual-'+mode)}
      window.switchTo=kind=>{window.loadKind(kind);setKind(kind)}
      window.display = setMode; window.version=setVersion; window.appearance=setTheme; window.preferred=setPreferred
      const props={mode,input:{kind,key:manualKey ?? (kind==='group'?'check':kind+'-demo'),
          ...(kind==='group'?{candidates:['one','two']}:kind==='bot'?{botId:'one'}:{}),subject:{id:'paper',version},text:words.question},
        title:words.title,theme,...(preferred ? {width:preferred} : {})}
      const content=${surface==='native' ? "renderProject([{type:'ChatPanel',key:1,children:[],props:{...props,onResult:2}}],0,session).content" :
        "<ChatPanel {...props} onResult={text=>window.used.push(text)}/>"}
      return <div className="app" lang={locale}><div className="intro">{words.intro}</div><div className="work">
        <div className="paper"><b>{words.heading}</b><p>{words.excerpt}</p></div>
        {content}
      </div></div>
    }
    createRoot(document.querySelector('#root')).render(<App/>)
  `
  buildSync({
    absWorkingDir:root,stdin:{contents:entry,resolveDir:root,loader:'jsx'}, alias:{'@agentos/sdk':sdk},
    bundle:true,platform:'browser',jsx:'automatic',target:'chrome124',outfile:join(output,surface+'.js'),
    external:['../../integrations/intelligent-pages/kit'],define:{'process.env.NODE_ENV':'"production"'},
  })
  await writeFile(join(output,surface+'.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <link rel="stylesheet" href="${surface}.css">
    <style>
      *{box-sizing:border-box} body{margin:0;color-scheme:light dark;color:light-dark(#232323,#eee);
        background:light-dark(#f5f5f5,#191919);font:14px system-ui,sans-serif}
      #root{height:100dvh;overflow:auto}.app{padding:16px;max-width:1020px;margin:auto}
      .intro{font-size:12px;margin-bottom:12px}.paper{min-width:0;margin-bottom:16px}
      .paper b{font-size:20px;line-height:1.5}
      @media(min-width:800px){.work{display:grid;grid-template-columns:1fr auto;gap:20px}}
    </style>
    ${surface==='native'?'<section class="project-app-home">':''}
    <div id="root" class="${surface==='native'?'project-app-native':''}" data-content="controls"></div>
    ${surface==='native'?'</section>':''}
    <script src="${surface}.js"></script></html>`)
}
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH || undefined})
const summary=[]
async function verifyLocale(locale) {
  const folder=locale==='zh'?output:join(output,locale)
  await mkdir(folder,{recursive:true})
  const failures=[], results=[], interactions=[]
  const words=scenarios[locale]
  const draft=words.draft.repeat(35)
  try {
    for(const surface of ['native','web']) {
      const page=await browser.newPage()
      page.setDefaultTimeout(5000)
      const button=name=>page.getByRole('button',{name,exact:true})
      const composer=page.getByRole('textbox',{name:words.compose,exact:true})
      page.on('pageerror',error=>failures.push(String(error)))
      page.on('console',message=>{if(message.type()==='error')failures.push(message.text())})
      const url=pathToFileURL(join(output,surface+'.html'))
      url.searchParams.set('locale',locale)
      await page.goto(url.href)
      await button(words.use).waitFor()
      const roster = await page.locator('.app-chat-group').innerText()
      assert.ok(roster.includes(words.members.join(locale==='en'?', ':'、')), roster)
      await composer.fill(draft)
      for(const width of [1140,360]) for(const theme of ['light','dark']) {
        await page.setViewportSize({width,height:width===360?740:810})
        await page.emulateMedia({colorScheme:theme})
        for(const preferred of [390,0]) for(const mode of ['direct','sidebar','inline','floating','window']) {
          const name=[surface,width,theme,mode,preferred||'auto'].join('-')
          await page.evaluate(([mode,preferred])=>{window.preferred(preferred);window.display(mode)},[mode,preferred])
          const panel=page.locator('.app-chat[data-mode='+mode+']')
          await panel.waitFor({timeout:3000})
          // Many narrow layouts need the outer project to scroll. Check the
          // actual hit target of every key action, including below the fold.
          const required=[words.collapse,words.use,words.open,words.send]
          const info=await panel.evaluate((el,required)=>{
            const buttons=Array.from(el.querySelectorAll('button'))
            const labels=buttons.map(b=>b.getAttribute('aria-label')||b.textContent.trim())
            const unreachable=required.filter(label=>{
              const button=buttons[labels.indexOf(label)]
              if(!button || button.disabled)return true
              button.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})
              const rect=button.getBoundingClientRect()
              return !button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))
            })
            const box=el.getBoundingClientRect()
            const actions=Array.from(el.querySelectorAll('button,textarea,select'))
            const rects=actions.map(a=>a.getBoundingClientRect())
            const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
            const luminance=(...colors)=>{
              ctx.clearRect(0,0,1,1)
              for(const color of colors){ctx.fillStyle=color;ctx.fillRect(0,0,1,1)}
              const [r,g,b]=Array.from(ctx.getImageData(0,0,1,1).data,x=>x/255)
                .map(x=>x<=.04045 ? x/12.92 : ((x+.055)/1.055)**2.4)
              return .2126*r+.7152*g+.0722*b
            }
            const contrast=Math.min(...Array.from(el.querySelectorAll('button[data-primary]'),button=>{
              const style=getComputedStyle(button)
              const layers=[getComputedStyle(el).backgroundColor,style.backgroundColor]
              const bg=luminance(...layers)
              const fg=luminance(...layers,style.color)
              return (Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05)
            }))
            return {
              x:box.x,y:box.y,width:box.width,height:box.height,contrast,labels,unreachable,
              color:getComputedStyle(el).color,background:getComputedStyle(el).backgroundColor,
              inBounds:box.x>=0 && box.right<=innerWidth+.1 && rects.every(r=>r.x>=box.x-.1 && r.right<=box.right+.1),
              overflow:el.scrollWidth>el.clientWidth+1,
              scrollable:el.querySelector('textarea').scrollHeight>el.querySelector('textarea').clientHeight,
              clipped:rects.some(r=>!r.width || !r.height || r.height<22),
            }
          },required)
          assert.equal(await panel.getByRole('status').innerText(),words.completed)
          results.push({name,locale,...info})
          await page.screenshot({path:join(folder,name+'.png'),fullPage:true})
          if(info.width<300 || !info.inBounds || info.overflow || !info.scrollable || info.clipped ||
            info.contrast<4.5 || info.unreachable.length) failures.push({name,...info})
          assert.equal(await composer.inputValue(),draft)
        }
      }
      assert.deepEqual(await page.evaluate(()=>[window.opens,window.messages,window.used,window.commands,window.historyCalls]),[[],[],[],[],0])
      await page.evaluate(()=>window.display('floating'))
      if(surface==='native'){
        // The desktop has its own navigation and right-hand tool views outside
        // the project. Its projected controls must stay inside that rectangle.
        await page.setViewportSize({width:1080,height:860})
        const inset=await page.addStyleTag({content:'.project-app-home{margin:54px 320px 40px 220px;width:540px;height:700px}.paper{min-height:1200px}'})
        const bounds=await page.locator('.app-chat[data-mode=floating]').evaluate(el=>{
          const root=document.querySelector('#root')
          const card=el.getBoundingClientRect(), project=root.getBoundingClientRect()
          root.scrollTop=320
          return {inside:root.scrollTop>0 && card.top===el.getBoundingClientRect().top &&
              card.left>=project.left && card.right<=project.right && card.top>=project.top && card.bottom<=project.bottom,
            card:card.toJSON(),project:project.toJSON()}
        })
        if(!bounds.inside) failures.push({name:'native-floating-in-project',...bounds})
        await page.screenshot({path:join(folder,'native-inset.png')})
        await inset.evaluate(el=>el.remove())
        await page.setViewportSize({width:360,height:740})
      }
      await composer.focus()
      await page.keyboard.press('Escape')
      await button(words.expand).click({timeout:3000})
      assert.ok(await composer.evaluate(e=>e===document.activeElement))
      const attachment=button(words.file)
      assert.equal(await attachment.count(),0)
      const progress=page.getByText(words.detail,{exact:true})
      await progress.click()
      assert.equal(await page.locator('.app-chat-steps li').count(),5)
      assert.deepEqual(await page.locator('.app-chat-steps li > div').allTextContents(),words.steps)
      assert.equal(await page.locator('.app-chat-steps [data-state="approving"]').innerText(),words.approved)
      await page.screenshot({path:join(folder,surface+'-steps.png')})
      await progress.click()
      await button(words.open).click()
      assert.deepEqual(await page.evaluate(()=>window.opens),['one'])
      async function checkLimit(limit) {
        await composer.fill(words.letter.repeat(limit+1))
        assert.equal((await composer.inputValue()).length,limit+1)
        assert.ok(await button(words.send).isDisabled())
        assert.ok((await page.getByRole('alert').innerText()).includes(String(limit)))
        await page.screenshot({path:join(folder,surface+'-limit-'+limit+'.png')})
        await composer.fill(words.letter.repeat(limit))
        assert.ok(await button(words.send).isEnabled())
      }
      await checkLimit(6000)
      await button(words.use).click()
      assert.equal(await page.evaluate(()=>window.used.length),1)
      await page.evaluate(()=>window.version('2'))
      await page.getByRole('alert').waitFor({timeout:3000})
      assert.ok((await page.getByRole('alert').innerText()).includes(words.stale))
      assert.equal(await button(words.use).isDisabled(),true)
      await page.evaluate(()=>window.version('1'))
      await composer.fill(words.followup)
      await page.getByRole('combobox',{name:words.target,exact:true}).selectOption('two')
      await composer.press('Enter')
      assert.deepEqual(await page.evaluate(()=>window.messages),[])
      await button(words.send).click()
      await page.getByText(words.reply,{exact:true}).waitFor({timeout:3000})
      assert.deepEqual(await page.evaluate(()=>window.messages.map(m=>[m[0],m[3]])),[['one','two']])
      await composer.fill(words.editing)
      await page.evaluate(()=>{window.externalReply(); window.dispatchEvent(new Event('focus'))})
      await page.getByText(words.external,{exact:true}).waitFor({timeout:3000})
      assert.equal(await composer.inputValue(),words.editing)
      assert.ok(await composer.evaluate(e=>e===document.activeElement))
      await button(words.use).click()
      assert.deepEqual(await page.evaluate(()=>[window.messages.length,window.used.length,window.used.at(-1)]),[1,2,words.external])
      await page.evaluate(()=>window.switchTo('bot'))
      await page.getByRole('combobox').waitFor({state:'detached',timeout:3000})
      await checkLimit(8000)
      assert.equal(await attachment.count(),0)
      await page.evaluate(()=>window.switchTo('model'))
      await attachment.click({timeout:3000})
      assert.deepEqual(await page.evaluate(()=>window.opens),['one','model'])
      // Exercise the lifecycle controls using fresh explicit requests. The
      // independent-window SDK call is simulated and never launches Electron.
      await page.evaluate(()=>window.newTask('direct'))
      await button(words.start).click()
      await button(words.stop).click()
      await button(words.retry).click()
      await button(words.use).waitFor()
      await page.evaluate(()=>window.newTask('window'))
      await button(words.launch).click()
      await page.waitForFunction(()=>window.opens.includes('manual-window'))
      await button(words.stop).click()
      await button(words.retry).waitFor()
      const observed=await page.evaluate(()=>({
        commands:window.commands,opened:window.opens,historyCalls:window.historyCalls,
        messages:window.messages.length,adoptions:window.used.length,
      }))
      interactions.push({surface,locale,...observed})
      assert.deepEqual(observed,{
        commands:[['run','manual-direct'],['cancel','manual-direct'],['retry','manual-direct'],
          ['run','manual-window'],['cancel','manual-window']],
        opened:['one','model','manual-window'],historyCalls:0,messages:1,adoptions:2,
      })
      await page.close()
    }
    assert.equal(results.length,80)
    assert.deepEqual(failures,[])
  } catch (error) {
    failures.push(String(error))
  } finally {
    await writeFile(join(folder,'results.json'),JSON.stringify({locale,results,interactions,failures},null,2))
    summary.push({locale,folder,cases:results.length,interactions:interactions.length,failures})
  }
}
try {
  for (const locale of ['zh','en']) await verifyLocale(locale)
} finally {
  await browser.close()
  const report={output,cases:summary.reduce((sum,item)=>sum+item.cases,0),summary}
  await writeFile(join(output,'summary.json'),JSON.stringify(report,null,2))
  console.log(JSON.stringify(report))
}
assert.deepEqual(summary.flatMap(item=>item.failures),[])
