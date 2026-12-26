// This worker lives in the installed runtime, beside the matching esbuild binary.
// Only the host supplies loaders and plugins. Never import app build configs here.
const { parentPort, workerData } = require('node:worker_threads')
const { isBuiltin } = require('node:module')
const { readFileSync, realpathSync, existsSync, lstatSync, writeFileSync, mkdirSync } = require('node:fs')
const { join, relative, isAbsolute, sep, basename } = require('node:path')
const { build, stop } = require('./esbuild.cjs')

const { source, out, client } = workerData
const pkgFile = join(source, 'package.json')
const pkg = existsSync(pkgFile) ? JSON.parse(readFileSync(pkgFile, 'utf8')) : {}
const esm = client || pkg.type === 'module'
const entry = client ? (existsSync(join(source, 'main.tsx')) ? 'main.tsx' : 'main.ts') : 'index.ts'
const main = client ? 'main.js' : 'app-handler.' + (esm ? 'mjs' : 'cjs')
const assets = ['.png','.jpg','.jpeg','.gif','.webp','.svg','.ico','.avif','.woff','.woff2','.ttf','.otf','.wasm']
const dependencyNames = new Set([...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.optionalDependencies || {})])
const inside = (root, file) => {
  const rel = relative(root, file)
  return rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

// esbuild 默认会向上查找依赖。不能让某个应用通过相对路径、样式、裸包名或
// 文件链接把宿主、服务端源码和同级应用的文件打进 Web 包。
const scope = {
  name: 'app-scope',
  setup(builder) {
    if (client) {
      builder.onResolve({ filter: /^@agentos\/(sdk|ui)$/ }, ({ path }) => ({ path: path.slice(9) + '.js', namespace: 'host' }))
      builder.onLoad({ filter: /.*/, namespace: 'host' }, ({ path }) => ({
        contents: readFileSync(join(__dirname, 'web', path), 'utf8'),
        loader: path.endsWith('.css') ? 'css' : 'js', resolveDir: source,
      }))
      builder.onResolve({ filter: /^\.\/ui\.css$/, namespace: 'host' }, () => ({ path:'ui.css', namespace:'host' }))
    }
    builder.onResolve({ filter: /.*/ }, args => {
      const id = args.path
      if (args.kind === 'entry-point') return
      if (isAbsolute(id) || /^[a-zA-Z]:/.test(id)) throw Error('应用模块不支持绝对路径')
      if (id.startsWith('.')) {
        if (!inside(source, join(args.resolveDir, id))) throw Error('导入超出当前源码目录')
        return
      }
      if (client) {
        if (/^data:/i.test(id)) return
        if (/^[a-z]+:|^\/\//i.test(id)) throw Error('请从应用目录导入浏览器资源')
        return
      }
      if (isBuiltin(id)) return { path: id, external: true }
      const name = id.split('/').slice(0, id.startsWith('@') ? 2 : 1).join('/')
      if (dependencyNames.has(name) && existsSync(join(source, 'node_modules', name)) && !id.includes('..')) return {path:id, external:true}
      throw Error('后端仅支持相对导入、Node 内置模块和已安装的声明依赖')
    })
    builder.onLoad({ filter: /.*/, namespace: 'file' }, ({path}) => {
      if (!inside(source, realpathSync.native(path)) || !lstatSync(path).isFile()) throw Error('引用超出本应用目录')
    })
  },
}

async function bundle() {
  const result = await build({
    absWorkingDir: source, entryPoints:[join(source,entry)], bundle:true, write:false,
    platform: client ? 'browser' : 'node', format: esm ? 'esm' : 'cjs', logLevel:'silent',
    target: client ? 'chrome124' : 'node18', outfile:join(out, main), jsx:'automatic',
    plugins:[scope], tsconfigRaw: {compilerOptions:{}}, legalComments: 'inline',
    ...(client ? {
      define: { 'process.env.NODE_ENV': '"production"' },
      loader: {'.md':'text', '.csv':'text', '.txt':'text', ...Object.fromEntries(assets.map(ext => [ext, 'file']))},
      assetNames: 'assets/[hash]',
    } : {}),
  })
  for (const file of result.outputFiles) {
    if (!inside(out, file.path)) throw Error('构建结果目录无效')
    if (file.path !== join(out,main) && file.path !== join(out, 'main.css') && !inside(join(out, 'assets'), file.path))
      throw Error('不支持的构建产物')
    if (inside(join(out, 'assets'), file.path)) mkdirSync(join(out, 'assets'), {recursive:true})
    writeFileSync(file.path, file.contents, {flag:'wx'})
  }
  if (client) {
    const css = existsSync(join(out,'main.css')) ? '<link rel="stylesheet" href="/main.css">' : ''
    const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
      css + '</head><body><div id="root"></div><script type="module" src="/main.js"></script></body></html>'
    writeFileSync(join(out, 'index.html'), html, {flag:'wx'})
  }
}

bundle().then(() => parentPort.postMessage({ok:true}), error => {
  const diagnostic = error.errors?.[0]
  // 不回传构建堆栈、绝对路径、源码行和插件内部数据。
  const location = diagnostic?.location
  const prefix = location ? basename(location.file) + ':' + location.line + ':' + (location.column + 1) + ' ' : ''
  const message = diagnostic?.text || (error.code === 'EEXIST' ? '构建输出与已有文件冲突' : '编译器或构建输入无效')
  parentPort.postMessage({ok:false, message:prefix+message.slice(0,300)})
}).finally(stop)
