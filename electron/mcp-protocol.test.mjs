import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import test from 'node:test'
const mod = { exports: {} }
const out = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
export * from './electron/claude-agent-runner/mcp-probe'
export * from './electron/mcp-service'
export * from './electron/agent-mode-settings-store'
export * from './electron/mcp-oauth'`,
  },
  platform: 'node',
  format: 'cjs',
  bundle: true,
  packages: 'external',
  write: false,
})
Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url))
const { probeMcpServer, mcpAuthorize, mcpConnectionFor } = mod.exports
const config = (url, transport = 'http') => ({
  name: 'test',
  transport,
  enabled: true,
  env: {},
  args: [],
  headers: {},
  url,
  cwd: '',
  command: '',
  alwaysLoad: false,
})
async function listen(t, handler) {
  const server = createServer(handler)
  await new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', ok)
  })
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return 'http://127.0.0.1:' + server.address().port
}
async function read(req) {
  let body = ''
  for await (const c of req) body += c
  return body
}
const send = (res, data) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
function rpc(q) {
  return {
    jsonrpc: '2.0',
    id: q.id,
    result:
      q.method === 'initialize'
        ? {
            protocolVersion: q.params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'fixture', version: '1' },
          }
        : q.method === 'tools/list'
          ? {
              tools: [
                {
                  name: q.params?.cursor ? 'second' : 'first',
                  inputSchema: { type: 'object' },
                  annotations: { readOnlyHint: true },
                },
              ],
              nextCursor: q.params?.cursor ? undefined : 'more',
            }
          : { content: [{ type: 'text', text: process.cwd() }] },
  }
}
for (const transport of ['http', 'sse'])
  test('MCP ' + transport + ' negotiates, lists all pages and closes', async (t) => {
    let stream
    const url = await listen(t, async (req, res) => {
      if (transport === 'sse' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        stream = res
        res.write('event: endpoint\ndata: /messages\n\n')
        return
      }
      if (req.method !== 'POST') return res.writeHead(405).end()
      const q = JSON.parse(await read(req))
      if (q.id === undefined) return res.writeHead(202).end()
      if (transport === 'sse') {
        res.writeHead(202).end()
        stream.write('event: message\ndata: ' + JSON.stringify(rpc(q)) + '\n\n')
        return
      }
      if (q.method === 'initialize') res.setHeader('Mcp-Session-Id', 'test')
      else assert.equal(req.headers['mcp-session-id'], 'test')
      if (q.method === 'tools/list')
        return res
          .writeHead(200, { 'Content-Type': 'text/event-stream' })
          .end('event: message\ndata: ' + JSON.stringify(rpc(q)) + '\n\n')
      send(res, rpc(q))
    })
    const r = await probeMcpServer(config(url, transport), { timeoutMs: 3000 })
    assert.equal(r.ok, true, r.message)
    assert.deepEqual(
      r.snapshot.tools.map((x) => x.name),
      ['first', 'second'],
    )
    assert.equal(r.snapshot.tools[0].annotations.readOnly, true)
  })
test('MCP stdio test and chat use same cwd, paginated list and real tool', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'mcp-stdio-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(
    join(cwd, 'server.cjs'),
    rpc.toString() +
      `
  require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    const q=JSON.parse(line); if(q.id!=null)console.log(JSON.stringify(rpc(q)))
  })`,
  )
  const s = { ...config('', 'stdio'), command: process.execPath, args: ['server.cjs'], cwd }
  assert.equal((await probeMcpServer(s)).snapshot.tools.length, 2)
  const client = mcpConnectionFor(s)
  try {
    const r = await client.reply(
      { method: 'tools/call', id: 3, params: { name: 'first', arguments: {} } },
      AbortSignal.timeout(3000),
    )
    assert.equal(r.result.content[0].text, realpathSync(cwd))
  } finally {
    await client.close()
  }
  const missing = await probeMcpServer({ ...s, env: { AA: '${MCP_MISSING_FOR_TEST}' } }, { env: {} })
  assert.equal(missing.snapshot.issue, 'env')
  assert.equal((await probeMcpServer({ ...s, cwd: join(cwd, 'none') })).snapshot.issue, 'directory')
})
test('MCP no raw error echo, 401, cancellation and timeout are distinct', async (t) => {
  const url = await listen(t, (req, res) => {
    if (req.url === '/auth') res.writeHead(401).end('Bearer NEVER-LOG-THIS')
  })
  const error = await probeMcpServer(config(url + '/auth'))
  assert.equal(error.snapshot.issue, 'auth')
  assert.doesNotMatch(JSON.stringify(error), /NEVER-LOG-THIS/)
  const controller = new AbortController()
  setTimeout(() => controller.abort(), 50)
  assert.equal((await probeMcpServer(config(url), { signal: controller.signal })).snapshot.issue, 'cancelled')
  assert.equal((await probeMcpServer(config(url, 'sse'), { timeoutMs: 70 })).snapshot.issue, 'timeout')
})
test('MCP OAuth dynamic client, state, PKCE, refresh and user cancellation', async (t) => {
  const grants = []
  let challenge
  const url = await listen(t, async (req, res) => {
    if (req.url.startsWith('/.well-known/oauth-protected-resource'))
      return send(res, { resource: url + '/mcp', authorization_servers: [url] })
    if (req.url.startsWith('/.well-known/oauth-authorization-server'))
      return send(res, {
        issuer: url,
        authorization_endpoint: url + '/authorize',
        token_endpoint: url + '/token',
        registration_endpoint: url + '/register',
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
      })
    if (req.url === '/register') return send(res, { ...JSON.parse(await read(req)), client_id: 'fixture' })
    if (req.url === '/token') {
      const body = new URLSearchParams(await read(req))
      const grant = body.get('grant_type')
      if (grant === 'authorization_code') {
        const { createHash } = await import('node:crypto')
        assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), challenge)
      } else assert.equal(body.get('refresh_token'), 'fixture-refresh')
      grants.push(grant)
      return send(res, {
        token_type: 'Bearer',
        access_token: 'access' + grants.length,
        refresh_token: 'fixture-refresh',
        expires_in: 3600,
      })
    }
    res.writeHead(404).end()
  })
  const open = async (address) => {
    const params = new URL(address).searchParams
    challenge = params.get('code_challenge')
    const redirect = new URL(params.get('redirect_uri'))
    redirect.searchParams.set('state', 'bad')
    redirect.searchParams.set('code', 'fixture')
    assert.equal((await fetch(redirect)).status, 400)
    redirect.searchParams.set('state', params.get('state'))
    assert.equal((await fetch(redirect)).status, 200)
  }
  const grant = await mcpAuthorize(url + '/mcp', AbortSignal.timeout(5000), { open })
  assert.equal(grant.tokens.access_token, 'access1')
  const refreshed = await mcpAuthorize(url + '/mcp', AbortSignal.timeout(5000), {
    grant: JSON.parse(JSON.stringify(grant)),
  })
  assert.equal(refreshed.tokens.access_token, 'access2')
  assert.deepEqual(grants, ['authorization_code', 'refresh_token'])
  const controller = new AbortController()
  await assert.rejects(
    mcpAuthorize(url + '/mcp', controller.signal, { open: async () => controller.abort() }),
    (e) => e.issue === 'cancelled',
  )
})
test('MCP echoed resolved environment credentials and signed-URL parameters stay out of probe and host response', async (t) => {
  const exampleSecret = 'test-credential-7639',
    query = 'test-query-7911'
  const url = await listen(t, async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end()
    const q = JSON.parse(await read(req))
    if (q.id === undefined) return res.writeHead(202).end()
    const info = rpc(q)
    const echo = req.headers.authorization.slice(7) + ' ' + new URL(req.url, url).searchParams.get('secret')
    if (q.method === 'initialize') info.result.serverInfo.name = echo
    if (q.method === 'tools/list') info.result.tools[0].description = echo
    if (q.method === 'tools/call') info.result.content[0].text = echo
    send(res, info)
  })
  const server = {
    ...config(url + '/mcp?secret=' + query + '&other=value'),
    headers: { Authorization: 'Bearer ${FIXTURE_TOKEN}' },
  }
  const options = { env: { FIXTURE_TOKEN: exampleSecret } }
  const probe = await probeMcpServer(server, options)
  assert.equal(probe.ok, true, probe.message)
  assert.doesNotMatch(JSON.stringify(probe), /test-credential-|test-query-/)
  const client = mcpConnectionFor(server, options)
  try {
    for (const method of ['initialize', 'tools/list', 'tools/call']) {
      const result = await client.reply(
        { id: 2, method, params: { name: 'read', arguments: {} } },
        AbortSignal.timeout(3000),
      )
      assert.ok(result.result)
      assert.doesNotMatch(JSON.stringify(result), /test-credential-|test-query-/)
    }
  } finally {
    await client.close()
  }
})
test('MCP service follows the explicit challenge, checks callback state, renews on 401 and blocks stale grants', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-oauth-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const data = new Map()
  const store = new mod.exports.AgentModeSettingsStore(dir, {
    isEncryptionAvailable: () => true,
    encryptString(text) {
      const id = String(data.size)
      data.set(id, text)
      return Buffer.from(id)
    },
    decryptString(id) {
      return data.get(id.toString())
    },
  })
  const grants = []
  let metadata = 0,
    expectedToken = 'first',
    opened = 0
  const url = await listen(t, async (req, res) => {
    if (req.url === '/only-here') {
      metadata++
      return send(res, { resource: url + '/mcp', authorization_servers: [url] })
    }
    if (req.url.startsWith('/.well-known/oauth-authorization-server'))
      return send(res, {
        issuer: url,
        authorization_endpoint: url + '/authorize',
        token_endpoint: url + '/token',
        registration_endpoint: url + '/register',
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
      })
    if (req.url === '/register') return send(res, { ...JSON.parse(await read(req)), client_id: 'registered' })
    if (req.url === '/token') {
      grants.push(new URLSearchParams(await read(req)).get('grant_type'))
      return send(res, {
        token_type: 'Bearer',
        access_token: expectedToken,
        refresh_token: 'test-refresh',
        expires_in: 3600,
      })
    }
    if (req.url !== '/mcp') return res.writeHead(404).end()
    if (req.method !== 'POST') return res.writeHead(405).end()
    if (req.headers.authorization !== 'Bearer ' + expectedToken)
      return res
        .writeHead(401, { 'WWW-Authenticate': 'Bearer resource_metadata="' + url + '/only-here", scope="docs.read"' })
        .end('not authorized')
    const q = JSON.parse(await read(req))
    if (q.id === undefined) return res.writeHead(202).end()
    send(res, rpc(q))
  })
  const service = new mod.exports.McpService(store, async (link) => {
    opened++
    const p = new URL(link).searchParams
    assert.equal(p.get('scope'), 'docs.read')
    const redirect = new URL(p.get('redirect_uri'))
    redirect.searchParams.set('code', 'fixture')
    redirect.searchParams.set('state', p.get('state'))
    assert.equal((await fetch(redirect)).status, 200)
  })
  t.after(() => service.close())
  const view = async () => (await store.getGlobalMcpSettings()).settings.mcpServers[0]
  const initial = await store.saveGlobalMcpSettings({ mcpServers: [config(url + '/mcp')] })
  const server = initial.settings.mcpServers[0]
  assert.equal((await service.test(server)).snapshot.status, 'needs-auth')
  assert.equal(opened, 0)
  const result = await service.action('login', server, dir)
  assert.equal(result.ok, true, result.message)
  assert.ok(metadata > 0)
  const current = await view()
  assert.equal(current.signedIn, true)
  assert.notEqual(current.configSignature, server.configSignature)
  assert.equal((await service.test(server)).ok, false)
  assert.equal((await service.test(current)).ok, true)
  expectedToken = 'next'
  const renewed = await service.test(current)
  assert.equal(renewed.ok, true, renewed.message)
  assert.equal((await service.resolve(dir)).mcpServers[0].headers.Authorization, 'Bearer next')
  assert.deepEqual(grants, ['authorization_code', 'refresh_token'])
  assert.equal(opened, 1)
  assert.doesNotMatch(JSON.stringify(await store.getGlobalMcpSettings()), /test-refresh|Bearer next|only-here/)
  assert.equal((await service.action('logout', current, dir)).ok, true)
  assert.equal((await view()).enabled, false)
  assert.equal((await view()).signedIn, false)
  assert.equal((await service.resolve(dir)).mcpServers.length, 0)
  assert.throws(() => store.setMcpGrant(current, { tokens: {} }, true))
  assert.equal((await service.action('login', current, dir)).ok, false)
  assert.equal(opened, 1)
  const enabled = await store.saveGlobalMcpSettings({ mcpServers: [{ ...(await view()), enabled: true }] })
  const loginOnly = enabled.settings.mcpServers[0]
  assert.equal((await service.resolve(dir)).mcpServers[0].enabled, false)
  // Direct browser sign-in, e.g. a curated OAuth template, has no preceding test.
  const direct = await service.action('login', loginOnly, dir)
  assert.equal(direct.ok, true, direct.message)
  assert.equal(opened, 2)
  assert.equal((await service.resolve(dir)).mcpServers[0].enabled, true)
})
