// node scripts/verify-project-app-live.mjs [--dry-run [codex]]
// node scripts/verify-project-app-live.mjs --live codex
// --live authorizes only the synthetic prompts below. Real CLI turns may incur charges.
// Optional --local-login lets only the selected CLI handle its normal signed-in session.
// The harness never opens a credential file or brings user projects or history into the test.
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { buildSync } from 'esbuild'
import { groupHarness } from './group-harness.mjs'

const providers = {
  'claude-code': ['ClaudeCodeBackendAdapter', 'sonnet'],
  codex: ['CodexBackendAdapter', 'gpt-5.6-luna'],
  'deepseek-harness': ['DeepSeekHarnessBackendAdapter', 'deepseek-flash'],
  antigravity: ['AntigravityBackendAdapter', 'gemini-4-neon-low'],
}
const [mode = '--dry-run', cli, ...extra] = process.argv.slice(2)
const live = mode === '--live'
const localLogin = live && extra.length === 1 && extra[0] === '--local-login'
if (localLogin) extra.pop()
if (extra.length || (!live && mode !== '--dry-run') || ((live || cli !== undefined) && !Object.hasOwn(providers, cli))) {
  console.error('Usage: node scripts/verify-project-app-live.mjs [--dry-run [CLI] | --live CLI [--local-login]]\nCLI: ' + Object.keys(providers).join(', '))
  process.exit(2)
}

