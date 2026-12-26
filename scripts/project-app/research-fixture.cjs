// This offline ACP process is the only replacement for a provider. Keep no prompts,
// transcripts or profile data in the receipt; record only synthetic scenario markers.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, delimiter, resolve } = require('node:path')
const { register } = require('node:module')
const { pathToFileURL } = require('node:url')
const { app, shell } = require('electron')
const markers = {
  question: '仅凭这组数据能判断准确率提高吗？',
  check: '核查用时从 50 秒降至 34 秒，降幅为 32%。',
  follow: '准确率缺少数据，不能判断它是否提高。',
  groupQuestion: '请只复核这个分母。',
  groupFollow: '分母为原来的 50 秒。',
  roles: ['OFFLINE_RESEARCHER', 'OFFLINE_REVIEWER'],
}
const name = '研究工作台测试'

function fixtureCLI(m) {
  const { join } = require('node:path')
  const { appendFileSync, existsSync, readFileSync } = require('node:fs')
  const { randomUUID } = require('node:crypto')
  if (process.argv.includes('--version')) return console.log('1.0.0-offline')
  const sessionId = randomUUID()
  const send = data => process.stdout.write(JSON.stringify({jsonrpc:'2.0', ...data}) + '\n')
  const chunk = text => send({method:'session/update', params:{
    sessionId, update:{sessionUpdate:'agent_message_chunk', content:{type:'text', text}},
  }})
  const acp = require('node:readline').createInterface({input:process.stdin})
  acp.on('close', () => process.exit(0))
  acp.on('line', line => {
    const {id, method, params} = JSON.parse(line)
    const respond = result => send({id, result})
    if (method === 'initialize') return respond({protocolVersion:1})
    if (method === 'session/new') return respond({sessionId})
    if (method === 'session/cancel') return process.exit(0)
    if (method !== 'session/prompt') { if (id != null) respond({}); return }
    const text = params.prompt[0].text
    const role = m.roles.findIndex(token => text.includes(token))
    let kind = 'check', answer = m.check
    if (text.includes('Choose two or three complementary guests')) {
      kind = 'select'
      answer = JSON.stringify({members:JSON.parse(readFileSync(join(__dirname,'bots.json'),'utf8'))})
    } else if (text.includes('You are the moderator.')) {
      kind = 'plan'
      answer = JSON.stringify({criteria:'只看现有证据',tasks:['复核降幅','检查限制']})
    } else if (text.includes('Moderate the discussion')) {
      kind = 'summary'
      answer = JSON.stringify({action:'finish',summary:'仅能判断核查时间减少。',evidence:'用时减少 16 秒，未提供准确率。'})
    } else if (text.includes('You are a guest')) {
      kind = text.includes(m.groupQuestion) ? 'named' : 'guest'
      answer = kind === 'named' ? m.groupFollow : role === 0 ? m.check : m.follow
    } else if (text.includes(m.question)) {
      kind = 'follow'
      answer = m.follow
    } else if (text.includes('30 秒降至 24 秒')) {
      kind = 'slow'
      answer = '耗时减少 20%。'
    }
    const receipt = {kind, role, textOnly:process.argv.includes('--sandbox'), context:text.includes(m.check)}
    appendFileSync(join(__dirname, 'calls.jsonl'), JSON.stringify(receipt) + '\n')
    const finish = () => {
      chunk(answer)
      respond({stopReason:'end_turn',usage:{totalTokens:40,inputTokens:31,outputTokens:9}})
    }
    if (kind !== 'check' && kind !== 'slow') return setTimeout(finish, 150)
    // 给测试留出确定的时间窗口，在生成期间切换选区、打开原对话或离页停止。
    const wait = setInterval(() => {
      if (!existsSync(join(__dirname, 'release-' + kind))) return
      clearInterval(wait)
      finish()
    }, 50)
  })
}

