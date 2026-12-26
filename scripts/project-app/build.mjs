import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

function bundle(root, dir, name, entry) {
  const result = buildSync({
    absWorkingDir: root, entryPoints: [entry], bundle: true, format: 'iife', jsx: 'automatic',
    minify: true, outfile: name + '.js', write: false, target: 'chrome124',
    define: { 'process.env.NODE_ENV': '"production"' }, metafile: true,
    loader: { '.woff2':'dataurl', '.woff':'dataurl', '.ttf':'dataurl', '.svg':'dataurl', '.png':'dataurl' },
  })
  for (const file of result.outputFiles) writeFileSync(join(dir, name + (file.path.endsWith('.css') ? '.css' : '.js')), file.contents)
  return Object.keys(result.metafile.inputs).filter(f=>!f.startsWith('node_modules/'))
}

// The esbuild Node API is version-coupled to the native executable. Ship both
// outside asar to keep the compiler usable without a global esbuild install.
function packageWebBuilder(root, dir) {
  const hostRequire = createRequire(resolve(root, 'package.json'))
  const lib = join(dir, 'lib')
  const web = join(lib, 'web')
  const binary = process.platform === 'win32' ? 'esbuild.exe' : 'esbuild'
  const source = '@esbuild/' + process.platform + '-' + process.arch + '/' + (process.platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild')
  mkdirSync(web, { recursive: true })
  copyFileSync(hostRequire.resolve(source), join(lib, binary))
  copyFileSync(hostRequire.resolve('esbuild'), join(lib, 'esbuild.cjs'))
  copyFileSync(resolve(root, 'node_modules/esbuild/LICENSE.md'), join(lib, 'LICENSE-esbuild.md'))
  copyFileSync(resolve(root, 'scripts/project-app/bundle-v2.cjs'), join(lib, 'bundle-v2.cjs'))
  const result = buildSync({
    absWorkingDir: root, entryPoints: ['scripts/project-app/web/sdk.js', 'scripts/project-app/web/ui.jsx'],
    outdir: web, bundle: true, jsx: 'automatic', minify: true, format: 'esm', platform: 'browser',
    target: 'chrome124', external: ['react', 'react/*', '@agentos/sdk'], metafile: true,
  })
  // CSS is its own output in esbuild. Give the host module an explicit edge so
  // an unrelated app does not inherit the panel styles or need to import them.
  const ui = join(web, 'ui.js')
  writeFileSync(ui, 'import "./ui.css";\n' + readFileSync(ui, 'utf8'))
  return ['scripts/project-app/bundle-v2.cjs', ...Object.keys(result.metafile.inputs)]
}

/** Everything needed for offline TSX development ships alongside the main process.
 * Only host source in this fixed build graph can define new privileged components.
 */
export function buildProjectAppRuntime(root) {

  const compiler = 'scripts/project-app/compiler.cjs'
  return {
    name: 'agentos-project-app',
    buildStart() {
      for (const file of [compiler, 'src/project-app/catalog.ts'])
        this.addWatchFile(resolve(root, file))
    },
    writeBundle(output) {
      const dir = join(output.dir, 'project-app')
      mkdirSync(join(dir, 'lib'), { recursive: true })
      const inputs = [
        ...packageWebBuilder(root, dir),
        ...bundle(root, dir, 'guest', 'scripts/project-app/guest/index.js'),
        ...bundle(root, dir, 'worker', 'scripts/project-app/isolate/worker.js'),
      ]
      for (const file of new Set(inputs)) this.addWatchFile?.(resolve(root,file))
      const notices = ['react', 'react-reconciler', 'scheduler', 'quickjs-emscripten-core', '@jitl/quickjs-singlefile-browser-release-sync']
        .map(name => name + '\n' + readFileSync(resolve(root, 'node_modules', name, 'LICENSE'), 'utf8').trim())
      writeFileSync(join(dir, 'LICENSE-project-runtime.txt'), notices.join('\n\n') + '\n')
      copyFileSync(resolve(root, compiler), join(dir, 'compiler.cjs'))
      const lib = resolve(root, 'node_modules/typescript/lib')
      for (const f of readdirSync(lib)) {
        if (/^lib.*\.d\.ts$/.test(f) || f === 'typescript.js') copyFileSync(join(lib, f), join(dir, 'lib', f === 'typescript.js' ? 'typescript.cjs' : f))
      }
      for (const name of ['@types/react', '@types/node', 'csstype', 'undici-types']) {
        cpSync(resolve(root, 'node_modules', name), join(dir, 'types', name), { recursive: true })
      }
      copyFileSync(resolve(root, 'node_modules/typescript/LICENSE.txt'), join(dir, 'lib', 'LICENSE.txt'))

    },
  }
}
