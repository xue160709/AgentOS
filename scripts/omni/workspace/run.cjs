'use strict'

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawn } = require('node:child_process')
const electron = require('electron')
const root = path.resolve(__dirname, '../../..')
const { originals, alternatives: extra, direct, plan } = require('./plan.cjs')
const groups = [...new Set(originals.map((row) => row.group)), 'natural', 'short', 'labels', ...direct, 'guard']
const [mode = 'both', ...only] = process.argv.slice(2)
const variants = mode === 'variants'
const dictation = mode === 'dictation'
const modes = variants || dictation ? ['auto'] : mode === 'both' ? ['command', 'auto'] : [mode]
if (!modes.every((value) => ['command', 'auto'].includes(value)) || only.some((name) => !groups.includes(name))) {
  throw Error(
    'Usage: npm run verify:voice-workspace -- [both|auto|command|variants|dictation] [' + groups.join('|') + '] ...',
  )
}
if (!fs.existsSync(path.join(root, 'dist/voice.html')) || !fs.existsSync(path.join(root, 'dist-electron/preload.mjs'))) {
  throw Error('Build the app first with npm run build')
}
const selected = variants ? extra.map((row) => row.group) : dictation ? originals.map((row) => row.group) : groups
const jobs = modes.flatMap((value) => [...new Set(only.length ? only : selected)].map((name) => ({ name, mode: value })))
const base = path.resolve(process.env.VOICE_TEST_OUTPUT || os.tmpdir())
fs.mkdirSync(base, { recursive: true })
const output = fs.mkdtempSync(path.join(base, 'workspace-voice-'))
console.log('Evidence', output)
const reports = []
const running = new Set()
let stopped = false
function stop() {
  stopped = true
  for (const child of running) child.kill()
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
async function lane() {
  while (!stopped && jobs.length) {
    const { name, mode } = jobs.shift()
    const out = path.join(output, mode, name)
    const home = path.join(out, 'home')
    fs.mkdirSync(home, { recursive: true })
    const log = fs.openSync(path.join(out, 'replay.log'), 'wx')
    const env = {
      ...process.env,
      HOME: home,
      AGENTOS_OMNI_BACKGROUND: '1',
      AGENTOS_OMNI_CONDITIONAL: 'workspace',
      AGENTOS_VOICE_DICTATION: dictation ? '1' : '0',
      AGENTOS_VOICE_VARIANTS: variants ? '1' : '0',
      AGENTOS_VOICE_SCENARIO: name,
      AGENTOS_VOICE_MODE: mode,
      AGENTOS_DEV_RUNTIME: '0',
      VITE_DEV_SERVER_URL: '',
      VOICE_TEST_OUTPUT: out,
    }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(electron, ['scripts/verify-voice-window.cjs', '--omni-discovery'], {
      env,
      cwd: root,
      stdio: ['ignore', log, log],
      timeout: 420000,
    })
    running.add(child)
    const code = await new Promise((resolve, reject) => {
      child.once('close', resolve)
      child.once('error', reject)
    }).finally(() => {
      fs.closeSync(log)
      running.delete(child)
    })
    const file = path.join(out, 'receipts.jsonl')
    const rows = fs.existsSync(file)
      ? fs
          .readFileSync(file, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : []
    const expected =
      name === 'guard'
        ? 14
        : name === 'labels'
          ? require('./natural.json').filter((row) => row.labelPhrase).length
          : name === 'natural' || name === 'short'
            ? require('./natural.json').length
            : plan(name, variants, dictation).expected.length
    const ok =
      code === 0 &&
      rows.length === expected &&
      new Set(rows.map((row) => row.issue)).size === expected &&
      rows.every((row) => row.ok && row.verbatim && row.mode === mode)
    reports.push({ name, mode, code, completed: rows.length, expected, ok })
    console.log(ok ? 'PASS' : 'FAIL', mode, name, rows.length + '/' + expected)
    if (!ok) process.exitCode = 1
  }
}
Promise.all(Array.from({ length: process.env.VOICE_SERIAL === '1' ? 1 : 2 }, lane))
  .then(() => {
    fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(reports, null, 2) + '\n')
    if (stopped || jobs.length > 0) process.exitCode = 1
  })
  .catch((error) => {
    stop()
    console.error(error)
    process.exitCode = 1
  })
