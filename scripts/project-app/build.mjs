import { buildSync } from 'esbuild'
import { createHash } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { nativeFiles, pages } from '../../src/project-app/collection-entries.mjs'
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

// 只编译宿主自带的目录表，不在构建时发现或运行任何项目源码。
async function compileColumns(root, dir) {
  // 构建工具也支持不能直接导入 .ts 的 Node，仅读取固定的宿主声明。
  const catalog = buildSync({
    absWorkingDir: root, entryPoints: ['src/project-app/catalog.ts'], bundle: true,
    format: 'esm', platform: 'node', write: false,
  })
  const { projectAppTypes } = await import('data:text/javascript;base64,' +
    Buffer.from(catalog.outputFiles[0].contents).toString('base64'))
  const files = {}, columns = {}
  for (const { slug } of pages) {
    const entry = nativeFiles(slug)
    const file = 'client/' + slug + '.tsx'
    files[file] = entry['client/App.tsx']
    columns[file] = JSON.parse(entry['agentos.json']).permissions
  }
  const worker = new Worker(resolve(dir, 'compiler.cjs'), {
    workerData: { files, declarations: projectAppTypes, columns }, resourceLimits: { maxOldGenerationSizeMb: 384 },
  })
  const scripts = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { reject(new Error('栏目预编译超时')); void worker.terminate() }, 30_000)
    worker.once('error', reject)
    worker.once('message', result => result.error ? reject(new Error(result.error)) : resolve(result.scripts))
    worker.once('exit', () => { clearTimeout(timeout); reject(new Error('栏目编译器未返回结果')) })
  })
  const entries = pages.map(({ slug }) => {
    const script = scripts['client/' + slug + '.tsx']
    if (!script) throw Error('缺少编译后的栏目入口 ' + slug)
    const hash = createHash('sha256').update(JSON.stringify([nativeFiles(slug), script])).digest('hex')
    return [slug, { script, hash }]
  })
  writeFileSync(join(dir, 'lib', 'columns.json'), JSON.stringify(Object.fromEntries(entries)))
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
  const pack = 'integrations/intelligent-pages'
  const compiler = 'scripts/project-app/compiler.cjs'
  return {
    name: 'agentos-project-app',
    buildStart() {
      for (const file of [compiler, 'src/project-app/collection-entries.mjs', 'src/project-app/catalog.ts'])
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
      return compileColumns(root, dir)
    },
  }
}
