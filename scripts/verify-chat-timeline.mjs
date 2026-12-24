// Offline by default. Pass --live followed by backend IDs to observe real adapter updates in Electron.
import electron from 'electron'
import { build } from 'esbuild'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { fork, spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const live=process.argv[2]==='--live'
const supported=['antigravity','claude-code','codex','deepseek-harness']
const ids=live?process.argv.slice(3):[]
const records=live?[]:process.argv.slice(2).map(file=>JSON.parse(readFileSync(file,'utf8')))
if(live) assert.ok(ids.length && ids.every(id=>supported.includes(id)) && ids.length===new Set(ids).size,'Choose one or more distinct backends')
else assert.deepEqual(records.map(r=>r.report.id).sort(),supported)
const out=resolve(process.env.CHAT_TEST_EVIDENCE || 'test-results/chat-timeline')
mkdirSync(out,{recursive:true})
const dir=mkdtempSync(join(tmpdir(),'agentos-chat-ui-'))
try {
  await build({entryPoints:['scripts/chat-timeline.fixture.jsx'],bundle:true,jsx:'automatic',outfile:join(dir,'ui.js'),
    define:{'import.meta.env':'{"DEV":true}','process.env.NODE_ENV':'"development"'},
    loader:{'.svg':'dataurl','.png':'dataurl','.woff2':'dataurl','.woff':'dataurl','.ttf':'dataurl'}})
  writeFileSync(join(dir,'index.html'),'<meta charset="utf-8"><link rel="stylesheet" href="ui.css"><div id="app"></div><script src="ui.js"></script>')
  writeFileSync(join(dir,'data.json'),JSON.stringify(records),{mode:0o600})
  writeFileSync(join(dir,'main.cjs'),`
    const {app,BrowserWindow,session,nativeTheme}=require('electron')
    const fs=require('node:fs'),path=require('node:path')
    const records=require('./data.json'),out=${JSON.stringify(out)}
    const results=[]
    app.disableHardwareAcceleration()
    app.whenReady().then(async()=>{
      session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}))
      const create=()=>new BrowserWindow({width:1160,height:820,show:false,webPreferences:{backgroundThrottling:false,contextIsolation:true,sandbox:true}})
      const ids=${JSON.stringify(ids)}
      if(ids.length){
        const windows=new Map(),queue=new Map(),latest=new Map()
        for(const id of ids){
          const w=create()
          windows.set(id,w)
          await w.loadFile('index.html')
        }
        process.on('message',message=>{
          if(message.end) {
            Promise.all(queue.values()).then(()=>{
              const results=ids.map(id=>latest.get(id))
              fs.writeFileSync(path.join(out,'live-'+ids.join('-')+'.json'),JSON.stringify(results,null,2))
              if(!results.every(x=>x?.open && x.terminal && x.parent && x.tool && x.child && x.thinking && x.childTool)) {
                throw Error('Live assertions failed '+JSON.stringify(results))
              }
              console.log(JSON.stringify(results))
              process.send({ok:true},()=>app.quit())
            }).catch(e=>{console.error(e.message);app.exit(1)})
            return
          }
          const {id}=message, w=windows.get(id)
          if(!w)return
          const pending=queue.get(id) || Promise.resolve()
          queue.set(id,pending.then(async()=>{
            const frame=await w.webContents.executeJavaScript('window.observeStream('+JSON.stringify(message)+')')
            latest.set(id,frame)
          }).catch(e=>{console.error(id,e.message);app.exit(1)}))
        })
        process.send({ready:true})
        return
      }
      const w=create()
      const wc=w.webContents
      const errors=[]
      wc.on('console-message',(_,level,message)=>{if(level>=3)errors.push(message.slice(0,160))})
      for(const [width,theme,locale] of [[1160,'light','zh'],[375,'dark','en']]){
        nativeTheme.themeSource=theme
        w.setContentSize(width,780)
        for(const record of records){
          for(const view of ['items','restored','project']){
            await w.loadFile('index.html')
            console.log('Checking',width,record.report.id,view)
            try {
              const result=await wc.executeJavaScript('window.verify('+JSON.stringify(record)+','+JSON.stringify(view)+','+JSON.stringify(locale)+')')
              results.push(result)
              if(view==='items') fs.writeFileSync(path.join(out,record.report.id+'-'+width+'.png'),(await wc.capturePage()).toPNG())
            } catch(e) {
              fs.writeFileSync(path.join(out,'failure.png'),(await wc.capturePage()).toPNG())
              throw e
            }
          }
        }
        if(!await wc.executeJavaScript('window.verifyEdges()'))throw Error('edge validation')
      }
      if(errors.length) throw Error(errors.join('\\n'))
      fs.writeFileSync(path.join(out,'checks.json'),JSON.stringify({reports:records.map(x=>x.report),results,edges:true},null,2))
      process.send({ok:true},()=>app.quit())
    }).catch(e=>{console.error(e.message);app.exit(1)})
  `)
  const proc=spawn(electron,['--user-data-dir='+join(dir,'profile'),join(dir,'main.cjs')],{cwd:dir,stdio:['ignore','inherit','inherit','ipc']})
  let passed=false, child, completed=false
  proc.on('message',m=>{
    if(m.ok) passed=true
    if(!m.ready || !live || child) return
    child=fork('scripts/verify-chat-protocols.mjs',['--live',...ids])
    child.on('message',frame=>{ if(proc.connected) proc.send(frame) })
    child.once('exit',code=>{
      completed=code===0
      if(proc.connected) proc.send({end:true})
    })
  })
  const timer=setTimeout(()=>{child?.kill();proc.kill('SIGKILL')},live?240000:120000)
  const code=await new Promise((ok,fail)=>{proc.once('exit',ok);proc.once('error',fail)})
  clearTimeout(timer)
  if(child?.exitCode===null)child.kill()
  assert.ok(passed && code===0 && (!live || completed),'No success receipt from Electron or the CLI')
  console.log(live?'PASS: rendered live adapter events in Electron':'PASS: four backends × three views × two sizes, switching, grouping, errors and focus')
} finally { rmSync(dir,{recursive:true,force:true}) }