function loadHost() {
  const sources = [
    ...Object.keys(providers).map(id => 'electron/agent-backends/' + id + '/adapter'),
    'electron/agent-backends/cli-env', 'electron/agent-backends/registry', 'electron/agent-backend-settings',
    'electron/collaboration/turn', 'electron/collaboration/service', 'electron/project-chat-broker',
    'electron/project-app/runs', 'electron/project-app/chat', 'electron/project-app/discussion',
    'src/model-pick', 'src/shared-models',
  ]
  const js = buildSync({
    stdin: { contents: sources.map(s => "export * from './" + s + "'").join('\n'), resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false, logLevel: 'error',
  }).outputFiles[0].text
  // Adapter diagnostics and session metadata are never part of the acceptance report.
  const mod = { exports: {} }
  const quiet = { log(){}, info(){}, warn(){}, error(){}, debug(){} }
  Function('require', 'module', 'exports', 'console', js)(createRequire(import.meta.url), mod, mod.exports, quiet)
  return mod.exports
}

const api = loadHost()
const profiles = [
  { id:'duration', name:'时长核算师', role:'复算时间变化', instructions:'用阿拉伯数字回答。单独询问节省的分钟数时，请写成 15 min 这样的格式。' },
  { id:'poetry', name:'诗歌翻译员', role:'翻译诗歌', instructions:'判断诗歌译文的韵律。' },
  { id:'evidence', name:'证据审稿员', role:'核查证据是否支持结论', instructions:'区分已知的时长和未经测量的准确率。' },
].map(p => ({...p,revision:1}))
const getBot = id => profiles.find(bot => bot.id === id)
const permissions = ['agent', 'group']
const skill = 'duration-check'

// A disposable home also isolates CLI caches and any newly created state. Keep only the
// chosen program's native authentication channel. Never inspect or copy credential values.
function isolate(root, id) {
  const auth = {
    'claude-code': ['CLAUDE_CODE_OAUTH_TOKEN'],
    codex: ['CODEX_API_KEY', 'OPENAI_API_KEY'],
    'deepseek-harness': ['DEEPSEEK_API_KEY'],
    antigravity: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  }
  const keep = new Set(['PATH','PATHEXT','SYSTEMROOT','WINDIR','COMSPEC','LANG','LC_ALL', ...auth[id]])
  for (const key of Object.keys(process.env)) if (!keep.has(key.toUpperCase())) delete process.env[key]
  const home = join(root, 'home')
  mkdirSync(home, { mode:0o700 })
  Object.assign(process.env, {
    HOME:home, USERPROFILE:home, TMP:home, TEMP:home, TMPDIR:home,
    LOCALAPPDATA:home, APPDATA:home, XDG_CONFIG_HOME:home, XDG_DATA_HOME:home, XDG_CACHE_HOME:home,
  })
  process.chdir(home)
}

class CheckFailure extends Error {}
function check(ok, reason) { if (!ok) throw new CheckFailure(reason) }

async function verify(id) {
  const [constructor, model] = providers[id]
  const report = {mode, cli:id, model, localLogin, requests:0, tokens:0, checks:[]}
  const binary = api.resolveCliExecutablePath(api.CLI_BACKEND_BINARY_NAMES[id])
  if (!binary.found) {
    report.status = 'not-installed'
    if (live) process.exitCode = 1
    return report
  }
  const config = { enabled:true, installed:true, executablePath:binary.path, models:[model], defaultModel:model, profile:'sdk', extraArgs:[] }
  const pick = id === 'claude-code' ? {providerId:api.CLAUDE_NATIVE,anthropicModel:model} : {backendId:id,providerId:id,anthropicModel:model}
  const settings = () => ({providers:[],activeProviderId:'',activeAnthropicModel:''})
  const backends = () => ({version:1, backends:{'claude-code':{enabled:false},[id]:config}})
  const valid = p => api.sameModelPick(p,pick) && !!api.validateModelPick(settings(), p, backends())
  let service, runs, approvals = 0, unexpected = 0
  const denied = () => { unexpected++; throw Error('Unexpected access') }
  let stage = 'setup'
  const active = new Set()
  const registry = new api.AgentBackendRegistry()
  const turn = async request => {
    if (!live || !valid(request.pick) || report.requests >= 12) denied()
    report.requests++
    const task = api.textTurn(registry, () => {}, request)
    active.add(task)
    try {
      const answer = await task
      check(Number.isSafeInteger(answer.tokens) && answer.tokens > 0, 'missing-usage')
      report.tokens += answer.tokens
      return answer
    } finally { active.delete(task) }
  }
  class Coordinator extends api.Collaboration {
    constructor(port) { super({...port, getBot, valid}); service = this }
  }
  class Broker extends api.ProjectChatBroker {
    constructor(port) {
      super({...port, runner:{...port.runner, submit:denied}, bots:{get:getBot,context:denied}})
    }
  }
  const cwd = process.cwd()
  const h = groupHarness({Collaboration:Coordinator, ProjectChatBroker:Broker}, pick, turn)
  const interrupt = () => runs?.dispose()
  try {
    const project = h.state().projects[0]
    const root = project.path = realpathSync(project.path)
    if (live) {
      if (localLogin) process.chdir(root)
      else isolate(root, id)
      process.once('SIGINT', interrupt)
      process.once('SIGTERM', interrupt)
    }
    const adapter = new api[constructor](id === 'claude-code' ? {
      appRoot:root, resolveTool:()=>config,
      resolveConfig:()=>({configSource:'settings', native:true, model, apiKey:'', baseUrl:'', authToken:'', supportsImages:true}),
      resolveAgentModeSettings:async()=>undefined, resolveWebSearchSettings:async()=>undefined,
    } : ()=>config)
    registry.register(adapter)
    check(registry.get(id)?.isEnabled() && valid(pick), 'adapter-unavailable')
    const dir = join(root,'.agents','skills',skill)
    mkdirSync(dir,{recursive:true,mode:0o700})
    writeFileSync(join(dir,'SKILL.md'), [
      '---','name: ' + skill,'description: 复算两次测量的差值','---',
      '计算 $1 减去 $2。只输出 CHECK- 后紧跟差值的十进制整数，例如三减一应输出 CHECK-2。',
    ].join('\n'),{flag:'wx',mode:0o600})
    const host = { projectId:project.id, broker:()=>h.broker, workspace:h.state, defaultPick:()=>pick }
    const chat = new api.AppChat({
      ...host, root, project:project.name, permissions, locale:'zh', settings, backends,
      bots:{list:()=>profiles,get:getBot}, allowedThreads:()=>runs.threads(), openThread:denied,
      preflight:p=>valid(p) && api.isExecutableFile(binary.path) ? undefined : 'unavailable', run:turn,
    })
    const group = new api.AppDiscussion({
      ...host, collaboration:()=>service, getBot, valid, turn, locale:()=> 'zh',
    })
    let expected
    runs = new api.AppRuns({
      directory:join(root,'runs'), permissions, changed(){}, check(){},
      read:denied, history:denied, pickThread:denied, open:denied,
      capabilities:()=>chat.capabilities(),
      run:(input,ctx)=>(input.kind === 'group' ? group : chat).run(input,ctx),
      confirm:async (title,detail)=>{
        const discussion = title === '允许本轮群聊？'
        check(expected && detail.includes(expected) && (discussion
          ? detail.includes('不使用工具或私聊记忆') && detail.includes('50000')
          : title === '允许应用发起这次任务？' && detail.includes('本次任务禁用工具。')), 'unexpected-scope')
        approvals++
        expected = undefined
        return live
      },
    })
    const caps = await runs.call('agent.capabilities',[])
    const selected = caps.models.find(m=>m.name===api.backendDisplayName(id)+' · '+model)
    check(selected && caps.threads.length === 0 && caps.skills.length===1 && caps.skills[0].command===skill &&
      caps.bots.length===3 && profiles.every(p=>caps.bots.some(b=>b.name===p.name && b.id===p.id)) &&
      caps.features.includes('group') && !caps.features.includes('tools') && !caps.features.includes('history'), 'wrong-capabilities')
    report.checks.push('capabilities')
    const rejected = request => request.then(()=>false,()=>true)
    check(await rejected(runs.call('agent.history',['main'])) &&
      await rejected(runs.call('agent.run',[{kind:'chat',key:'tools',text:'检查权限',tools:true}])) &&
      !unexpected && !report.requests && !approvals, 'permission-leak')
    report.checks.push('history-and-tools-denied')
    async function run(kind,text,route = {},parent) {
      stage = kind
      expected = text
      const before = approvals
      const initial = parent
        ? await runs.call('agent.followup',[parent.id,text,kind,route.targetId])
        : await runs.call('agent.run',[{kind,text,key:kind,...route}])
      const until = Date.now()+640000
      for (;;) {
        const snapshot = await runs.call('agent.get',[initial.id])
        if (['completed','partial','failed','interrupted','cancelled'].includes(snapshot.status)) {
          check(approvals === before+1, 'approval-missing')
          if (!live) {
            check(['failed','cancelled'].includes(snapshot.status) && !snapshot.threadId && !report.requests, 'denial-failed')
            report.checks.push('denied-'+kind)
          } else {
            check(snapshot.status === 'completed' && snapshot.text.trim(), 'run-'+snapshot.status)
          }
          return snapshot
        }
        check(Date.now()<until,'timeout')
        await delay(live ? 100 : 5)
      }
    }
    const direct = await run('model','时长从 50 分钟变为 34 分钟，相对原时长减少了百分之几？只输出阿拉伯数字和百分号。',{modelId:selected.id})
    if (live) {
      check(/^32\s*[%％]$/.test(direct.text.trim()) && !direct.threadId, 'incorrect-result')
      report.checks.push('model')
    }
    const applied = await run('skill','50 34',{skill})
    if (live) {
      check(applied.text.trim()==='CHECK-16' && !applied.threadId, 'skill-not-applied')
      report.checks.push('skill')
    }
    const bot = await run('bot','时长从 50 分钟变为 34 分钟。按你的惯用格式只回答节省的分钟数。',{botId:'duration'})
    if (live) {
      check(bot.threadId && /^16\s*min$/i.test(bot.text.trim()) && h.items(bot.threadId).some(m=>
        m.role==='assistant' && m.bot?.id==='duration' && m.content===bot.text), 'bot-not-attributed')
      report.checks.push('bot')
    }
    const priorTokens = report.tokens
    const discussion = await run('group','时长由 50 分钟降为 34 分钟，未测准确率。仅需两位互补专家分别核算相对降幅、核查能否推断准确率上升。请简洁给出结论和证据。',
      {candidates:caps.bots.map(b=>b.id),budget:50000})
    if (!live) {
      check(!runs.threads().length && approvals===4 && report.requests===0 && !unexpected,'unexpected-side-effect')
      report.status = 'offline-preflight-only'
      return report
    }
    const {members,candidates,outcome,usage} = discussion.result
    report.selected = members.length
    check(discussion.threadId && discussion.round && outcome==='done' && candidates.length===3 &&
      members.length===2 && new Set(members.map(m=>m.id)).size===2 &&
      members.every(m=>getBot(m.id)?.name===m.name && discussion.lines.some(l=>l.kind==='answer' && l.speaker===m.name && l.text.trim())), 'selection-or-answers')
    check(discussion.lines[0].kind==='plan' && discussion.lines.at(-1).kind==='summary' &&
      discussion.text===discussion.lines.at(-1).text && /32\s*[%％]/.test(discussion.text) &&
      usage.calls===report.requests-3 && usage.tokens===report.tokens-priorTokens && usage.tokens>0, 'summary-or-usage')
    report.members = members.map(m=>m.id)
    report.checks.push('three-to-two','public-summary')
    const before = report.requests
    const beforeTokens = report.tokens
    const target = members[0]
    const next = await run('followup','基于刚才的数据，节省了多少分钟？仅回答数字和单位。',{targetId:target.id},discussion)
    check(next.threadId===discussion.threadId && next.round && next.round!==discussion.round &&
      next.result.outcome==='done' && next.result.usage.calls===1 && report.requests===before+1 &&
      next.result.usage.tokens===report.tokens-beforeTokens &&
      next.lines.length===1 && next.lines[0].kind==='answer' && next.lines[0].speaker===target.name &&
      next.lines[0].text===next.text && /16\s*(?:分钟|min)/i.test(next.text), 'target-or-round')
    report.checks.push('named-followup')
    report.target = target.id
    check(!unexpected && approvals===5, 'unexpected-side-effect')
    report.status='passed'
  } catch (error) {
    report.status='failed'
    report.stage=stage
    report.reason=error instanceof CheckFailure ? error.message : 'host-or-provider-failure'
    process.exitCode=1
  } finally {
    runs?.dispose()
    await Promise.allSettled([...active])
    await registry.disposeAll()
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
    process.chdir(cwd)
    h.broker.dispose()
    h.close()
  }
  return report
}

for (const id of cli ? [cli] : Object.keys(providers)) console.log(JSON.stringify(await verify(id)))
