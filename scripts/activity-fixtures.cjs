// 临时工作区中的最小原生历史。只写传入的新目录，不读用户主目录或认证配置。
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')
const ids = ['claude-code', 'codex', 'deepseek-harness', 'antigravity']
const titles = ['整理项目需求', '检查导入流程', '整理测试报告', '核对设计稿']
function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data, { mode: 0o600 })
}
const q = (v) => "'" + String(v).replaceAll("'", "''") + "'"
function database(name, sql) {
  fs.mkdirSync(path.dirname(name), { recursive: true })
  execFileSync(
    process.platform === 'darwin' ? '/usr/bin/sqlite3' : 'sqlite3',
    ['-init', process.platform === 'win32' ? 'NUL' : '/dev/null', name],
    { input: sql },
  )
}
function makeIndexes(home, data) {
  const codex = path.join(home, '.codex', 'state_5.sqlite')
  database(
    codex,
    'CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, created_at INTEGER, updated_at INTEGER, cwd TEXT, tokens_used INTEGER, source TEXT, archived INTEGER, title TEXT, agent_role TEXT, model TEXT, attached_thread_parent_id TEXT);' +
      'CREATE TABLE thread_spawn_edges(parent_thread_id TEXT,child_thread_id TEXT PRIMARY KEY);' +
      data.codex
        .map(
          (s) =>
            'INSERT INTO threads VALUES (' +
            [
              q(s.id),
              q(path.relative(path.dirname(codex), s.file)),
              Math.floor((s.start || s.time) / 1000),
              Math.floor(s.time / 1000),
              q(s.project),
              s.counts?.total || 0,
              q(s.raw || 'cli'),
              s.archived ? 1 : 0,
              q(s.title),
              q(s.role || ''),
              q(s.model),
              q(s.attached || ''),
            ].join(',') +
            ');' +
            (s.parent ? 'INSERT INTO thread_spawn_edges VALUES(' + q(s.parent) + ',' + q(s.id) + ');' : ''),
        )
        .join('\n'),
  )
  database(
    path.join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db'),
    'CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, last_modified_time TEXT, parent_conversation_id TEXT, agent_name TEXT, workspace_uris TEXT, non_top_level INTEGER, nesting_depth INTEGER, spawner_conversation_id TEXT, step_count INTEGER);' +
      data.antigravity
        .map(
          (s) =>
            'INSERT INTO conversation_summaries VALUES(' +
            [
              q(s.id),
              q(s.title),
              q(new Date(s.time).toISOString()),
              q(s.parent || ''),
              q(s.role || ''),
              q(JSON.stringify([pathToFileURL(s.project).href])),
              s.nested ? 1 : 0,
              s.depth || 0,
              q(s.spawner || ''),
              3,
            ].join(',') +
            ');',
        )
        .join('\n'),
  )
}
function location(home, tool, id, parent) {
  if (tool === 'claude-code') {
    const dir = path.join(home, '.claude', 'projects', 'demo')
    return parent ? path.join(dir, parent, 'subagents', 'agent-' + id + '.jsonl') : path.join(dir, id + '.jsonl')
  }
  if (tool === 'codex') return path.join(home, '.codex', 'sessions', id + '.jsonl')
  if (tool === 'deepseek-harness') return path.join(home, '.dsh', 'sessions', 'demo', id, 'session.v4.jsonl')
  return path.join(home, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl')
}
function createFixture(home, now = Date.now()) {
  const data = { codex: [], antigravity: [] }
  const project = path.join(home, '示例项目')
  const records = []
  for (const [i, tool] of ids.entries()) {
    const main = 'main-' + i
    const time = now - 10000 * (1 + i)
    const samples = []
    for (const child of [false, true]) {
      const id = child ? 'child-' + i : main
      const parent = child ? main : undefined
      const file = location(home, tool, id, parent)
      const title = child ? 'CHILD-PRIVATE-' + tool : titles[i]
      const value = child ? 'MINT-83' : 'AQUA-47'
      const reply = child ? 'CHILD MINT-83' : 'MAIN AQUA-47'
      const input = (i + 1) * 100 + (child ? 0 : 20)
      const output = 9,
        total = input + output
      const timestamp = new Date(time).toISOString()
      const row = { id, file, project, time, title, parent, model: 'model-' + i, counts: { total } }
      samples.push({ session: id, key: 'test', model: row.model, counts: { total, input, output } })
      let lines
      if (tool === 'claude-code') {
        const message = { id: 'msg', model: row.model, usage: { input_tokens: input, output_tokens: output } }
        lines = [
          { type: 'user', cwd: project, message: { content: title } },
          {
            type: 'assistant',
            message: {
              ...message,
              content: [
                { type: 'tool_use', id: 'read', name: 'Read', input: { file: 'demo', password: 'secret-to-hide' } },
              ],
            },
          },
          { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'read', content: value }] } },
          { type: 'assistant', message: { ...message, content: [{ type: 'text', text: reply }] } },
        ].map((x) => ({ ...x, timestamp, sessionId: main, isSidechain: child }))
      } else if (tool === 'codex') {
        data.codex.push(row)
        const items = [
          { type: 'UserMessage', content: [{ type: 'Text', text: title }] },
          { type: 'CommandExecution', command: 'cat demo', aggregated_output: value },
          { type: 'AgentMessage', content: [{ type: 'Text', text: reply }] },
        ]
        lines = [
          { type: 'session_meta', payload: { history_mode: 'paginated', id } },
          ...items.map((item, j) => ({
            type: 'event_msg',
            payload: { type: 'item_completed', turn_id: 't', item: { ...item, id: 'c' + j } },
          })),
          ...[1, 2].map(() => ({
            type: 'event_msg',
            payload: {
              type: 'token_count',
              info: { total_token_usage: { total_tokens: total, input_tokens: input, output_tokens: output } },
            },
          })),
        ].map((x) => ({ ...x, timestamp }))
      } else if (tool === 'deepseek-harness') {
        lines = [
          { type: 'session', id, cwd: project, createdAt: time, parentSession: parent, delegationDepth: child ? 1 : 0 },
          { type: 'request/context', data: { model: row.model } },
          { type: 'user/message', data: { source: { kind: 'runtime' }, content: 'do not display' } },
          { type: 'user/message', data: { content: title, source: { kind: 'user' } } },
          { type: 'tool/call', data: { callId: 'read', name: 'Read', arguments: { file: 'demo' } } },
          { type: 'tool/result', data: { message: { toolCallId: 'read', content: value } } },
          {
            type: 'assistant/message',
            data: { message: { content: reply }, usage: { inputTokens: input, outputTokens: output } },
          },
        ].map((x, seq) => ({ ...x, time, seq }))
      } else {
        data.antigravity.push(row)
        lines = [
          { type: 'USER_INPUT', source: 'USER', content: title },
          {
            type: 'PLANNER_RESPONSE',
            tool_calls: [{ name: 'Read', args: { file: 'demo' } }],
            input_tokens: input - 20,
            cache_read_tokens: 20,
            output_tokens: output,
            model: row.model,
          },
          { type: 'GENERIC', status: 'DONE', content: value },
          { type: 'PLANNER_RESPONSE', content: reply, model: row.model },
        ].map((x, step_index) => ({ created_at: timestamp, source: 'MODEL', ...x, step_index }))
      }
      write(file, lines.map((x) => JSON.stringify(x)).join('\n') + '\n')
      fs.utimesSync(file, time / 1000, time / 1000)
    }
    const total = samples.reduce((sum, s) => sum + s.counts.total, 0)
    const requestId = 'request-' + i
    const receipt = {
      tool,
      threadId: 'thread-' + i,
      requestId,
      assistantId: 'assistant-' + requestId,
      project: '示例项目',
      model: 'model-' + i,
      session: main,
      resumed: false,
      time,
      samples: tool === 'claude-code' ? [{ ...samples[0], counts: { total }, cumulative: true }] : samples,
    }
    records.push({ receipt, total, title: titles[i], time })
  }
  const hidden = {
    time: now,
    title: 'PRIVATE',
    project,
    model: 'test',
    file: path.join(home, '.codex', 'sessions', 'missing.jsonl'),
  }
  data.codex.push(
    { ...hidden, id: 'archived', archived: true },
    { ...hidden, id: 'role', role: 'worker' },
    { ...hidden, id: 'attached', attached: 'main-1' },
    { ...hidden, id: 'legacy-child', raw: '{"subagent":{"thread_spawn":{"parent_thread_id":"missing"}}}' },
  )
  data.antigravity.push(
    { ...hidden, id: 'nested', nested: true },
    { ...hidden, id: 'depth', depth: 1 },
    { ...hidden, id: 'spawn', spawner: 'missing' },
  )
  makeIndexes(home, data)
  return records
}
module.exports = { ids, titles, createFixture, makeIndexes, location, write }