// Preserve the genuine executable, its args, native login and unmodified replies.
// Only the signed-in CLI may see its usual config directory. Setting CODEX_HOME on
// Electron itself would also expose local usage history to unrelated host services.
function isolateLiveCodex(executable, codexHome, dialogs) {
  const {ChildProcess} = require('node:child_process')
  const spawn = ChildProcess.prototype.spawn
  const calls = []
  ChildProcess.prototype.spawn = function(options) {
    if (options.file !== executable) return spawn.call(this,options)
    const args = options.args.slice(1)
    const checkAccount = args.join(' ') === 'login status'
    if (args[0] === 'app-server' && args.length > 1) {
      const allowed = dialogs.filter(d=>d.allow && d.prompt.includes('允许应用发起这次任务')).length
      const disabled = name=>args.some((v,i)=>v==='--disable' && args[i+1]===name)
      if (!(calls.length < 2 && calls.length < allowed && args.includes('web_search="disabled"') &&
        ['shell_tool','unified_exec','multi_agent','plugins','hooks'].every(disabled))) {
        throw Error('Refusing unapproved or tool-enabled Codex turn')
      }
      calls.push({number:calls.length+1,textOnly:true})
    } else if (!checkAccount) {
      // Product startup can query version and model availability without a turn.
      if (args.join(' ') !== '--version' && args.join(' ') !== 'app-server') throw Error('Unexpected Codex command')
      return spawn.call(this,options)
    }
    const envPairs = options.envPairs.filter(pair=>!pair.startsWith('CODEX_HOME='))
    envPairs.push('CODEX_HOME='+codexHome)
    return spawn.call(this,{...options,envPairs})
  }
  return () => calls
}

