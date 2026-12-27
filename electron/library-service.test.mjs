import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdir, mkdtemp, realpath, rm, writeFile, rename, symlink } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import test, { after } from 'node:test'

const root = await realpath(await mkdtemp(join(tmpdir(),'library-app-')))
after(()=>rm(root,{force:true,recursive:true}))
const built = join(root,'service.mjs')
await build({entryPoints:['electron/library/service.ts'],platform:'node',format:'esm',bundle:true,outfile:built})
const { LibraryService, validLibraryCaller } = await import(pathToFileURL(built))
async function fixture(t, draft) {
  const base = await mkdtemp(join(root,'case-'))
  const cwd = join(base,'project')
  const project = {id:'p', name:'Workshop', path:cwd, createdAt:123}
  await mkdir(cwd)
  const service = new LibraryService(join(base,'profile/library'),()=>[project,{...project,id:'unrelated'}],()=>{},draft)
  t.after(()=>service.close())
  const first = join(base,'公开.md'), second = join(base,'私有.txt')
  await writeFile(first,'# 笔记\n\n蓝鲸回访次数为七次。\n航线代号是琥珀海岸。')
  await writeFile(second,'蓝鲸回访次数为九十九次。\n只对本人可见')
  const {groups:[group]} = await service.edit({op:'saveGroup',group:{name:'考察',description:'海洋哺乳动物',access:'manual',projectIds:[]}})
  await service.edit({op:'add',paths:[first],groupIds:[group.id]})
  const data = await service.edit({op:'add',paths:[second],groupIds:[]})
  const update = (access,projectIds=[])=>service.edit({op:'saveGroup',group:{...group,access,projectIds}})
  const ask = (extra={})=>service.turn({projectId:'p',cwd,thread:'user',request:'x',backend:'codex',
    signal:new AbortController().signal,prompt:'蓝鲸回访次数和间隔是多少？',...extra})
  return {service,ask,first,group,update,project,cwd,pub:data.documents.find(x=>x.path===first),priv:data.documents.find(x=>x.path===second)}
}
test('manual only by default, permission by project identity, usable exact citations, no path or private excerpts',async t=>{
  const {service,ask,update,project,cwd,pub,priv} = await fixture(t)
  assert.equal(await ask(),undefined)
  await update('projects',['p'])
  assert.equal(await ask({projectId:'unrelated'}),undefined)
  const turn = await ask()
  assert.match(turn.context,/海洋哺乳动物/)
  assert.match(turn.context,/回访次数为七次/)
  assert.ok(turn.context.includes('#agentos-library/'+pub.id+'/'+pub.revision+'/L3'))
  assert.ok(!turn.context.includes(cwd) && !turn.context.includes(root))
  assert.doesNotMatch(turn.context,/私有|九十九次/)
  assert.equal(turn.sources.length,1)
  assert.ok(turn.sources[0].includes('#agentos-library/'+pub.id+'/'+pub.revision+'/L3'))
  const extra = await turn.dispatch({op:'read',id:pub.id,start:4,end:4})
  assert.match(extra.text,/琥珀海岸/)
  await assert.rejects(turn.dispatch({op:'read',id:priv.id}))
  assert.ok(!JSON.stringify(await turn.dispatch({op:'list'})).includes(priv.id))
  assert.equal(await ask({prompt:'不要使用资料库，蓝鲸回访次数？'}),undefined)
  await service.edit({op:'enable',enabled:false})
  await assert.rejects(turn.dispatch({op:'info',id:pub.id}))
  assert.equal(await ask(),undefined)
  await service.edit({op:'enable',enabled:true})
  await assert.rejects(turn.dispatch({op:'info',id:pub.id}))
  project.createdAt++
  assert.equal(await ask(),undefined)
})
test('explicit scope narrows lookup even when automatic search would include other documents',async t=>{
  const {ask,service,update,priv,pub,group} = await fixture(t)
  await update('all')
  const turn = await ask({refs:[{kind:'document',id:priv.id}]})
  assert.match(turn.context,/只对本人可见/)
  assert.doesNotMatch(turn.context,/琥珀海岸|海洋哺乳动物/)
  await assert.rejects(turn.dispatch({op:'info',id:pub.id}))
  turn.close()
  await assert.rejects(turn.dispatch({op:'list'}))
  await service.edit({op:'enable',enabled:false})
  const manual = await ask({refs:[{kind:'group',id:group.id}],prompt:'请总结'})
  assert.match(manual.context,/琥珀海岸/)
  manual.close()
  await assert.rejects(ask({refs:[{kind:'document',id:'missing'}]}))
})
test('file changes invalidate live reads, after refresh UI shows latest version and search finds new text',async t=>{
  const {service,ask,update,pub,first} = await fixture(t)
  await update('all')
  const turn = await ask()
  await writeFile(first,'更新了，一共五十次。')
  await assert.rejects(turn.dispatch({op:'read',id:pub.id}))
  await service.snapshot(true)
  const preview = await service.preview({documentId:pub.id,revision:pub.revision})
  assert.notEqual(preview.revision,pub.revision)
  assert.match(preview.text,/五十次/)
  assert.equal((await service.search('五十次'))[0].documentId,pub.id)
  assert.equal((await service.search('琥珀海岸')).length,0)
  await rename(first,first+'.bak')
  await symlink(first+'.bak',first)
  await assert.rejects(service.preview({documentId:pub.id}))
})
test('cancellation, changed project root, unavailable file and empty selection fail closed',async t=>{
  const {service,ask,update,cwd,priv,project} = await fixture(t)
  await update('all')
  const ctrl = new AbortController()
  const turn = await ask({signal:ctrl.signal})
  ctrl.abort()
  await assert.rejects(turn.dispatch({op:'list'}))
  await assert.rejects(ask({cwd:root}))
  project.path = root
  await assert.rejects(ask({cwd}))
  assert.equal((await service.mentions('p','',[{kind:'document',id:priv.id}])).length,1)
  await assert.rejects(service.edit({op:'saveGroup',group:{name:'X',description:'',access:'projects',projectIds:['gone']}}))
})
test('only the registered top frame on the trusted renderer route may administer links',()=>{
  const entry = 'file:///demo/app/index.html'
  const frame = {url:entry+'#library'}
  const sender = {mainFrame:frame}
  const win = {webContents:sender,isDestroyed:()=>false}
  assert.equal(validLibraryCaller(win,entry,{sender,senderFrame:frame}),true)
  assert.equal(validLibraryCaller(win,entry,{sender,senderFrame:{...frame}}),false)
  assert.equal(validLibraryCaller(win,entry,{sender:{...sender},senderFrame:frame}),false)
  frame.url='file:///demo/not-app/index.html'
  assert.equal(validLibraryCaller(win,entry,{sender,senderFrame:frame}),false)
})
test('a manual group skips unreadable documents, covers each selection and discloses sampling',async t=>{
  const {service,ask,group,first}=await fixture(t)
  const base = join(first,'..')
  const a = join(base,'000.txt'), b = join(base,'002.txt'), c = join(base,'003.txt')
  await writeFile(a,'\0')
  await writeFile(b,'这份资料也可阅读。')
  await writeFile(c,'第二个组的资料。')
  const groups = (await service.edit({op:'saveGroup',group:{name:'第二组',description:'',access:'manual',projectIds:[]}})).groups
  await service.edit({op:'add',paths:[a,b],groupIds:[group.id]})
  await service.edit({op:'add',paths:[c],groupIds:[groups[1].id]})
  const turn = await ask({refs:groups.map(g=>({kind:'group',id:g.id})),prompt:'请总结这些文件'})
  assert.match(turn.context,/航线代号/)
  assert.match(turn.context,/也可阅读/)
  assert.match(turn.context,/第二个组/)
  assert.match(turn.context,/节选.*3.*4/)
  turn.close()
})
test('automatic lookup does not share a document on a generic word alone',async t=>{
  const {ask,update,first,service} = await fixture(t)
  await writeFile(first,'团队出游费用问题')
  await update('all')
  await service.snapshot(true)
  const turn = await ask({prompt:'帮我分析这个错误，代码里面有什么问题？'})
  assert.deepEqual(turn.sources,[])
  assert.doesNotMatch(turn.context,/出游费用/)
  assert.equal((await service.search('问题')).length,1)
})
test('a specific title within a question retrieves its opening passage when the title is absent from the body',async t=>{
  const {ask,service,group,update,first} = await fixture(t)
  const overview = join(first,'..','冬季考察清单.md')
  await writeFile(overview,'船舱应有三盒止晕药。')
  await service.edit({op:'add',paths:[overview],groupIds:[group.id]})
  await update('all')
  const turn = await ask({prompt:'帮我总结一下冬季考察清单吧'})
  assert.match(turn.context,/三盒止晕药/)
  assert.doesNotMatch(turn.context,/琥珀海岸/)
  turn.close()
})
test('description drafting discloses only reviewed names within the group and never saves itself',async t=>{
  const calls = []
  const {service,group,pub,priv} = await fixture(t, async names=>{
    calls.push(names)
    return '  回访记录。  '
  })
  await assert.rejects(service.describe('a',group.id,[priv.id]))
  await assert.rejects(service.describe('b',group.id,[pub.id,pub.id]))
  await assert.rejects(service.describe('c',group.id,Array.from({length:13},(_,i)=>String(i))))
  assert.equal(await service.describe('d',group.id,[pub.id]),'回访记录。')
  assert.deepEqual(calls,[['公开.md']])
  assert.equal((await service.snapshot()).groups[0].description,group.description)
})
test('cancelled drafts and stale results after a scope change cannot overwrite a description',async t=>{
  let start, finish
  const {service,group,pub,update} = await fixture(t, async (_names,signal)=>{
    start(signal)
    return new Promise(resolve=>{finish=resolve})
  })
  for (const id of ['cancel','edit']) {
    const running = new Promise(resolve=>{start=resolve})
    const pending = service.describe(id,group.id,[pub.id])
    const signal = await running
    service.cancelDescription('unrelated')
    assert.equal(signal.aborted,false)
    if (id==='cancel') service.cancelDescription(id)
    else await update('all')
    assert.equal(signal.aborted,true)
    finish('已过期的简介。')
    await assert.rejects(pending)
    assert.equal((await service.snapshot()).groups[0].description,group.description)
  }
})

