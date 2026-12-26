import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const { outputFiles } = await build({
  stdin: { contents: `
    export { RuntimeOnboardingDialog } from '../src/components/RuntimeOnboardingDialog'
    export { RuntimeWorkspace } from '../src/components/RuntimeWorkspace'
    export { I18nProvider } from '../src/i18n/i18n'
  `, resolveDir: import.meta.dirname },
  format: 'cjs', platform: 'node', packages: 'external', bundle: true, write: false,
  jsx: 'automatic', define: { 'import.meta.env': '{}', localStorage: 'testStorage' },
  logOverride: { 'duplicate-object-key': 'silent' },
})

function components(locale) {
  const mod = { exports: {} }
  Function('module', 'exports', 'require', 'testStorage', outputFiles[0].text)(
    mod, mod.exports, createRequire(import.meta.url), { getItem: () => locale })
  const { RuntimeOnboardingDialog, RuntimeWorkspace, I18nProvider } = mod.exports
  const render = (component, props) => renderToStaticMarkup(createElement(I18nProvider, null, createElement(component, props)))
  return {
    dialog: inspect => render(RuntimeOnboardingDialog, { chooserOpen: true, inspect }),
    workspace: (showToolbar, runtimeDevelopment) => render(RuntimeWorkspace, {
      tab: { title: 'Alpha', id: 'tab-a' }, definition: { id: 'a', name: 'Alpha', trustStatus: 'trusted', autoStart: true },
      runtime: { mode: 'static', status: 'ready', previewUrl: 'agentos-static://test/' }, showToolbar,
      runtimeDevelopment, onDevelopmentAction: () => {}, onResumeDevelopment: async () => {},
    }),
  }
}

for (const locale of ['zh', 'en']) {
  const { dialog, workspace } = components(locale)
  test(`UX-15 ${locale} explains the folder before picking and keeps trust exclusive to supported projects`, () => {
    const initial = dialog(null)
    assert.match(initial, /package\.json.*dist\/index\.html/)
    assert.match(initial, /runtime-choose-new/)
    const empty = dialog({ ok: false, code: 'package-json-missing' })
    const single = dialog({ ok: false, code: 'standalone-html' })
    assert.match(empty, locale === 'zh' ? /没有找到 package\.json/ : /No package\.json found/)
    assert.match(single, locale === 'zh' ? /找到了 index\.html，当前需要包含 package\.json/ : /Found index\.html.*package\.json/)
    assert.match(single, /runtime-supported-folders/)
    for (const markup of [empty, single]) {
      assert.match(markup, /runtime-repick/)
      assert.doesNotMatch(markup, /runtime-trust-confirm/)
    }
    const supported = dialog({ ok: true, name: 'Alpha', canonicalRoot: '/fixture' })
    assert.match(supported, /runtime-trust-confirm/)
    assert.match(supported, locale === 'zh' ? /信任并打开/ : /Trust and open/)
  })

  test(`UX-14 ${locale} keeps a distinct return control with and without a project sidebar`, () => {
    const live = { phase: 'live', canEnd: true, activeRunCount: 0, waitingPromptCount: 0 }
    for (const toolbar of [true, false]) {
      const html = workspace(toolbar, live)
      assert.equal(html.match(/runtime-resume-development/g)?.length, 1)
      assert.match(html, locale === 'zh' ? /返回修改窗口/ : /Return to editing window/)
      if (toolbar) assert.match(html, /runtime-end-development/)
      assert.doesNotMatch(workspace(toolbar, { ...live, phase: 'closed', canEnd: false }), /runtime-resume-development/)
    }
    assert.match(workspace(true, { ...live, phase: 'exit_requested', activeRunCount: 1, canEnd: false }),
      locale === 'zh' ? /返回修改窗口/ : /Return to editing window/)
  })
}