function setup({base,home,profile,root,write,errors,dialogs}, mode, codexHome) {
  const live=!!codexHome
  const id = live ? 'codex' : 'antigravity'
  const model = live ? 'gpt-5.6-luna' : 'offline-paper-review'
  const pick = {backendId:id, providerId:id, anthropicModel:model}
  const temp = fs.realpathSync.native(base)
  const bin = join(temp,'test-bin')
  const folder = join(temp,'study')
  const source = join(folder,'.agentos')
  const cache = process.env.PROJECT_APP_NPM_CACHE
  const read = file => fs.readFileSync(file,'utf8')
  const json = JSON.stringify
  const locate = cmd => {
    const path = process.env.PATH.split(delimiter).map(dir=>join(dir,cmd)).find(file=>fs.existsSync(file))
    assert.ok(path, 'Missing local ' + cmd)
    return fs.realpathSync.native(path)
  }
  fs.mkdirSync(bin)
  // A temporary directory inside a type=module checkout must still run npm's extensionless launcher as CJS.
  write(join(bin,'package.json'),{private:true,type:'commonjs'})
  fs.mkdirSync(folder)
  fs.cpSync(join(root,'examples/project-app-sdk',mode),source,{recursive:true,
    filter:p=>!p.split('/').includes('node_modules')})
  const manifest = JSON.parse(read(join(source,'agentos.json')))
  assert.equal(manifest.id, 'sample.paper-review.' + mode)
  assert.deepEqual(manifest.permissions, ['node','agent','group'])
  const original = read(join(source,'server/index.ts'))
  fs.symlinkSync(locate('node'),join(bin,'node'))
  if (mode === 'web') {
    assert.ok(cache && fs.existsSync(join(cache,'_cacache')), 'Set PROJECT_APP_NPM_CACHE to a populated offline fixture cache')
    // 仍由宿主校验依赖、启动 npm ci。只强制离线，并从预先准备的测试缓存复制包。
    const cli = locate('npm')
    fs.writeFileSync(join(bin,'npm'), '#!/usr/bin/env node\n' + [
      'const fs=require("node:fs"), assert=require("node:assert/strict")',
      'const target=process.env.npm_config_cache',
      'assert.ok(process.cwd().startsWith('+json(temp+'/profile/project-apps/')+'))',
      'assert.ok(target.startsWith('+json(temp+'/profile/project-apps/')+'))',
      'assert.ok(process.argv.includes("ci") && process.argv.includes("--ignore-scripts"))',
      'fs.cpSync('+json(resolve(cache,'_cacache'))+',target+"/_cacache",{recursive:true})',
      'process.argv.push("--offline")',
      'require('+json(cli)+')',
    ].join('\n')+'\n',{mode:0o700})
  }
  for (const key of Object.keys(process.env)) {
    if (/^(?:ANTHROPIC|OPENAI|GEMINI|GOOGLE|CODEX|CLAUDE|AGY|ANTIGRAVITY|DSH|DEEPSEEK|XDG|NVM|BUN|VOLTA|PNPM|NPM_CONFIG)_|(?:TOKEN|API_KEY|CREDENTIALS)$/i.test(key)) delete process.env[key]
  }
  const executablePath = live ? locate('codex') : join(bin, 'agy')
  process.env.PATH = bin + ':/usr/bin:/bin'
  let liveCalls
  if (live) liveCalls=isolateLiveCodex(executablePath,codexHome,dialogs)
  else {
    const mock = join(bin,'local-acp.cjs')
    fs.writeFileSync(mock,'(' + fixtureCLI.toString() + ')(' + json(markers) + ')\n')
    const quote = text => "'" + text.replaceAll("'", "'\\''") + "'"
    fs.writeFileSync(executablePath, '#!/bin/sh\nexec /usr/bin/env -i ELECTRON_RUN_AS_NODE=1 HOME=' +
      quote(home) + ' ' + quote(process.execPath) + ' ' + quote(mock) + ' "$@"\n', {mode:0o700})
  }
  const off = {enabled:false,executablePath:join(bin,'missing'),models:[],defaultModel:''}
  write(join(profile,'desktop-preferences.json'),{locale:'zh'})
  write(join(profile,'agent-backend-settings.json'),{version:1,backends:{
    'claude-code':off, codex:off, antigravity:off, 'deepseek-harness':off,
    [id]:{enabled:true, executablePath, models:[model], defaultModel:model, extraArgs:[]},
  }})
  write(join(profile,'agent-mode-settings.json'), {projects:{[folder]:{projectModelPick:pick}}})
  app.setPath('appData', home)
  app.setActivationPolicy?.('prohibited')
  app.dock?.hide()
  app.commandLine.appendSwitch('disable-background-networking')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  register(pathToFileURL(join(__dirname,'linked/loader.mjs')))
  app.on('browser-window-created', (_, w) => {
    if (w.isVisible()) { w.hide(); errors.push('unexpected visible window') }
  })
  globalThis.fetch = async () => { throw Error('External network disabled for synthetic research') }
  shell.openExternal = shell.openPath = async () => { errors.push('unexpected OS navigation'); return '' }
  const ledger = join(bin,'calls.jsonl')
  return {
    folder, source, manifest, executablePath, model,
    release: kind => fs.writeFileSync(join(bin,'release-'+kind),'ok'),
    calls: liveCalls ?? (() => fs.existsSync(ledger) ? read(ledger).trim().split('\n').map(row=>JSON.parse(row)) : []),
    async prepare({js, decisions, create, wait}) {
      const settings = await js('window.claudeChat.getBackendSettings()')
      const enabled = Object.entries(settings.backends).filter(([,b])=>b.enabled)
      assert.deepEqual(enabled.map(([key])=>key),[id])
      assert.equal(enabled[0][1].executablePath, executablePath)
      assert.equal(enabled[0][1].installed, true)
      const bots=[]
      const names=live ? ['研究员'] : ['研究员','审稿人']
      for (const [idx, label] of names.entries()) {
        const instructions=live ? '你是材料核查员。只根据用户提供的合成材料，用简短的中文纯文本回答。首次批注列出原始数值和降幅，数字和百分比使用阿拉伯数字。禁止使用工具。' : markers.roles[idx]
        const draft = {name:label,role:'测试助手',instructions,modelPick:pick}
        let result
        await wait(async()=>{
          result = await js('window.botProfiles.invoke('+json({kind:'save',draft})+')')
          return result.ok || !result.message?.includes('正在检查登录状态')
        }, 'test backend ready')
        assert.ok(result.ok && result.value.savedId, result.message)
        bots.push(result.value.savedId)
      }
      if (!live) write(join(bin,'bots.json'), bots)
      decisions.push(o=>o.message.includes('允许此版本') && o.detail.includes(source))
      decisions.push(o=>o.message.includes('完整 Node.js') && o.detail.includes(source) &&
        o.detail.includes('其他目录') && original===read(join(source,'server/index.ts')))
      await create(name,[folder],'import',folder)
      return bots
    },
  }
}
module.exports = {setup, name, markers}
