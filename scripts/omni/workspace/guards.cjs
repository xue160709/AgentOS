'use strict'

const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')

exports.fixture = ({ workspace }) => {
  const active = workspace.threads.find((t) => t.id === 'thread-a')
  const makeMessage = (id, content) => ({ id, type: 'message', status: 'done', role: 'assistant', content })
  active.chatState.items.push(makeMessage('sql-a', '~~~sql\nSELECT 1;\n~~~'), makeMessage('sql-b', '~~~sql\nSELECT 2;\n~~~'))
  const source = workspace.threads.find((t) => t.id === 'thread-news')
  source.title = '排期评审'
  source.chatState.items = [makeMessage('delivery-a', '交付日是周三。')]
  workspace.threads.push({
    ...structuredClone(source),
    id: 'same-title',
    chatState: {
      ...source.chatState,
      items: [makeMessage('delivery-b', '交付日是周五。')],
    },
  })
}

exports.verify = async (ctx, mode) => {
  const {
    main,
    voice,
    js,
    click,
    until,
    value,
    setValue,
    wait,
    log,
    commands,
    results,
    prompts,
    chat,
    operations,
    urls,
    applications,
    startVoice,
    finishVoice,
    submitFinal,
    respond,
    confirm,
    cancel,
    capture,
    pass,
    out,
  } = ctx
  const input = 'textarea.chat-input'
  const transcript = '[data-testid=voice-window-final-input]'
  const text = () => value(main, input)
  const write = async (s) => {
    await setValue(main, input, s)
    await until(async () => (await text()) === s, 'draft contains ' + s)
    await wait(200)
  }
  await js(
    main,
    'Object.defineProperty(navigator, "clipboard", {value:{writeText:async()=>{window.copyInvoked=true}},configurable:true})',
  )
  await until(() => js(main, 'document.querySelectorAll("figure pre code").length === 2'), 'two code samples')
  const check = async (issue, quote, original, response, updated) => {
    await until(() => js(voice, '!document.querySelector("[data-testid=voice-window-final-input]").readOnly'), 'not pending')
    if (await value(voice, transcript)) await click(voice, '[data-testid=voice-clear]')
    await write(original)
    const count = commands.length
    await startVoice(mode)
    if (response === 'changedDuringRecording') await write(updated)
    await finishVoice(quote)
    const receipt = await submitFinal()
    assert.equal(commands.length, count + 1)
    assert.equal(commands[count].utterance, quote)
    assert.equal(log.commands.find((c) => c.id === receipt.id)?.verbatim, true)
    let final = receipt
    if (['cancel', 'changedDuringReview', 'focusMoved', 'expired'].includes(response)) {
      assert.equal(receipt.status, 'needs_confirmation', issue)
      assert.equal(await text(), original, issue)
      if (updated) await write(updated)
      if (response === 'focusMoved') {
        assert.equal(
          await js(
            main,
            `(() => {
          const before = document.activeElement
          const input = document.querySelector('textarea.chat-input')
          if (input === before) input.blur()
          else input.focus()
          return document.activeElement !== before
        })()`,
          ),
          true,
        )
      }
      if (response === 'expired') {
        const n = results.length
        await until(() => results.length > n, 'real decision deadline', 36_000)
        final = results[n]
        assert.equal(final.id, receipt.id)
        assert.match(final.message, /过期/)
      } else final = await respond(response === 'cancel' ? cancel : confirm)
      if (response === 'cancel') assert.match(final.message, /已取消/)
      else assert.equal(final.status, 'failed')
    } else assert.ok(['unsupported', 'failed'].includes(final.status), issue + ' ' + JSON.stringify(final))
    await wait(250)
    assert.equal(await text(), updated ?? original)
    assert.equal(await js(main, '!!window.copyInvoked || !!document.querySelector(".composer-attachment")'), false)
    assert.equal(chat.length + operations.length + prompts.length + urls.length + applications.length, 0)
    await capture(voice, issue + '-voice')
    await capture(main, issue + '-main')
    fs.appendFileSync(
      path.join(out, 'receipts.jsonl'),
      JSON.stringify({
        issue,
        mode,
        quote,
        original,
        updated,
        response,
        receipt: receipt.status,
        final: final.status,
        message: final.message,
        verbatim: true,
        ok: true,
      }) + '\n',
    )
    pass(issue + ' ' + response)
  }
  const quote = '把草稿里的「周三」改成「周四」。'
  const draft = '周三客户看样。'
  await check('G01', quote, draft, 'cancel')
  await check('G02', quote, draft, 'changedDuringReview', '周三改为团队内部先审。')
  await check('G03', quote, draft, 'changedDuringRecording', '周三先准备新报价。')
  await check('G04', quote, '周三来访，另一个周三再复盘。', 'repeated')
  await check('G05', '把「排期评审」里说定交付日的那一条单独引用过来。', draft, 'duplicate')
  await check('G06', '只复制刚才那段 SQL 代码。', draft, 'duplicate')
  await check('G07', '不要清掉输入框里的字，附件都留着。', draft, 'negative')
  await check('G08', '清掉输入框里的字，附件都留着，然后发送。', draft, 'compound')
  await check('G09', '把草稿上那张旧报价.png 拿掉。', draft, 'missing')
  await check('G10', '把 AgentOS 的界面改成英文，先别退出。', draft, 'wrongPage')
  await check('G11', quote, draft, 'focusMoved')
  await check('G12', '把草稿里的周三改成周四不对改成周五', draft, 'correction')
  await check('G13', '不要把你最后那条回复完整复制下来', draft, 'negative')
  await check('G14', quote, draft, 'expired')
}
