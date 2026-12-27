// Explicit opt-in only. This is a live CLI integration test and consumes Neon quota.
// The regular builds and test suite never execute this file.
const fs = require('node:fs')
const { join, resolve, isAbsolute } = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
assert.ok(process.argv.includes('--neon') && process.env.PROJECT_APP_NEON_DIR, 'live test not requested')
const { run } = require('./project-app/window.cjs')
const root = resolve(process.env.PROJECT_APP_NEON_DIR)
const agy = process.env.AGY_CLI
assert.ok(agy && isAbsolute(agy) && fs.statSync(agy).isFile())
const tests = [
  { name:'阳台植物浇水', field:'植物名称', action:'添加植物', sample:'薄荷', follow:'已浇水', goal:'记录植物、距下次浇水还有几天和浇水历史。允许选择间隔，点已浇水更新记录。' },
  { name:'厨房库存', field:'食材名称', action:'入库', sample:'山药', follow:'取用', goal:'记录食材数量、存放区域和快用完的食材。默认入库数量至少 2，取用一次扣掉 1 份。' },
  { name:'读书摘录卡片', field:'摘录内容', action:'收藏摘录', sample:'从脚边的小路开始。', follow:'标为重点', goal:'输入一句摘录、选填书名，收藏、标为重点、从所有摘录中筛出重点。' },
]
const variant = 'gemini-4-neon-high'
const ids = (process.env.PROJECT_APP_CASES || '0,1,2').split(',').map(Number)
assert.ok(ids.length && ids.length <= tests.length && ids.every(i=>tests[i]))
const result = []
const query = profile => JSON.parse(execFileSync('/usr/bin/sqlite3', ['-readonly','-json',join(profile,'..','home','.agentos','sessions','chat-workspace.sqlite'),
  'SELECT owner_project_id AS projectId, project_app_id AS appId, model, model_pick_json AS pick, message_count AS messages, session_id IS NOT NULL AS hasSession FROM runtime_development_threads ORDER BY created_at'],{encoding:'utf8'}) || '[]')
