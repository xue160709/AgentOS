// No application code runs in the compiler. Only the in-memory snapshot and host stubs are readable.
const ts = require('./lib/typescript.cjs')
const { parentPort, workerData } = require('node:worker_threads')
const path = require('node:path')
const { files, declarations, columns } = workerData
const grants = new Set(JSON.parse(files['agentos.json'] || '{}').permissions || [])
const root = path.join(__dirname, 'source')
const normalize = file => path.resolve(file).replace(/\\/g, '/')
const local = file => normalize(path.join(root, file))
const source = new Map(Object.entries(files).filter(([file]) => /\.tsx?$/.test(file)).map(([file, contents]) => [local(file), contents]))
source.set(local('agentos.d.ts'), declarations)
// 构建时将随包栏目放入同一个 TS Program，各自独立检查入口与权限。
// 普通项目仅提供 files 与 declarations，不能通过应用清单选择此模式。
source.set(local('entry.ts'), columns ? Object.keys(columns).map((file, i) =>
  `import App${i} from './${file.slice(0,-4)}'\nconst entry${i}: import('react').ComponentType = App${i}\n`
).join('') : "import App from './client/App'\nconst entry: import('react').ComponentType = App\n")
const sdk = new Set(['react', '@agentos/ui', '@agentos/sdk'])
const blocked = new Set(['document','window','location','parent','opener','top','self','globalThis','fetch','navigator','localStorage',
  'indexedDB','history','Worker','WebSocket','XMLHttpRequest','require','module','exports','eval','Function','Reflect','createElement',
  'createPortal','cloneElement','dangerouslySetInnerHTML','setAttribute','innerHTML','className','style','postMessage','importScripts'])
const unavailableGlobals = new Set(['parent','top','self','location','history','Intl','URL','URLSearchParams','crypto',
  'performance','TextEncoder','TextDecoder','structuredClone','requestAnimationFrame','cancelAnimationFrame','atob','btoa',
  'File','FileReader','Blob','MessageChannel','BroadcastChannel','EventSource','FormData','Headers','caches','sessionStorage',
  'Audio','Image','HTMLElement','alert','confirm','prompt','WebAssembly'])
