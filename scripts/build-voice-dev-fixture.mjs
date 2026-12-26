// Build a separate test-only renderer with the development inspector enabled.
// The production renderer and the signed-in user's development server are not used.
import fs from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'
import { prepareCatalog } from './omni/prepare.mjs'

const dir = 'test-results/voice-reliability/dev'
fs.mkdirSync(dir, { recursive: true })
await prepareCatalog(dir)
// Keep the bridge in sync with the renderer without rebuilding or replacing a running app.
await build({
  entryPoints: ['electron/preload.ts'], bundle: true, platform: 'node', format: 'cjs',
  external: ['electron'], outfile: path.join(dir, 'preload.cjs'),
})
await build({
  entryPoints: { main: 'src/main.tsx', voice: 'src/voice-main.tsx', sdk: 'scripts/omni-sdk-fixture.tsx' },
  platform: 'browser',
  target: 'chrome120',
  bundle: true,
  format: 'esm',
  jsx: 'automatic',
  define: {
    'import.meta.env': JSON.stringify({ DEV: true, PROD: false }),
    'process.env.NODE_ENV': '"production"',
  },
  outdir: dir,
  loader: { '.woff': 'file', '.woff2': 'file', '.ttf': 'file' },
  logLevel: 'warning',
  plugins: [{
    name: 'voice-worklet-source',
    setup(build) {
      build.onLoad({ filter: /capture-worklet\.js$/ }, args => ({
        contents: fs.readFileSync(args.path, 'utf8'), loader: 'text',
      }))
    },
  }],
})

for (const id of ['main', 'voice', 'sdk']) {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  ${id === 'sdk' ? '' : '<link rel="stylesheet" href="./' + id + '.css">'}
  <script src="./${id}.js" type="module"></script>
</head>
<body><div id="${id === 'voice' ? 'voice-app' : 'app'}"></div></body>
</html>`
  fs.writeFileSync(path.join(dir, id === 'main' ? 'index.html' : id + '.html'), html)
}
