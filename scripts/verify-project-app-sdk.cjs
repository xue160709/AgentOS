// Isolated real client → QuickJS Worker → native React → Electron → server/SQLite/task catalog smoke.
// Only this test's embedded, dependency-free backend can be approved. No model calls.
const fs = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { run } = require('./project-app/window.cjs')
assert.equal(process.platform, 'darwin')
assert.ok(!process.env.PROJECT_APP_REOPEN)
let root, db
const name = '本地读写验证'
const sql = (file, query) => execFileSync('/usr/bin/sqlite3', [file,query], {encoding:'utf8'}).trim()
const backend = `import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
export default async function handle(method: string, input: unknown) {
  if (method !== 'check' || input !== 'database') throw new Error('Unexpected call')
  writeFileSync(join(process.env.AGENTOS_DATA_DIR!, 'probe.txt'), 'ready')
  return { pid: process.pid, platform: process.platform, folders: JSON.parse(process.env.AGENTOS_FOLDERS!).length }
}`
const client = `import { useState } from 'react'
import { Button, Page, Stack, Text } from '@agentos/ui'
import { database, project, tasks, server } from '@agentos/sdk'

export default function App() {
  const [message, setMessage] = useState('等待检查')
  async function read() {
    const info = await project.get()
    const caps = await tasks.capabilities()
    const result = await server.call<{ pid:number; platform:string; folders:number }>('check', 'database')
    const rows = await database.query<{title:string}>(info.folders[0].id, 'items.sqlite','SELECT title FROM items')
    setMessage([info.name,info.locale,info.theme,caps.skills.map(item=>item.command).join(','),result.platform,
      result.pid,result.folders,rows[0].title].join(' | '))
  }
  async function save() {
    const info = await project.get()
    await database.updateCell(info.folders[0].id, 'items.sqlite','items',1,'title','核对完成','待核对')
    await read()
  }
  return <Page title="本地读写验证"><Stack>
    <Button onClick={()=>read().catch(e=>setMessage(String(e)))}>读取</Button>
    <Button onClick={()=>save().catch(e=>setMessage('未提交 '+String(e)))}>写入</Button>
    <Text>{message}</Text>
  </Stack></Page>
}`
run(async ({base,profile,write}) => {
  write(join(profile, 'desktop-preferences.json'),{locale:'zh'})
  root = join(fs.realpathSync.native(base),'demo')
  const src = join(root,'.agentos')
  for (const dir of [join(root,'.agents','skills','review-note'),join(src,'client'),join(src,'server')]) fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(join(root,'.agents','skills','review-note','SKILL.md'),'---\nname: review-note\ndescription: 本地测试\n---\n检查项目记录。')
  write(join(src,'agentos.json'), {api:1,id:'example.localprobe',version:'1.0.0',name,permissions:['sqlite.read','sqlite.write','tasks','node']})
  fs.writeFileSync(join(src,'server','index.ts'),backend)
  fs.writeFileSync(join(src,'client','App.tsx'),client)
  db=join(root,'items.sqlite')
  sql(db,"CREATE TABLE items(title TEXT); INSERT INTO items VALUES ('待核对');")
}, async ({main,create,allow,by,js,inPage,project,click,textClick,wait,expectPage,dialogs,decisions,workspace,profile,snap,step})=>{
  if(process.platform==='darwin') main.setVibrancy(null)
  main.setBackgroundColor('#f4f4f4')
  decisions.push(opts=>opts.message.includes('允许此版本') && opts.message.includes('完整 Node.js') && opts.detail.includes(root) && opts.detail.includes('其他目录') &&
    fs.readFileSync(join(root,'.agentos','server','index.ts'),'utf8')===backend)
  await create(name,[root],'import',root)
  await expectPage('等待检查',30000)
  await textClick('读取')
  await expectPage('待核对')
  const status = await inPage('document.body.innerText')
  step('Client result',status.slice(-175))
  const match = status.match(/zh \| light \| review-note \| darwin \| (\d+) \| 1 \| 待核对/)
  assert.ok(match)
  const pid=Number(match[1])
  assert.notEqual(pid,process.pid)
  const apps=join(profile,'..','home','.agentos','projects','project-apps')
  const data=join(apps,fs.readdirSync(apps)[0],'data')
  assert.equal(fs.readFileSync(join(data,'probe.txt'),'utf8'),'ready')
  await snap('01-node')
  decisions.push(()=>false)
  await textClick('写入')
  await expectPage('未提交')
  assert.equal(sql(db,'SELECT title FROM items'),'待核对')
  allow('修改这一个数据库字段',db)
  await textClick('写入')
  await expectPage('核对完成')
  assert.equal(sql(db,'SELECT title FROM items'),'核对完成')
  const backups=join(data,'db-backups')
  const names=fs.readdirSync(backups)
  assert.equal(names.length,1)
  assert.equal(sql(join(backups,names[0]),'SELECT title FROM items'),'待核对')
  await snap('02-database')
  await project(name,by('project-menu'))
  await click(by('project-settings-open'))
  await click('details[data-testid=project-actions] summary')
  await click(by('project-revoke'))
  await wait(()=>js('!!document.querySelector("[data-testid=project-settings] [role=status]")'),'revoke')
  await textClick('取消',js)
  await wait(()=>{try {process.kill(pid,0);return false} catch (e){return e.code==='ESRCH'}},'Node process terminated')
  assert.equal((await workspace()).threads.length,0)
  assert.deepEqual(dialogs.map(d=>d.allow), [true,false,true])
  step('Node roundtrip, task catalog, SQLite refusal, write, snapshot and revocation passed')
})
