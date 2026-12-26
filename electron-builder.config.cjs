/**
 * electron-builder 入口：基于 electron-builder.json5，并在运行时注入 mac.notarize.teamId。
 * @electron/notarize 在使用 Apple ID + 专用密码时要求 teamId，不能仅用 notarize: true。
 */
const fs = require('fs');
const path = require('path');

function loadJson5(filePath) {
  let text = fs.readFileSync(filePath, 'utf8');
  text = text.replace(/^\s*\/\/.*$/gm, '');
  text = text.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(text);
}

const base = loadJson5(path.join(__dirname, 'electron-builder.json5'));
const teamId = process.env.APPLE_TEAM_ID?.trim();
const speechCliPath = path.join(__dirname, 'native', 'speech-cli', 'build', 'AgentOS Speech Helper.app');

if (fs.existsSync(speechCliPath)) {
  base.extraResources = [
    ...(Array.isArray(base.extraResources) ? base.extraResources : []),
    {
      from: speechCliPath,
      to: path.join('speech', 'AgentOS Speech Helper.app'),
    },
  ];
}

const hasAppleNotarizeCreds =
  Boolean(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD) ||
  Boolean(
    process.env.APPLE_API_KEY &&
      process.env.APPLE_API_KEY_ID &&
      process.env.APPLE_API_ISSUER,
  );

if (teamId) {
  base.mac = { ...base.mac, notarize: { teamId } };
} else if (hasAppleNotarizeCreds) {
  console.warn(
    'APPLE_TEAM_ID is not set — skipping macOS notarization. Add it to GitHub Secrets or release-env.local.sh.',
  );
  base.mac = { ...base.mac, notarize: false };
}

// Package the pinned UserBank CLI and its Skill with the local desktop adapter.
const { checkMemoryBinary } = require('./scripts/check-memory-binary.cjs')
const core = require('./scripts/userbank-core.cjs')
const memoryRoot = path.join(__dirname, 'native', 'memory')
const binaries = ['agentos-memory', 'agentos-memory-desktop'].map(name => name + (process.platform === 'win32' ? '.exe' : ''))
if (process.platform === 'darwin') {
  base.mac.binaries = [...(base.mac.binaries ?? []), ...binaries.map(name => 'Contents/Resources/memory/' + name), 'Contents/Resources/project-app/lib/esbuild']
}
const fromMemory = (file, dest) => ({ from: path.join(memoryRoot, file), to: 'memory/' + dest })
base.extraResources = [
  ...(base.extraResources ?? []),
  { from: path.join(__dirname, 'scripts/library/lookup.cjs'), to: 'library/lookup.cjs' },
  ...binaries.map(name => fromMemory('target/release/' + name, name)),
  fromMemory('target/userbank-core/skill', 'skill'),
  fromMemory('target/userbank-core/LICENSE', 'LICENSE'),
]
base.beforePack = ({ arch, electronPlatformName }) => {
  core.verify()
  core.verify(core.stage)
  const target = require('builder-util').Arch[arch]
  if (target !== process.arch || electronPlatformName !== process.platform) throw Error('Cross-target memory helper unavailable: ' + target)
  for (const name of binaries) {
    const file = path.join(memoryRoot, 'target', 'release', name)
    checkMemoryBinary(file, electronPlatformName, target)
  }
  for (const file of ['SKILL.md', 'references/organize.md']) fs.accessSync(path.join(core.stage,'skill',file))
}
// Only package-owned files may be executed by the installed hooks. Exercise
// the actual Resources directory before signing/publishing, in a temporary HOME.
base.afterPack = ({ appOutDir, electronPlatformName, packager }) => {
  const resources = electronPlatformName === 'darwin'
    ? path.join(appOutDir, packager.appInfo.productFilename + '.app', 'Contents', 'Resources')
    : path.join(appOutDir, 'resources')
  const catalog = require('node:child_process').spawnSync(process.execPath,
    [path.join(__dirname, 'scripts/omni/package.mjs'), resources],
    { stdio: 'inherit', timeout: 120000 })
  if (catalog.error || catalog.status !== 0) throw catalog.error ?? Error('Packaged OmniUI directory check failed')
  const run = require('node:child_process').spawnSync(process.execPath,
    [path.join(__dirname,'scripts/verify-memory-package.mjs'), resources],
    { stdio:'inherit', timeout:120000, env:{ ...process.env, AGENTOS_MEMORY_PRE_SIGN:'1' } })
  if (run.error || run.status !== 0) throw run.error ?? Error('Packaged AgentOS memory check failed')
}
module.exports = base;
