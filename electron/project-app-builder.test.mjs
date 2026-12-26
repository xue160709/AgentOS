import { strict as assert } from 'node:assert'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'
import { buildSync } from 'esbuild'

const { outputFiles } = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: `export * from './src/project-app/catalog.ts'
      export * from './src/project-app/contract.ts'
      export * from './electron/project-app/source.ts'`,
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
})
const {
  builderGuide, projectAppTypes, starterApp, projectAppCatalog, PROJECT_APP_METHODS, prepareProjectSpace, snapshotApp,
} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

test('AC-APP-002/003 the catalog explains both formats and hands build and high-risk actions to the host', () => {
  assert.match(projectAppCatalog('/project').skills[0].description, /Web/)
  for (const token of ['api: 1', 'api: 2', 'client/main.tsx', 'client/App.tsx', 'server/index.ts',
    'package-lock.json', '--package-lock-only', '--ignore-scripts', 'installScripts', '.agentos-build.json',
    'history', 'tools', 'agent.capabilities()', 'services/', 'ChatPanel', 'onResult', 'rootKey', 'agent.read(']) {
    assert.ok(builderGuide.includes(token), 'missing guide entry: ' + token)
  }
})

test('AC-APP-003 new templates ship the host API, existing hand edits are neither overwritten nor used for compilation', t => {
  const primary = realpathSync(mkdtempSync(resolve(tmpdir(), 'agentos-template-')))
  t.after(() => rmSync(primary, { recursive: true, force: true }))
  const input = { type: 'project.configure', paths: [primary], name: '示例', home: 'create' }
  const { root } = prepareProjectSpace(input).home
  const initial = snapshotApp(root)
  const guide = resolve(root, '.agents/skills/agentos-app-builder/SKILL.md')
  const types = resolve(root, 'agentos.d.ts')
  assert.equal(readFileSync(guide, 'utf8'), builderGuide + '\n')
  assert.equal(readFileSync(types, 'utf8'), projectAppTypes + '\n')
  writeFileSync(guide, '旧版自定义说明')
  writeFileSync(types, 'export type Preserve = true')
  assert.equal(prepareProjectSpace(input).home.root, root)
  assert.deepEqual(snapshotApp(root), initial)
  assert.equal(readFileSync(guide, 'utf8'), '旧版自定义说明')
  assert.equal(readFileSync(types, 'utf8'), 'export type Preserve = true')
})

test('AC-APP-020 all SDK declarations, five presentation modes, the headless guide and the old starter compile together', () => {
  const snippets = [...builderGuide.matchAll(/```tsx?\n([\s\S]*?)\n```/g)].map(m => m[1])
  assert.ok(snippets.length > 0, 'the guide should include type-checked usage')
  const publicMethods = Object.keys(PROJECT_APP_METHODS).filter(m => !/^(reading|writing)\./.test(m))
  const models = ['ServicePlan', 'AppTarget', 'AppDiscovery', 'AppRunInput', 'AppRunStatus',
    'AppPublicLine', 'AppRun', 'AppWidgetProps', 'AppAgentSDK']
  const check = `
    import type * as Host from './src/project-app/extensions'
    import * as sdk from '@agentos/sdk'
    import { ChatPanel } from '@agentos/ui'
    import type { ComponentProps } from 'react'
    type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
    type Assert<T extends true> = T
    ${models.map(name => 'type Check' + name + ' = Assert<Equal<Host.' + name + ', sdk.' + name + '>>').join('\n')}
    type Widget = Assert<Equal<ComponentProps<typeof ChatPanel>, Host.AppWidgetProps>>
    type Agent = Assert<Equal<typeof sdk.agent, Host.AppAgentSDK>>
    ${publicMethods.map(method => 'void sdk.' + method).join('\n')}
    // @ts-expect-error private host interfaces must stay out of guest declarations
    void sdk.writing
    // @ts-expect-error private host interfaces must stay out of guest declarations
    void sdk.reading
    export const forms = (input: sdk.AppRunInput) => <>${['direct', 'sidebar', 'floating', 'inline', 'window']
      .map(mode => '<ChatPanel mode="' + mode + '" input={input} onResult={text => text.toUpperCase()} />').join('')}</>
  `
  // 在内存中编译，避免写入项目目录或读取项目作者自带的声明。
  const files = new Map([['agentos.d.ts', projectAppTypes], ['check.tsx', check], ['basic.tsx', starterApp],
    ...snippets.map((s, i) => ['guide-' + i + '.tsx', s])].map(([f, value]) => [resolve(f), value]))
  const options = {
    strict: true, noEmit: true, skipLibCheck: false, types: [], jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  }
  const host = ts.createCompilerHost(options)
  const read = host.readFile
  host.readFile = file => files.get(file) ?? read(file)
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram([...files.keys()], options, host))
  assert.equal(ts.formatDiagnostics(diagnostics, host), '')
})
