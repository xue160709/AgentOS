import { buildSync } from 'esbuild'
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

/** Everything needed for offline TSX development ships alongside the main process.
 * Only host source in this fixed build graph can define new privileged components.
 */
export function buildProjectAppRuntime(root) {
  const pack = 'integrations/intelligent-pages'
  const compiler = 'scripts/project-app/compiler.cjs'
  return {
    name: 'agentos-project-app',
    buildStart() { this.addWatchFile(resolve(root, compiler)) },
    writeBundle(output) {
      const dir = join(output.dir, 'project-app')
      mkdirSync(join(dir, 'lib'), { recursive: true })
      const inputs = [
        ...bundle(root, dir, 'guest', 'scripts/project-app/guest/index.js'),
        ...bundle(root, dir, 'worker', 'scripts/project-app/isolate/worker.js'),
      ]
      const worker = buildSync({
        absWorkingDir: root, entryPoints: [pack+'/reader-service/worker.mjs'], bundle: true,
        platform: 'node', target: 'node22.13', format: 'cjs', outfile: join(dir,'reader-worker.cjs'), metafile: true,
      })
      for (const file of new Set([...inputs, ...Object.keys(worker.metafile.inputs)])) this.addWatchFile?.(resolve(root,file))
      copyFileSync(resolve(root, pack,'LICENSE'), join(dir, 'LICENSE-IntelligentOS-APP.txt'))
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
