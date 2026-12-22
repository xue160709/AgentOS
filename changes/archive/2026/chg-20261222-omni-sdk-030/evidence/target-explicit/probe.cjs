// Auxiliary AC-OMNI3-005 / 006 check. Run from the fixed candidate, with VOICE_TEST_OUTPUT set.
// Use only the original runner's setup, teardown and window helpers. No candidate files are changed.
// Every external boundary remains the original synthetic adapter, including the disabled network.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const runner = path.resolve('scripts/verify-voice-window.cjs')
const src = fs.readFileSync(runner, 'utf8')
const partition = (start, end) => {
  const i = src.indexOf(start), j = end ? src.indexOf(end, i) : src.length
  assert(i >= 0 && j > i)
  return src.slice(i, j)
}
assert.equal(path.resolve(process.env.VOICE_TEST_OUTPUT), __dirname)
const helper = partition('/**', 'async function verifyProjectChat()')
const init = partition('async function run() {', '  if (originChecks) return verifyVoiceOrigin()')
const close = partition('const watchdog = setTimeout')
async function checkTargets() {
  const observations=[]
  const originalSettings = settings.read()
  const skill = skills.find(item=>item.title==='日报')
  const originalCommand = skill.command
  const initialThreadCount = workspace.threads.length
  const status = async () => {
    resolveFixture = undefined
    return (await sent('现在用的是哪个模型', 'command')).message
  }
  assert.match(await status(), /MiniMax-M2/)
  for(const route of ['local','bridge']){
    for(const target of ['model','skill']){
      const isModel=target==='model', isBridge=route==='bridge'
      const before=prompts.length
      const text=isBridge ? (isModel ? '下一次请求请让 MiniMax-M3 模型来回答' : '请让日报技能帮我生成今天的总结') : isModel ? '切换到 MiniMax-M3' : '运行日报技能'
      resolveFixture=isBridge ? isModel ? injected('model.switch','page',{modelName:'MiniMax-M3'}) : injected('skill.run','page',{skillName:'日报'}) : undefined
      const pending=await sent(text,'command')
      assert.equal(pending.status,'needs_confirmation')
      assert.match(pending.message, isModel ? /项目甲.*MiniMax \/ MiniMax-M3/ : /项目甲.*技能「日报」/)
      assert.doesNotMatch(pending.message,/provider-a|test\.invalid|changed\.invalid|report1|\/fixture\/|fixture-secret/)
      assert.equal(prompts.length-before,isBridge ? 1:0)
      assert.equal(chat.length,0)
      assert.equal(workspace.threads.length,initialThreadCount)
      if (isModel){
        const changed=settings.read()
        changed.providers[0].baseUrl='https://changed.invalid'
        settings.save(changed)
        assert.match(settings.getSnapshot().settings.providers[0].baseUrl,/changed\.invalid/)
      } else skill.command='changed-report'
      await capture(voice,route+'-'+target+'-before')
      const result=await respond(confirm)
      await capture(voice,route+'-'+target+'-after')
      const observed={route,target,changedField:isModel?'baseUrl':'command',preview:pending.message,
        decision:result.status,message:result.message,modelRequests:prompts.length-before,chatAttempts:chat.length,
        threadCountDelta:workspace.threads.length-initialThreadCount}
      observations.push(observed)
      fs.writeFileSync(path.join(out,'observations.json'),JSON.stringify(observations,null,2))
      assert.equal(result.status,'failed')
      assert.match(result.message,/目标已变化|已过期/)
      assert.equal(prompts.length-before,isBridge?1:0)
      assert.equal(chat.length,0)
      assert.equal(workspace.threads.length,initialThreadCount)
      if (isModel) settings.save(originalSettings)
      else skill.command=originalCommand
      assert.match(await status(), /MiniMax-M2/)
      pass(route+' '+target+' same display name but changed destination blocks approval')
    }
  }
  for(const target of ['model','skill']){
    const isModel=target==='model', before=prompts.length
    resolveFixture=isModel ? injected('model.switch','page',{modelName:'MiniMax-M3'}) : injected('skill.run','page',{skillName:'日报'})
    const pending=await sent((isModel ? '下一次请求请让 MiniMax-M3 模型来回答' : '请让日报技能帮我生成今天的总结'),'command')
    assert.equal(pending.status,'needs_confirmation')
    assert.equal(prompts.length,before+1)
    assert.equal(chat.length,0)
    const result=await respond(confirm)
    assert.equal(result.status,'success')
    assert.equal(gate.respond({id:pending.id,action:'confirm'}),false)
    assert.equal(prompts.length,before+1)
    if(isModel){
      assert.match(await status(),/MiniMax-M3/)
    }else{
      await until(()=>chat.length===1,'single approved skill invocation')
      assert.equal(chat[0].text,'/report1')
      assert.equal(chat[0].attachments.length,0)
    }
    pass('bridge '+target+' unchanged exact target commits once')
  }
  assert.doesNotMatch(JSON.stringify(prompts),/provider-a|test\.invalid|changed\.invalid|report1|\/fixture\/|fixture-secret/)
  assert.deepEqual(failures,[])
}
const code=[helper,init,'  await checkTargets()\n}',checkTargets.toString(),close].join('\n')
Function('require','__dirname',code)(createRequire(runner),path.dirname(runner))
