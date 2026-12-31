'use strict'

const originals = [...require('./commands.json'), ...require('./related.json')]
const alternatives = require('./variants.json')
const locations = ['home05', 'home06', 'home07', 'home08', 'home16', 'home17', 'home21']
const direct = ['taskdirect', 'layoutdirect', 'homedirect']
function plan(name, variants, dictation) {
  const group = name === 'taskdirect' ? 'tasks' : name === 'layoutdirect' ? 'layout' : name === 'homedirect' ? 'home' : name
  const rows = originals.filter((row) => row.group === group && (name !== 'homedirect' || locations.includes(row.id)))
  // Keep the empty-home path separate from the original F036 linked project.
  if (name === 'shell')
    rows.push({ ...originals.find((row) => row.issue === 'F036'), id: 'pages10new', issue: 'A036', group })
  return {
    group,
    script: name === 'homedirect' ? name : group,
    direct: direct.includes(name),
    expected: variants
      ? [
          ...rows.map((row) => alternatives.find((other) => other.base === row.issue) ?? row),
          ...alternatives.filter((row) => !row.base && row.group === group),
        ]
      : dictation
        ? rows.map((row) => ({ ...row, quote: row.quote.replace(/[「」『』“”，、。！？：]/gu, '') }))
        : rows,
  }
}
module.exports = { originals, alternatives, direct, plan }