test('image bytes are separate from prompts, searchable by name and bound to this turn', async t => {
  const {service,ask,group,update,cwd}=await fixture(t)
  const file=join(cwd,'蓝鲸照片.gif')
  const data='R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
  await writeFile(file,Buffer.from(data,'base64'))
  const {documents}=await service.edit({op:'add',paths:[file],groupIds:[group.id]})
  const {id}=documents.find(d=>d.path===file)
  const refs=[{kind:'document',id}]
  const options={supportsImages:true,prompt:'请解释蓝鲸照片.gif'}
  assert.equal((await service.preview({documentId:id})).image,'data:image/gif;base64,'+data)
  assert.equal((await service.search('照片'))[0].documentId,id)
  assert.equal(await ask(options),undefined)
  await assert.rejects(ask({refs}),/library-image-unavailable/)
  const manual=await ask({...options,refs})
  assert.equal(manual.images[0].url,'data:image/gif;base64,'+data)
  assert.ok(!manual.context.includes(data) && !manual.context.includes(cwd))
  assert.match(manual.sources[0],/\/image\)$/)
  assert.equal((await manual.dispatch({op:'info',id})).attached,true)
  await assert.rejects(manual.dispatch({op:'read',id}))
  await update('projects',['p'])
  await assert.rejects(manual.dispatch({op:'info',id}))
  assert.equal((await ask({...options,prompt:'蓝鲸照片'})).images.length,0)
  assert.equal((await ask({...options,prompt:'蓝鲸照片.gifx'})).images.length,0)
  const auto=await ask(options)
  assert.equal(auto.images[0].id,id)
  assert.equal((await ask({...options,supportsImages:false})).images.length,0)
  assert.equal(await ask({...options,prompt:'不要查资料库，蓝鲸照片.gif'}),undefined)
})

test('AC-WX-09 · global WeChat library access excludes manual and project-only groups, rechecks revocation',async t=>{
  const {service,update}=await fixture(t)
  const query=()=>service.sharedTurn('蓝鲸回访次数',new AbortController().signal)
  assert.equal(await query(),undefined)
  await update('projects',['p'])
  assert.equal(await query(),undefined)
  await update('all')
  const session=await query()
  const list=await session.dispatch({op:'list'})
  assert.equal(list.count,1)
  assert.match(session.context,/七次/)
  assert.doesNotMatch(JSON.stringify([session.context,list]),/九十九次|私有/)
  await update('manual')
  await assert.rejects(session.dispatch({op:'list'}))
  session.close()
})
