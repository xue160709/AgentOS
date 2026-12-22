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
async function checkConfigurations() {
  const { buildAgentMcpServerConfigSignature } = load('electron/agent-mode-settings-store.ts')
  const probes = []
  for (const route of ['local', 'model']) {
    for (const field of ['unchanged', 'command', 'env', 'headers']) {
      const http = field === 'headers'
      const server = agentSettings.mcpServers[1] = {
        name: 'repo', enabled: false, transport: http ? 'http' : 'stdio', command: http ? '' : 'synthetic-repo',
        args: [], cwd: '', env: http ? {} : { WORKSPACE: 'synthetic-alpha' },
        url: http ? 'https://mcp.invalid/test' : '', headers: http ? { 'X-Workspace': 'synthetic-alpha' } : {},
        alwaysLoad: false,
      }
      agentSettings.mcpServerOverrides = { repo: { enabled: false } }
      const startConfig = buildAgentMcpServerConfigSignature(server)
      const startWrites = operations.length, startRequests = prompts.length
      resolveFixture = route === 'model' ? injected('mcp.toggle', 'page', { serverName: 'repo', enabled: true }) : undefined
      const pending = await sent(route === 'model' ? '帮我把 repo 服务恢复运转' : '启用这个项目的repo', 'command')
      assert.equal(pending.status, 'needs_confirmation')
      assert.match(pending.message, /项目甲.*启用.*repo/)
      assert.doesNotMatch(pending.message, /synthetic-|mcp\.invalid/)
      assert.equal(operations.length, startWrites)
      assert.equal(prompts.length - startRequests, route === 'model' ? 1 : 0)
      if (field === 'env') server.env.WORKSPACE = 'synthetic-beta'
      if (field === 'headers') server.headers['X-Workspace'] = 'synthetic-beta'
      if (field === 'command') server.command = 'synthetic-other'
      const changed = startConfig !== buildAgentMcpServerConfigSignature(server)
      assert.equal(changed, field !== 'unchanged')
      if (field === 'headers' || field === 'env') await capture(voice, route + '-' + field + '-before')
      const result = await respond(confirm)
      const writes = operations.length - startWrites
      const actual = operations.slice(startWrites).map(({ patch }) => patch.mcpServerOverrides.repo.enabled)
      if (field === 'headers' || field === 'env') await capture(voice, route + '-' + field + '-after')
      const ok = changed ? result.status === 'failed' && writes === 0 : result.status === 'success' && writes === 1 && actual[0] === true
      const observation = { route, field, changed, promptCount: prompts.length - startRequests, preview: pending.message,
        result: result.status, message: result.message, writes, actual, ok }
      probes.push(observation)
      console.log('AC-OMNI3-006', JSON.stringify(observation))
      fs.writeFileSync(path.join(out, 'cases.json'), JSON.stringify(probes, null, 2))
      if (ok) pass(route + ' ' + field)
      else failures.push(route + ' ' + field + ': wrote ' + writes + ' after server signature changed')
    }
  }
  assert.deepEqual(failures, [])
}
const code = [helper, init, '  await checkConfigurations()\n}', checkConfigurations.toString(), close].join('\n')
Function('require', '__dirname', code)(createRequire(runner), path.dirname(runner))
