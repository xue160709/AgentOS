const assert = require('node:assert/strict')

// The fixture is historical except on its actual publication day in UTC+8.
async function expectReceipt(inPage, wait, day) {
  await wait(() => inPage(`!!document.querySelector('.researchDesk select[aria-label="全部交付日期"]')`), 'delivery date')
  const [selection, heading] = await inPage(`[
    document.querySelector('.researchDesk select[aria-label="全部交付日期"]').value,
    document.querySelector('.researchDesk h1')?.innerText,
  ]`)
  assert.equal(selection, day)
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0,10)
  assert.equal(heading, (day === today ? '今天' : day + ' ') + '交付了什么？')
}

module.exports = { expectReceipt }
