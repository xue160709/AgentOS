// Exercise the panel's real recording and submission path. Each suite supplies
// an independent business or UI assertion in addition to the terminal receipt.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const suites = {
  workspace: () => require('./verify-workspace.cjs'),
  decisions: () => require('./verify-decisions.cjs'),
  panels: () => require('./verify-panels.cjs'),
  developer: () => require('./verify-panels.cjs'),
}
const approvals = new Set(['help.thread.archive', 'help.skill.run', 'help.model.switch', 'help.mcp.toggle'])

exports.verify = async (group, ctx) => {
  const { startVoice, finishVoice, submitFinal, out, commands, results, prompts, replies, log, pass } = ctx
  const manifest = path.join(out, 'manifest.json')
  const metadata = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest)) : {}
  const samples = []
  function write(completed) {
    const summary = { total: samples.length, passed: samples.filter(item => item.passed).length }
    fs.writeFileSync(path.join(out, 'samples.json'), JSON.stringify({
      completed, manifest: { ...metadata, bindings: undefined }, group, samples, summary,
    }, null, 2))
  }
  async function check(feature, text, verify) {
    const row = {
      id: 'op.' + group + '.' + (samples.length + 1), group, feature, utterance: text,
      binding: metadata.bindings?.[feature], via: 'voice-final', inputKind: 'simulated-transcript', passed: false,
    }
    samples.push(row)
    write(false)
    const before = { commands: commands.length, prompts: prompts.length, replies: replies.length, receipts: results.length }
    await startVoice()
    await finishVoice(text)
    const receipt = await submitFinal()
    const request = commands[before.commands]
    assert.ok(request.captureId && log.commands.find(item => item.id === request.id)?.verbatim)
    assert.equal(request.utterance, text)
    assert.equal(request.id, receipt.id)
    const approval = approvals.has(feature)
    row.firstStatus = receipt.status
    assert.equal(receipt.status, approval ? 'needs_confirmation' : 'success', feature + ': ' + receipt.message)
    const effect = await verify(receipt)
    assert.equal(effect.activationCount, 1, feature)
    assert.ok(effect.assertion && effect.assertion.trim())
    assert.equal(commands.length, before.commands + 1, 'single submit')
    assert.equal(results.length, before.receipts + (approval ? 2 : 1), 'one receipt per step')
    assert.equal(results.at(-1).id, request.id)
    assert.equal(results.at(-1).status, 'success')
    assert.equal(replies.length, before.replies + Number(approval))
    if (approval) {
      assert.equal(effect.confirmationVerified, true)
      assert.equal(replies.at(-1).action, 'confirm')
      assert.equal(replies.at(-1).id, request.id)
    }
    Object.assign(row, {
      assertion: effect.assertion, activationCount: effect.activationCount, targetVerified: true,
      confirmationVerified: approval && effect.confirmationVerified, requests: commands.length - before.commands,
      receipts: results.length - before.receipts, providerCalls: prompts.length - before.prompts,
      passed: true,
    })
    write(false)
    pass(row.id + ' ' + feature + ' ' + row.assertion)
  }
  await suites[group]().verify({ ...ctx, check, group })
  assert.ok(samples.length)
  write(true)
}