run(async ({ profile, write }) => {
  if (!fs.existsSync(root)) fs.mkdirSync(root, { mode:0o700 })
  if (fs.realpathSync.native(root)!==root) throw new Error('Please use a canonical test root')
  write(join(profile,'desktop-preferences.json'), { locale:'zh',chatPermissionMode:'acceptEdits' })
  write(join(profile,'agent-backend-settings.json'), { version:1, backends:{
    'claude-code':{enabled:false},codex:{enabled:false},'deepseek-harness':{enabled:false},
    antigravity:{ enabled:true, executablePath:agy, models:[variant], defaultModel:variant,
      extraArgs:['--sandbox','--disable-telemetry','--include-default-customizations=false'] },
  } })
}, async env => {
  const { js, inPage, by, wait, click, fill, textClick, pause, snap, expectPage, create, workspace, develop, allow,
    profile, output, write, step, nativeTheme, project } = env
  for (const index of ids) {
    const item = tests[index]
    const name = item.name
    const dir = join(root, name)
    const src = join(dir,'.agentos')
    const entry = join(src,'client','App.tsx')
    const interact = async record => {
      step('Checking page',name)
      const originalCount = (await workspace()).threads.filter(t=>t.projectId===record.stored.projectId).length
      await expectPage(item.action,32000)
      await snap(String(index+1)+'-empty')
      const input = 'input[aria-label="'+item.field+'"]'
      await fill(input,item.sample,inPage)
      await textClick(item.action)
      await expectPage(item.sample)
      await snap(String(index+1)+'-before')
      const before = await inPage('document.body.innerText')
      await textClick(item.follow)
      await wait(async()=>await inPage('document.body.innerText')!==before,'visible change')
      await pause(450)
      await snap(String(index+1)+'-final')
      const after = await inPage('document.body.innerText')
      step('Page result',after.slice(0,350))
      await project(name,by('project-new-chat'))
      await wait(()=>js('!!document.querySelector("#chat-input")&&!document.querySelector(".project-app-home")'),'chat')
      await project(name)
      await expectPage(item.sample)
      assert.equal((await workspace()).threads.filter(t=>t.projectId===record.stored.projectId).length,originalCount+1)
      await snap(String(index+1)+'-restored')
      record.rendered=true
      record.click=true
      record.restored=true
      write(join(output,'neon.json'),result)
    }
    if (process.env.PROJECT_APP_REOPEN) {
      const restored = (await workspace()).projects.find(p => p.path===dir && p.space?.home?.enabled)
      if (restored) {
        const manifest = JSON.parse(fs.readFileSync(join(src,'agentos.json')))
        assert.deepEqual(manifest.permissions,[])
        assert.ok(!fs.existsSync(join(src,'server')))
        const stored = query(profile).find(r=>r.appId===manifest.id)
        assert.match(stored.model,/neon/i)
        assert.equal(stored.projectId,restored.id)
        const record = { name,dir,stored,size:fs.statSync(entry).size,existing:true }
        result.push(record)
        await project(name)
        await wait(()=>inPage('!!document.querySelector("main")'),'previous release')
        if (process.env.PROJECT_APP_EXISTING_READY==='1') {
          await interact(record)
          continue
        }
        await project(name,by('project-menu'))
        await click(by('project-settings-open'))
        await click('details[data-testid=project-actions] summary')
        allow('允许此版本',src)
        await click(by('project-update'))
        await wait(()=>js('!!document.querySelector("[data-testid=project-settings] [role=status]")'),'update from selected source')
        await textClick('取消',js)
        await interact(record)
        continue
      }
    }
    const existing = fs.existsSync(join(src,'agentos.json'))
    const folder = () => {
      // A native picker can create a new folder. Limit this fixture to a fresh child only.
      if (!existing) fs.mkdirSync(dir,{ mode:0o700 })
      assert.equal(fs.realpathSync.native(dir),dir)
      return dir
    }
    const partial = existing && !fs.readFileSync(entry,'utf8').includes('在项目菜单中选择')
    if (partial) allow('允许此版本',src)
    nativeTheme.themeSource = 'light'
    step('Starting',name)
    await create(name,[folder],'create',undefined,String(index+1)+'-create')
    await wait(() => !!develop(), 'opening app builder')
    const editor = develop()
    const act = code => js(code,editor)
    const ss = tag => snap(String(index+1)+'-'+tag,editor)
    await wait(()=>act('!!document.querySelector("#chat-input") && !document.querySelector("#chat-input").disabled'), 'editor input')
    const viewModel = () => act('document.querySelector("#composer-model-trigger")?.innerText')
    try {
      await wait(async()=>/neon/i.test(await viewModel()),'Neon selected',12000)
      await pause(250)
      const model = await viewModel()
      step('UI model',model)
      const context = await act('window.runtimeChat.getAgentContext()')
      assert.equal(context.ok,true)
      assert.deepEqual(context.value.skills.map(s=>s.command),['agentos-app-builder'])
      const request = [
        '请直接用文件编辑工具开发这个 AgentOS 项目应用，只改当前目录的 client/App.tsx。请控制在 100 至 170 行左右，不额外扩展功能。主题为「'+name+'」，首屏 Page 标题就是「'+name+'」。',
        item.goal,
        '按你的想法设计一个简洁实用的中文页面。首屏直接展示一个 label 为「'+item.field+'」的 Input 和文字为「'+item.action+'」的按钮，只填该项即可成功。新增后这条记录要一直可见，并有文字为「'+item.follow+'」的按钮，点击后必须在页面显示状态改变。',
        '用 @agentos/sdk 的 storage 保存状态，重新打开恢复。默认无数据。支持加载、错误与重试。仅用 @agentos/ui、@agentos/sdk 和 React，严格按宿主提供的类型。不要自定义 HTML 样式或申请任何权限。',
        '工作目录就是应用源码根。不要安装、启动、运行终端、联网或访问其他目录，直接改好这个文件并简短回复。',
        partial ? '请修复当前版本。宿主诊断为 '+ String(process.env.PROJECT_APP_DIAGNOSTIC||'请检查类型、交互和声明') : '',
      ].filter(Boolean).join('\n')
      await fill('#chat-input',request,act)
      await ss('prompt')
      assert.ok(/neon/i.test(await viewModel()))
      const initial = fs.readFileSync(entry,'utf8')
      await click('#btn-send',act)
      let last = '', finished = false
      let stats
      const start = Date.now()
      for (let tick=0;Date.now()-start<600000;tick++) {
        const state = await act(`window.runtimeChat.getSnapshot().then(r=>{
          if(!r.ok)return {error:r.error.code}
          const t=r.value.threads.at(-1),run=r.value.runs.at(-1)
          return {phase:run?.phase,model:t?.chatState.model,pick:t?.chatState.modelPick,
            count:t?.chatState.items.length,prompts:r.value.pendingPrompts.length,error:run?.error?.message}
        })`)
        const label = JSON.stringify(state)
        if (last !== label) { step('Run',label.slice(0,510)); last=label }
        if (state.prompts) {
          const info = await act('document.querySelector("#agent-permission-title")?.parentElement?.parentElement?.innerText || ""')
          if (info) {
            const safe = /(?:App\.tsx|agentos\.d\.ts|agentos\.json)/.test(info) && !/(?:终端|命令|shell|execute|terminal|\.\.\/|https?:\/\/)/i.test(info)
              && info.includes(src + '/')
            step('Interactive approval',safe,info.slice(0,145))
            if (!safe) throw new Error('Unrecognized tool request, stopped for review')
            await click('.agent-input-actions .btn-primary',act)
          }
        }
        if (state.phase==='failed'||state.phase==='cancelled') throw new Error('Neon failed '+String(state.error||''))
        if (state.phase==='succeeded') { stats=state;finished=true;break }
        if (tick>18 && !state.phase && !state.count) throw new Error('no submitted thread')
        await pause(800)
      }
      assert.ok(finished, 'CLI timeout')
      await ss('completed')
      const final = fs.readFileSync(entry,'utf8')
      assert.ok(final!==initial && final.includes(item.field),'Neon did not write the requested implementation')
      const manifest = JSON.parse(fs.readFileSync(join(src,'agentos.json')))
      assert.deepEqual(manifest.permissions,[])
      assert.ok(!fs.existsSync(join(src,'server')))
      const stored = query(profile).find(r=>r.appId===manifest.id)
      step('Saved model',stored)
      assert.equal(JSON.parse(stored.pick).backendId,'antigravity')
      assert.match(stored.model,/neon/i)
      assert.equal(stored.hasSession,1)
      const record = { name,dir,model,stats,stored,seconds:Math.round((Date.now()-start)/1000),size:Buffer.byteLength(final) }
      result.push(record)
      write(join(output,'neon.json'),result)
      allow('允许此版本',src)
      // Schedule the click after executeJavaScript returns to avoid waiting on a destroyed WebContents.
      await wait(()=>act('!!document.querySelector("[data-testid=project-app-finish]:enabled")'),'ready to publish')
      await act('setTimeout(()=>document.querySelector("[data-testid=project-app-finish]").click(),10); true')
      await wait(()=>editor.isDestroyed() || !editor.isVisible(),'finish')
      await interact(record)
    } catch (error) {
      if (!editor.isDestroyed()) {
        await ss('issue')
        step('Editor', (await act('document.body.innerText')).slice(-1100))
      }
      throw error
    }
  }
})