const approved = file => ['lib','types'].some(dir => normalize(file).startsWith(normalize(path.join(__dirname, dir)) + '/'))
const packages = files['server/package.json'] ? Object.keys(JSON.parse(files['server/package.json']).dependencies || {}) : []
if (files['server/index.ts']) {
  source.set(local('backend.ts'), "import handle from './server/index'\nconst method: (name:string, input:unknown) => unknown = handle\n")
  source.set(local('deps.d.ts'), packages.map(pkg => 'declare module ' + JSON.stringify(pkg)).join('\n'))
}
function validate(tree, server, checker) {
  const allowed = columns ? new Set(columns[normalize(tree.fileName).slice(local('').length + 1)]) : grants
  function visit(n) {
    const fail = why => {
      const pos = tree.getLineAndCharacterOfPosition(n.getStart(tree))
      throw new Error(path.relative(root, tree.fileName) + ':' + (pos.line+1) + ':' + (pos.character+1) + ' ' + why)
    }
    if (n.moduleSpecifier) {
      const dep = n.moduleSpecifier.text
      if (server) {
        if (!dep.startsWith('node:') && !packages.includes(dep)) fail('后端仅支持 node: 与已声明依赖 ' + dep)
      } else if (!sdk.has(dep)) {
        const resolved = normalize(path.join(path.dirname(tree.fileName), dep))
        if (!/^\.{1,2}\/[a-zA-Z0-9_./-]+$/.test(dep) || !resolved.startsWith(local('client') + '/') ||
          !(source.has(resolved + '.ts') || source.has(resolved + '.tsx'))) fail('不支持的前端导入 ' + dep)
      }
    }
    if (!server) {
      if (ts.isIdentifier(n) && blocked.has(n.text) && !unavailableGlobals.has(n.text)) fail('仅使用 AgentOS 组件和 SDK，禁止 ' + n.text)
      if (ts.isIdentifier(n) && unavailableGlobals.has(n.text)) {
        // Local data fields such as watering.history are not window.history.
        const symbol = ts.isShorthandPropertyAssignment(n.parent)
          ? checker.getShorthandAssignmentValueSymbol(n.parent)
          : checker.getSymbolAtLocation(n)
        const property = (ts.isPropertyAccessExpression(n.parent) || ts.isPropertyAssignment(n.parent) ||
          ts.isPropertySignature(n.parent) || ts.isBindingElement(n.parent)) &&
          (n.parent.name === n || n.parent.propertyName === n)
        const local = symbol?.declarations?.some(decl => source.has(normalize(decl.getSourceFile().fileName)))
        if (!property && !local) fail('不支持直接操作浏览器或使用此全局变量 ' + n.text)
      }
      if (ts.isImportSpecifier(n) && n.parent.parent.parent.moduleSpecifier?.text === '@agentos/ui') {
        const item = (n.propertyName || n.name).text
        const required = item === 'Reader' ? 'reading' : item === 'Writing' ? 'writing' : item === 'ChatPanel' ? 'agent' : null
        if (required && !allowed.has(required)) fail(item + ' 组件需要在 agentos.json 的 permissions 中声明 ' + required)
      }
      if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
        const type = checker.getTypeAtLocation(n.tagName)
        if (!/^[A-Z]/.test(n.tagName.getText(tree)) || (type.isUnion() ? type.types : [type]).some(t => t.flags & ts.TypeFlags.StringLike))
          fail('不支持 HTML 标签，请使用 @agentos/ui')
      }
      if (ts.isJsxSpreadAttribute(n)) fail('请显式传入组件属性')
      if (ts.isImportEqualsDeclaration(n) || n.kind === ts.SyntaxKind.ImportKeyword || ts.isMetaProperty(n)) fail('不支持动态加载代码')
      if (ts.isStringLiteralLike(n) && /(?:^|\s)(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|(?:rgb|hsl)a?\()/i.test(n.text)) fail('请使用主题语义，不要硬编码颜色')
    }
    ts.forEachChild(n, visit)
  }
  if (tree.referencedFiles.length || tree.typeReferenceDirectives.length || tree.libReferenceDirectives.length ||
      /@ts-(?:nocheck|ignore|expect-error)/i.test(tree.text)) throw new Error('不支持外部类型引用或跳过类型检查')
  visit(tree)
}
function compile(server) {
  const options = {
    target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Node10,
    strict: true, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, skipLibCheck: true, noEmitOnError: true,
    baseUrl: path.join(__dirname,'types'), paths: { react: ['@types/react/index.d.ts'], 'react/*': ['@types/react/*'] },
    types: server ? ['node'] : [], typeRoots: [path.join(__dirname,'types/@types')], lib: server ? ['lib.es2022.d.ts'] : ['lib.es2022.d.ts','lib.dom.d.ts'],
  }
  const host = ts.createCompilerHost(options)
  const read = host.readFile, exists = host.fileExists, dir = host.directoryExists
  host.readFile = f => source.get(normalize(f)) ?? (approved(f) ? read(f) : undefined)
  host.fileExists = f => source.has(normalize(f)) || (approved(f) && exists(f))
  host.directoryExists = f => [...source.keys()].some(s => s.startsWith(normalize(f) + '/')) || (approved(path.join(f, 'x')) && dir(f))
  host.realpath = normalize
  host.getCurrentDirectory = () => root
  const names = [...source.keys()].filter(f => /^(?:server\/|deps\.d|backend\.ts)/.test(f.slice(local('').length + 1)) === server)
  const program = ts.createProgram(names, options, host)
  for (const file of names) {
    const tree = program.getSourceFile(file)
    if (!tree) throw new Error('文件无法解析 ' + file)
    if (/^(?:client|server)\//.test(file.slice(local('').length+1))) validate(tree, server, program.getTypeChecker())
  }
  const errors = ts.getPreEmitDiagnostics(program)
  if (errors.length) throw new Error(ts.formatDiagnostics(errors.slice(0, 6), host).slice(0, 2000))
  const out = {}
  const result = program.emit(undefined, (file, body) => {
    const key = normalize(file).slice(local('').length + 1).replace(/\.js$/, '')
    if (/^(?:client|server)\//.test(key)) out[key] = body
  })
  if (result.emitSkipped) throw new Error('编译失败')
  return out
}
function clientScript(client) {
  if (!client['client/App']) throw new Error('缺少 client/App.tsx')
  const code = Object.entries(client).map(([name, body]) => JSON.stringify(name) + ':function(require,module,exports){\n' + body + '\n}').join(',\n')
  return 'globalThis.startProjectApp({\n' + code + '\n});'
}
try {
  const client = compile(false)
  if (columns) {
    const scripts = Object.fromEntries(Object.keys(columns).map(file =>
      [file, clientScript({ 'client/App': client[file.slice(0,-4)] })]))
    parentPort.postMessage({ scripts })
  } else {
    const server = files['server/index.ts'] ? compile(true)['server/index'] : undefined
    parentPort.postMessage({ script: clientScript(client), server })
  }
} catch (failure) {
  parentPort.postMessage({ error: String(failure.message || failure).slice(0, 2000) })
}
