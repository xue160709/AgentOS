const assert=require('node:assert/strict')
const fs=require('node:fs'),{join,isAbsolute}=require('node:path')
module.exports=async ({id,control,audit,home,fixtureProject,record,checkpoint,open,leave,category,shown,visible,ready,pointer,until,text,evaluate,pause,wc,entry,cat})=>{
  const cta='[data-testid="project-list-empty"] button.btn-primary'
  const route='#settings/'+id
  const expected=join(home,fixtureProject)
  assert.ok(isAbsolute(expected)&&expected.includes('/CodeX-UI-Template/'))
  const marker=join(expected,'虚拟项目标记.txt')
  const disk=()=>{
    const state=join(home,'.agentos','sessions','chat-workspace.json')
    if(!fs.existsSync(state))return {projects:[],active:null}
    const workspace=JSON.parse(fs.readFileSync(state,'utf8'))
    return {projects:(workspace.projects||[]).map(p=>({name:p.name,path:p.path,id:p.id})),active:workspace.activeProjectId}
  }
  const projectRow=()=>disk().projects.find(p=>p.path===expected&&p.name===fixtureProject)
  const inSettings=async ()=>{
    assert.equal(await evaluate(()=>location.hash),route)
    assert.equal(await evaluate(s=>document.querySelector(s)?.getAttribute('aria-current'),cat(id)),'page')
  }
  const named=async ()=>{
    const lede=await text('.app-main .settings-lede')
    return lede.includes(fixtureProject)&& (id==='mcp'?lede.includes('哪些项目能使用'):lede.includes('仅用于'))
  }
  const snapshot=async label=>{
    const selected=projectRow()
    assert.ok(selected?.id&&selected.id!=='project-codex-ui-template')
    assert.equal(selected.id,disk().active)
    assert.equal(disk().projects.length,1)
    assert.equal(fs.readFileSync(marker,'utf8'),'独立验收 '+fixtureProject)
    await inSettings();assert.ok(await named())
    assert.equal(await shown(cta),false)
    record(label+'-disk',{...disk(),markerUnchanged:true})
    await checkpoint(label)
    return selected.id
  }
  assert.equal(audit.picker.length,0)
  await inSettings()
  assert.ok(await visible(cta))
  assert.equal(disk().projects.length,0)
  record('empty-on-disk',disk())
  control.picker='cancel'
  await pointer(cta)
  await until(()=>audit.picker.length===1,'directory dialog opened for cancellation')
  assert.ok(audit.picker[0].directory&&audit.picker[0].canceled&&audit.picker[0].request==='cancel')
  await pause(450);await inSettings()
  assert.ok(await visible(cta))
  assert.equal(disk().projects.length,0)
  assert.ok(!(await text('.app-main')).includes(fixtureProject))
  record('cancelled-picker',{picker:audit.picker[0],...disk()})
  await checkpoint('05-picker-cancel')
  control.picker='choose'
  await pointer(cta)
  await until(()=>audit.picker.length===2,'directory dialog accepted')
  assert.equal(audit.picker[1].selected,expected)
  assert.ok(audit.picker[1].directory&&!audit.picker[1].canceled)
  record('picked-absolute-directory',audit.picker[1])
  await until(named,'project name in same settings page',32000)
  await until(projectRow,'project on disk',32000)
  const projectId=await snapshot('05-added')
  await leave()
  await until(async()=>(await text()).includes(fixtureProject),'project listed on home')
  await checkpoint('05-back-in-app')
  await open();await category(id)
  await until(named,'project survives returning to settings')
  assert.equal(await snapshot('05-reopened'),projectId)
  await leave()
  const reloaded=new Promise(resolve=>wc.once('did-finish-load',resolve))
  wc.reload();await reloaded;await ready(entry)
  await until(async()=>(await text()).includes(fixtureProject),'project after renderer reload')
  await open();await category(id)
  await until(named,'project scope restored after reloading renderer')
  assert.equal(await snapshot('05-after-reload'),projectId)
  assert.equal(audit.picker.length,2)
}
