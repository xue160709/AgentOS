import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const root = resolve(import.meta.dirname, '..')

function loadDesktopSeamContract() {
  const modulePath = resolve(root, 'src/desktop-seam.ts')
  const source = readFileSync(modulePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: modulePath,
  })
  const module = { exports: {} }
  Function('exports', 'module', 'require', outputText)(module.exports, module, require)
  return module.exports
}

test('Desktop seam exposes only named adapters to the renderer', () => {
  const preload = readFileSync(resolve(root, 'electron/preload.ts'), 'utf8')
  const windowTypes = readFileSync(resolve(root, 'electron/electron-env.d.ts'), 'utf8')

  assert.doesNotMatch(preload, /exposeInMainWorld\(['"]ipcRenderer['"]/)
  assert.doesNotMatch(windowTypes, /\bipcRenderer\s*:/)
  assert.match(preload, /satisfies DesktopAPI/)
  assert.match(windowTypes, /desktop\?: DesktopAPI/)
})

test('Desktop interface does not leak generic IPC primitives', () => {
  const desktopInterface = readFileSync(resolve(root, 'src/desktop-api.ts'), 'utf8')

  assert.doesNotMatch(desktopInterface, /^\s*(invoke|send|on|off)\??\s*:/m)
  assert.match(desktopInterface, /export type DesktopAPI/)
})

test('Project Chat production composition is Main-only and preserves legacy rollback handlers', () => {
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  const runner = readFileSync(resolve(root, 'electron/claude-agent-runner.ts'), 'utf8')

  assert.match(main, /const PROJECT_CHAT_BROKER_V2_ENABLED = projectChatBrokerV2Enabled\(process\.env\)/)
  assert.match(main, /createProjectChatIpcRouter|RendererCapabilityRegistry|ProjectChatBroker/)
  const submitHandler = main.slice(main.indexOf("ipcMain.handle('claude-chat:submit'"), main.indexOf("ipcMain.handle('claude-chat:cancel'"))
  assert.match(submitHandler, /preflightChat\(safePayload\) \?\? await prepareChat\(safePayload\.modelPick\)\s+if \(issue\) throw new Error\(issue\)\s+return getClaudeAgentRunner\(\)\.submit\(safePayload\)/)
  const stripped = submitHandler.match(/const \{([^{}]+)\.\.\.safePayload \} = payload/)
  assert.ok(stripped, 'the raw renderer payload must be filtered')
  for (const field of ['projectId','projectRuntimePrompt','runtimeRoot','projectApp','additionalDirectories','offlineDirectoryCount']) {
    assert.match(stripped[1], new RegExp('\\b' + field + ':\\s*_\\w+'))
  }
  assert.match(main, /ipcMain\.handle\('claude-chat:cancel',[\s\S]{0,120}getClaudeAgentRunner\(\)\.cancel\(requestId\)/)
  assert.match(main, /ipcMain\.handle\('claude-chat:new-thread',[\s\S]{0,120}getClaudeAgentRunner\(\)\.newThread\(threadId\)/)
  assert.match(main, /ipcMain\.handle\('claude-chat:answer-permission-request',[\s\S]{0,140}getClaudeAgentRunner\(\)\.answerPermissionRequest\(payload\)/)
  assert.match(main, /new ClaudeAgentRunner\(\s*claudeChatEventMultiplexer/)
  assert.doesNotMatch(runner, /requestId\s*->\s*\{/)
})

test('Runtime Chat creation is composed through the Project Chat seam and targets the dedicated window', () => {
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  // Project app replies and Runtime creation now share the same window selection path.
  const select = main.slice(main.indexOf('const selectProjectThread ='), main.indexOf('openWritingChat = selectProjectThread'))
  assert.match(select, /viewStateStore\.save\(\{ projectId, patch: \{ selectedThreadId: threadId \} \}\)[\s\S]{0,120}manager\.open\(projectId\)[\s\S]{0,360}type: 'select-thread', projectId, threadId/)
  assert.match(main, /startProjectRuntimeChat: async \(projectId: string\) => \{[\s\S]{0,600}broker\.createThread\([\s\S]{0,250}await selectProjectThread\(projectId, threadId\)[\s\S]{0,120}broker\.submitRun\([\s\S]{0,140}\{ projectRuntimePrompt: true \}/)
})

test('Runtime development cutover keeps scopes independent and conflicts only at the Main-owned root lease', () => {
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  const contract = readFileSync(resolve(root, 'src/runtime-development-contract.ts'), 'utf8')
  const openStart = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.openRuntimeDevelopment')
  const focusStart = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.focusRuntimeDevelopmentConflict', openStart)
  const focusEnd = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.endRuntimeDevelopment', focusStart)
  const openHandler = main.slice(openStart, focusStart)
  const focusHandler = main.slice(focusStart, focusEnd)

  assert.match(contract, /\{ kind: 'project-runtime'; projectId: string; mountId: string \}/)
  assert.match(contract, /\{ kind: 'workspace-runtime'; workspaceTabId: string \}/)
  assert.match(main, /projectRuntimeScopeId\(projectId\)/)
  assert.match(main, /workspaceRuntimeScopeId\(definition\.id\)/)
  assert.match(openHandler, /runChatWorkspaceOperation\(async \(\) => resolveRuntimeDevelopmentTarget\(rawTarget, getChatWorkspaceStore\(\)\.read\(\)\)\)/)
  assert.match(openHandler, /getByRoot\(definition\?\.canonicalRoot \?\? scope\.runtimeRoot\)/)
  assert.match(openHandler, /currentLease\.runtimeScopeId !== resolvedTarget\.runtimeScopeId/)
  assert.doesNotMatch(openHandler, /activeProjectId\s*:|activeWorkspaceTabId\s*:/)
  assert.match(focusHandler, /runtimeDevelopmentConflictTokens\.delete\(rawToken\)/)
  assert.match(focusHandler, /target\.show\(\); target\.focus\(\)/)
  assert.doesNotMatch(focusHandler, /activeProjectId|activeWorkspaceTabId|save\(/)
  assert.match(main, /mainWindow\.webContents\.send\(DESKTOP_EVENT_CHANNELS\.onRuntimeDevelopmentEvent, \{ type: 'snapshot', snapshot \}\)/)
})

test('Main uses one workspace coordinator and locks the Runtime trust commit before fresh read/save', () => {
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  assert.match(main, /import \{ ChatWorkspaceCoordinator \} from '\.\/chat-workspace-coordinator'/)
  assert.match(main, /chatWorkspaceCoordinator = new ChatWorkspaceCoordinator\(\)/)
  assert.match(main, /if \(!chatWorkspaceCoordinator\) throw new Error\('Chat workspace coordinator is not ready\.'\)/)
  assert.match(main, /return chatWorkspaceCoordinator\.runExclusive\(operation\)/)
  assert.doesNotMatch(main, /chatWorkspaceOperationChain/)
  const trustStart = main.indexOf('const resolveProjectRuntime')
  const trustEnd = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.ensureProjectRuntime', trustStart)
  const trust = main.slice(trustStart, trustEnd)
  assert.ok(trust.indexOf('await runChatWorkspaceOperation') < trust.indexOf('await getChatWorkspaceStore().save(proposed)'))
  assert.ok(trust.indexOf('const lockedState = getChatWorkspaceStore().read()') < trust.indexOf('await getChatWorkspaceStore().save(proposed)'))
  assert.match(trust, /lockedProject\.path !== project\.path/)
  assert.match(trust, /if \(!committed\.ok\) \{[\s\S]{0,180}localAppTrustStore\?\.revoke\(inspected\.canonicalRoot\)/)
  const source = ts.createSourceFile('main.ts', main, ts.ScriptTarget.ES2020, true)
  const saves = []
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'save' && ts.isCallExpression(node.expression.expression) && ts.isIdentifier(node.expression.expression.expression) && node.expression.expression.expression.text === 'getChatWorkspaceStore') saves.push(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  // 8th save: the `FIX-WS-01` workspace command handler.
  // 9th save: the `R4-03` serve-override handler.
  assert.equal(saves.length, 9)
  for (const save of saves) {
    let parent = save.parent; let wrapped = false
    while (parent) {
      if ((ts.isArrowFunction(parent) || ts.isFunctionExpression(parent)) && ts.isCallExpression(parent.parent) && ts.isIdentifier(parent.parent.expression) && parent.parent.expression.text === 'runChatWorkspaceOperation' && parent.parent.arguments.includes(parent)) { wrapped = true; break }
      parent = parent.parent
    }
    assert.equal(wrapped, true, 'every workspace save is inside a runChatWorkspaceOperation callback')
  }
})

test('runtime scoped services remain authority-free while Main composes them', () => {
  const service = readFileSync(resolve(root, 'electron/project-chat-runtime-services.ts'), 'utf8')
  const presence = readFileSync(resolve(root, 'electron/project-chat-presence.ts'), 'utf8')
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  assert.doesNotMatch(service, /\bipcMain\b|\bBrowserWindow\b|from ['"]\.\/main['"]|process\.env|\bwindow\b/)
  assert.doesNotMatch(presence, /\bipcMain\b|\bBrowserWindow\b|from ['"]\.\/main['"]|process\.env/)
  assert.match(main, /createProjectChatScopedReadCollaborator|createProjectChatBrokerRunnerAdapter|ProjectChatPresenceRegistry/)
  assert.match(main, /queueMicrotask\(\(\) => projectChatBroker\?\.broadcastProjectSnapshot/)
  assert.match(main, /type: 'open-project-preview', projectId/)
})

test('Desktop seam contract drives preload forwarding and main registration', () => {
  const {
    DESKTOP_EVENT_CHANNELS,
    DESKTOP_INVOKE_CHANNELS,
    DESKTOP_STATIC_CAPABILITIES,
  } = loadDesktopSeamContract()
  const preload = readFileSync(resolve(root, 'electron/preload.ts'), 'utf8')
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  const appUpdater = readFileSync(resolve(root, 'electron/app-updater.ts'), 'utf8')
  const speechRecognition = readFileSync(resolve(root, 'electron/speech-recognition.ts'), 'utf8')
  const registrationSource = `${main}\n${appUpdater}`
  const eventProducerSource = `${main}\n${appUpdater}\n${speechRecognition}`

  assert.deepEqual(DESKTOP_STATIC_CAPABILITIES, ['platform', 'isDevRuntime', 'windowEffects'])
  assert.equal(DESKTOP_INVOKE_CHANNELS.getAppVersion, DESKTOP_INVOKE_CHANNELS.getAppUpdaterState)
  assert.equal(DESKTOP_INVOKE_CHANNELS.createWorkspaceTab, 'desktop:workspace-tab:create')
  assert.equal(DESKTOP_INVOKE_CHANNELS.openWorkspaceTab, 'desktop:workspace-tab:open')
  assert.equal(DESKTOP_INVOKE_CHANNELS.closeWorkspaceTab, 'desktop:workspace-tab:close')

  for (const capability of Object.keys(DESKTOP_INVOKE_CHANNELS)) {
    assert.match(preload, new RegExp(`DESKTOP_INVOKE_CHANNELS\\.${capability}\\b`), `preload forwards ${capability}`)
    if (capability !== 'getAppVersion' && !['inspectLocalAppDirectory', 'trustLocalAppDirectory', 'createLocalApp', 'openLocalAppTab', 'closeLocalAppTab', 'relocateLocalApp', 'revokeLocalAppTrust', 'getLocalAppRuntime', 'startLocalAppRuntime', 'stopLocalAppRuntime', 'releaseLocalAppRuntime', 'restartLocalAppRuntime', 'buildLocalAppRuntime', 'cancelLocalAppRuntimeBuild', 'createLocalAppPreview', 'setLocalAppPreviewBounds', 'setLocalAppPreviewVisible', 'reloadLocalAppPreview', 'closeLocalAppPreview', 'inspectRuntimeDirectory', 'trustRuntimeDirectory', 'createWorkspaceTab', 'openWorkspaceTab', 'closeWorkspaceTab', 'renameWorkspaceTab', 'relocateRuntime', 'revokeRuntimeTrust', 'getRuntime', 'startRuntime', 'stopRuntime', 'releaseRuntime', 'restartRuntime', 'buildRuntime', 'cancelRuntimeBuild', 'startRuntimeDevelopment', 'createRuntimePreview', 'setRuntimePreviewBounds', 'setRuntimePreviewVisible', 'navigateRuntimePreview', 'reloadRuntimePreview', 'closeRuntimePreview', 'ensureProjectRuntime', 'trustProjectRuntime'].includes(capability)) {
      assert.match(registrationSource, new RegExp(`DESKTOP_INVOKE_CHANNELS\\.${capability}\\b`), `main registers ${capability}`)
    }
  }

  for (const capability of Object.keys(DESKTOP_EVENT_CHANNELS)) {
    assert.match(preload, new RegExp(`DESKTOP_EVENT_CHANNELS\\.${capability}\\b`), `preload subscribes ${capability}`)
    if (!['onRuntimeEvent', 'onLocalAppRuntimeEvent'].includes(capability)) assert.match(eventProducerSource, new RegExp(`DESKTOP_EVENT_CHANNELS\\.${capability}\\b`), `main emits ${capability}`)
  }

  assert.doesNotMatch(preload, /ipcRenderer\.invoke\(['"](?:desktop|desktop-preferences|chat-workspace|app-updater):/)
  assert.doesNotMatch(registrationSource, /ipcMain\.handle\(['"](?:desktop|desktop-preferences|chat-workspace|app-updater):/)
})

test('Static build keeps last-good Preview alive and cancellation uses the build seam', () => {
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  const buildStart = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.buildRuntime')
  const buildEnd = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.cancelRuntimeBuild', buildStart)
  assert.ok(buildStart >= 0 && buildEnd > buildStart)
  const buildHandler = main.slice(buildStart, buildEnd)
  // `C-RSM-501`: the entry hands the intent to the Manager's serve ladder and
  // never stops the runtime or closes its Preview first, so whatever is being
  // viewed stays up while it is rebuilt.
  assert.match(buildHandler, /localAppRuntimeManager\.refresh\(id\)/)
  assert.doesNotMatch(buildHandler, /closeForLocalApp\(id\)/)
  assert.doesNotMatch(buildHandler, /localAppRuntimeManager\.stop\(id/)
  assert.doesNotMatch(main, /protocol\.handle\(STATIC_PREVIEW_SCHEME, \(request\) => staticPreviewResponse\(request, staticRegistry\)\)/)
  assert.match(buildHandler, /runtime\.buildStatus === 'build_failed'/)

  const runtime = readFileSync(resolve(root, 'electron/local-app-runtime/child-process.ts'), 'utf8')
  assert.match(runtime, /detached: process\.platform !== 'win32'/)
  const workspace = readFileSync(resolve(root, 'src/components/RuntimeWorkspace.tsx'), 'utf8')
  // `C-RSM-504`: the workbench derives everything from one projection and
  // shows no build, rebuild, restart or stop controls; failures get a single
  // retry (through the serve ladder) plus logs.
  assert.match(workspace, /runtimeWorkbenchState\(runtime\)/)
  assert.match(workspace, /data-testid="runtime-update-failed"/)
  assert.match(workspace, /testId: 'runtime-retry'/)
  assert.doesNotMatch(workspace, /runtime\.rebuild|runtime\.build'|runtime\.restart|runtime-cancel-build|runtime-stop/)
  const shellWorkspace = readFileSync(resolve(root, 'src/components/AppShellWorkspace.tsx'), 'utf8')
  assert.match(shellWorkspace, /runtime-open-development/)
  assert.doesNotMatch(shellWorkspace, /data-testid="runtime-build"/)
  const sidebar = readFileSync(resolve(root, 'src/components/AppShellSidebar.tsx'), 'utf8')
  assert.match(sidebar, /id: 'runtime-tab-development'[\s\S]*?onRuntimeDevelopmentAction\(tab, development\)/)
  // `C-RSM-505`: no build/refresh items; process controls only while troubleshooting.
  assert.doesNotMatch(sidebar, /id: 'runtime-tab-build'|id: 'runtime-tab-refresh'/)
  assert.match(sidebar, /const troubleshootItems: ContextMenuItem\[\] = troubleshoot \?/)
  const appShell = readFileSync(resolve(root, 'src/components/AppShell.tsx'), 'utf8')
  assert.match(appShell, /onRuntimeDevelopmentAction=\{activeWorkspaceTab \?[\s\S]*?kind: 'workspace-runtime', workspaceTabId: activeWorkspaceTab\.id/)
  assert.doesNotMatch(appShell, /startLocalAppDevelopment|openWorkspaceTabProjectChat/)
  const projectHome = readFileSync(resolve(root, 'src/components/chat/ProjectHomeRuntimeView.tsx'), 'utf8')
  assert.match(projectHome, /project-runtime-cancel-build/)
  assert.match(projectHome, /onCancelBuild \?\? controller\.onStop/)
  const preview = readFileSync(resolve(root, 'src/components/RuntimePreview.tsx'), 'utf8')
  assert.match(preview, /'building', 'build_failed'/)
  assert.doesNotMatch(preview, /runtime\?\.buildStatus, runtime\?\.mode/)
})

test('Local App Tab close is Main-authoritative and releases side effects only after readback', () => {
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  const start = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.closeWorkspaceTab')
  const end = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.trustRuntimeDirectory', start)
  assert.ok(start >= 0 && end > start)
  const handler = main.slice(start, end)
  assert.match(handler, /runChatWorkspaceOperation/)
  assert.match(handler, /rawExpectedRevision/)
  assert.match(handler, /activeWorkspaceTabId/)
  assert.match(handler, /persisted\.workspaceTabs\.some\(\(item\) => item\.id === tabId\)/)
  assert.ok(handler.indexOf('await getChatWorkspaceStore().save(proposed)') < handler.indexOf('const persisted = getChatWorkspaceStore().read()'))
  assert.ok(handler.indexOf('const persisted = getChatWorkspaceStore().read()') < handler.indexOf('await localAppPreviewManager?.closeForTab'))
  assert.ok(handler.indexOf('await localAppPreviewManager?.closeForTab') < handler.indexOf('localAppRuntimeManager?.release'))
  assert.match(handler, /localAppRuntimeManager\?\.release\(committed\.runtimeDefinitionId, `tab:\$\{committed\.tabId\}`\)/)
  assert.match(handler, /code: 'workspace-save-failed'/)
  const saveFailure = handler.slice(handler.indexOf("code: 'workspace-save-failed'"), handler.indexOf('if (!committed.ok)'))
  assert.doesNotMatch(saveFailure, /closeForTab|\.release\(/)

  const appShell = readFileSync(resolve(root, 'src/components/AppShell.tsx'), 'utf8')
  const closeStart = appShell.indexOf('const closeLocalAppTab')
  const closeEnd = appShell.indexOf('const renameLocalAppTab', closeStart)
  const closeFlow = appShell.slice(closeStart, closeEnd)
  assert.ok(closeFlow.indexOf('await workspaceSession.flush()') < closeFlow.indexOf('await window.desktop.getChatWorkspace()'))
  assert.ok(closeFlow.indexOf('await window.desktop.getChatWorkspace()') < closeFlow.indexOf('window.desktop.closeWorkspaceTab('))
  assert.ok(closeFlow.indexOf('window.desktop.closeWorkspaceTab(') < closeFlow.indexOf('flushSync(() => adoptAuthoritativeSnapshot(result.workspace))'))
  assert.ok(closeFlow.indexOf('flushSync(() => adoptAuthoritativeSnapshot(result.workspace))') < closeFlow.indexOf('persistChatWorkspaceStateToLocalStorage(result.workspace)'))
  assert.doesNotMatch(closeFlow, /releaseLocalAppRuntime/)
  const cleanupStart = appShell.indexOf('// --- Autosave through Workspace Session')
  const cleanupEnd = appShell.indexOf('// --- Routing helper', cleanupStart)
  assert.match(appShell.slice(cleanupStart, cleanupEnd), /workspaceSession\.flush\(\)\.catch/)
  assert.doesNotMatch(appShell.slice(cleanupStart, cleanupEnd), /workspaceSession\.close\(\)/)
})

test('Local App chooser opens existing tabs through the authoritative Main commit before Runtime attach', () => {
  const appShell = readFileSync(resolve(root, 'src/components/AppShell.tsx'), 'utf8')
  const openFlowStart = appShell.indexOf('const openExistingLocalApp')
  const openFlowEnd = appShell.indexOf('const stopLocalApp', openFlowStart)
  const openFlow = appShell.slice(openFlowStart, openFlowEnd)
  assert.ok(openFlow.indexOf('await workspaceSession.flush()') < openFlow.indexOf('await window.desktop.getChatWorkspace()'))
  assert.ok(openFlow.indexOf('await window.desktop.getChatWorkspace()') < openFlow.indexOf('window.desktop.openWorkspaceTab('))
  assert.ok(openFlow.indexOf('adoptAuthoritativeSnapshot(result.workspace)') < openFlow.indexOf('startLocalApp(result.definition.id'))
  assert.match(appShell, /await hideActiveLocalAppPreview\(\)[\s\S]{0,120}setLocalAppChooserOpen\(true\)/)
  assert.doesNotMatch(appShell, /onChooseNew=\{\(\) => \{ setLocalAppChooserOpen\(false\); void inspectLocalApp\(\) \}\}/)
  const preview = readFileSync(resolve(root, 'src/components/RuntimePreview.tsx'), 'utf8')
  assert.match(preview, /setRuntimePreviewVisible\?\.\(previewId, false\)/)
  // A stale tab captured by a closing dialog must never re-show its native view.
  assert.doesNotMatch(appShell, /setRuntimePreviewVisible\?\.\([^,]+, true\)|setActiveLocalAppPreviewVisible\(true\)/)
  assert.match(preview, /\.project-settings-dialog\[open\]/)
  assert.match(preview, /\.project-runs-dialog\[open\]/)
  assert.doesNotMatch(preview, /closeRuntimePreview\?\.\(previewId\)/)
  const projectHomeRuntime = readFileSync(resolve(root, 'src/components/chat/ProjectHomeRuntimeView.tsx'), 'utf8')
  assert.doesNotMatch(appShell, /openProjectRuntimeTab/)
  assert.doesNotMatch(projectHomeRuntime, /onOpenTab|project-runtime-open-tab/)
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  const openWorkspaceTab = main.slice(main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.openWorkspaceTab'), main.indexOf('const resolveProjectRuntime'))
  assert.match(openWorkspaceTab, /definition\.owner\.kind !== 'workspace'/)
  assert.match(openWorkspaceTab, /code: 'owner-mismatch'/)
  assert.match(main, /closeForLocalApp\(rawId\.trim\(\)\)[\s\S]{0,120}localAppRuntimeManager\?\.stop\(rawId/)
  assert.match(main, /closeForTab\([\s\S]{0,120}localAppRuntimeManager\?\.release\(rawId\.trim\(\), consumerId/)
  assert.match(main, /if \(!host\) return localAppRuntimeManager\?\.release\(runtimeDefinitionId, consumerId\)/)
  const localWorkspace = readFileSync(resolve(root, 'src/components/LocalAppWorkspace.tsx'), 'utf8')
  assert.match(localWorkspace, /!showToolbar \? <span className="sr-only"/)
  assert.doesNotMatch(localWorkspace, /!showToolbar \? <div className="local-app-runtime-summary"/)
})

test('Local App creation keeps durable commit before runtime start in Main', () => {
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  const start = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.createWorkspaceTab')
  const end = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.trustRuntimeDirectory', start)
  assert.ok(start >= 0 && end > start)
  const handler = main.slice(start, end)
  assert.ok(handler.indexOf('localAppTrustStore') < handler.indexOf('getChatWorkspaceStore().save(proposed)'))
  assert.ok(handler.indexOf('getChatWorkspaceStore().save(proposed)') < handler.indexOf('runtimeManager.register(committed.definition)'))
  assert.doesNotMatch(handler, /runtimeManager\.start\(/)
  assert.match(handler, /getChatWorkspaceStore\(\)\.read\(\)/)
  assert.match(handler, /const wasTrusted =/)
  assert.match(handler, /if \(!wasTrusted\) await trustStore\.revoke/)
  assert.match(handler, /const tabIds = new Set\(current\.workspaceTabs\.map/)
  assert.match(handler, /typeof rawTitle !== 'string' \|\| rawTitle\.trim\(\)\.length < 1 \|\| rawTitle\.trim\(\)\.length > 64/)
  assert.match(handler, /title: rawTitle\.trim\(\)/)
  assert.match(handler, /while \(tabIds\.has\(tabId\)\)/)
  assert.doesNotMatch(handler, /id: `\$\{definition\.id\}-tab`/)
  const appShell = readFileSync(resolve(root, 'src/components/AppShell.tsx'), 'utf8')
  const createFlow = appShell.slice(appShell.indexOf('const trustAndCreateLocalApp'), appShell.indexOf('const openExistingLocalApp'))
  assert.match(createFlow, /await workspaceSession.flush\(\)[\s\S]+await desktop.getChatWorkspace\(\)[\s\S]+await desktop.createWorkspaceTab\(draft.rootPath, revision, draft.name\)/)
  const busy = appShell.slice(appShell.indexOf('const busyDialog'), appShell.indexOf('const inspectLocalApp'))
  assert.match(busy, /if \(localAppBusyRef.current\) return/)
  assert.match(busy, /catch [\s\S]*setLocalAppDialogError[\s\S]*finally [\s\S]*setLocalAppDialogBusy\(false\)/)
  const successBranch = createFlow.slice(createFlow.indexOf('await desktop.createWorkspaceTab('))
  assert.match(successBranch, /if \(!result.ok\).*return.*[\s\S]+adoptAuthoritativeSnapshot\(result.workspace\)[\s\S]+startLocalApp\(result.definition.id, 'user', result.tab.id\)/)
  assert.match(appShell, /const startLocalApp =[\s\S]+await window.desktop.startRuntime\(localAppId, cause, consumer\)/)
})

test('Local App relocation gates the Main revision after renderer flush and returns authoritative workspace', () => {
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  const mainStart = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.relocateRuntime')
  const mainEnd = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.revokeRuntimeTrust', mainStart)
  const handler = main.slice(mainStart, mainEnd)
  assert.match(handler, /rawExpectedRevision/)
  assert.ok(handler.indexOf('getChatWorkspaceStore().read()') < handler.indexOf('getChatWorkspaceStore().save(nextState)'))
  assert.ok(handler.indexOf('closeForLocalApp') < handler.indexOf('getChatWorkspaceStore().save(nextState)'))
  assert.ok(handler.indexOf('runtimeManager.stop(rawId') < handler.indexOf('getChatWorkspaceStore().save(nextState)'))
  assert.match(handler, /old-runtime-stop-failed/)
  assert.match(handler, /restoreOldRuntime/)
  assert.match(handler, /relocation-recovery-failed/)
  assert.ok(main.indexOf('getChatWorkspaceStore().save(nextState)') < main.indexOf('runtimeManager.register(committed.definition)', mainStart))
  assert.match(handler, /workspace: publicBotWorkspace\(persisted\)/)
  assert.match(handler, /wasTrustedNewRoot/)
  assert.match(handler, /item\.id !== rawId[\s\S]{0,180}oldCanonicalRoot/)
  const appShell = readFileSync(resolve(root, 'src/components/AppShell.tsx'), 'utf8')
  const start = appShell.indexOf('const trustAndCreateLocalApp')
  const flow = appShell.slice(start, appShell.indexOf('await desktop.createWorkspaceTab', start))
  assert.match(flow, /await workspaceSession.flush\(\)[\s\S]+await desktop.getChatWorkspace\(\)[\s\S]+workspaceRevisionOf\(authoritative\)[\s\S]+await desktop.relocateRuntime\(relocatingId, draft.rootPath, revision\)/)
  assert.match(flow, /adoptAuthoritativeSnapshot\(result\.workspace\)/)
  const picker = appShell.slice(appShell.indexOf('const inspectLocalApp'), start)
  assert.match(picker, /setRelocatingId\(replaceId\)/)
  assert.doesNotMatch(picker, /\.relocateRuntime\(|\.createWorkspaceTab\(/, 'selecting a folder alone cannot grant trust')
})

test('Main Preview creation returns before native loading and revalidates from the in-memory authority', () => {
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  const start = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.createRuntimePreview')
  const end = main.indexOf('ipcMain.handle(DESKTOP_INVOKE_CHANNELS.setRuntimePreviewBounds', start)
  const handler = main.slice(start, end)
  assert.match(handler, /waitForLoad: false/)
  assert.ok(handler.indexOf('await localAppPreviewManager.create(') < handler.indexOf('const authoritative = chatWorkspaceStore?.current()'))
  assert.ok(handler.indexOf('const authoritative = chatWorkspaceStore?.current()') < handler.indexOf('closeIfCurrent'))
  assert.match(handler, /currentTab\.runtimeDefinitionId === rawRuntimeDefinitionId/)
  assert.match(handler, /definition\.owner\.kind === 'project'/)
  assert.match(handler, /workspaceOwnerMatches/)
  assert.match(handler, /currentRuntime\.generation === runtime\.generation/)
  assert.match(handler, /registeredProjectRuntimeHost\(projectHost\.projectId, projectHost\.mountId/)
  assert.match(handler, /mountId/)
  assert.match(main, /projectRuntimeHosts = new Map/)
  const previewEvent = main.slice(main.indexOf('localAppPreviewManager = new LocalAppPreviewManager'), main.indexOf('attachExternalLinkHandlers'))
  assert.doesNotMatch(previewEvent, /localAppId:/)
  const appShell = readFileSync(resolve(root, 'src/components/AppShell.tsx'), 'utf8')
  const runtimeEventState = readFileSync(resolve(root, 'src/components/runtime-event-state.ts'), 'utf8')
  assert.match(appShell, /new RuntimeEventBatcher\(/)
  assert.match(runtimeEventState, /const runtimeDefinitionId = event\.runtimeDefinitionId\n/)
  assert.doesNotMatch(runtimeEventState.slice(runtimeEventState.indexOf('const next: RuntimeSnapshot'), runtimeEventState.indexOf('return \{ \.\.\.current, \[runtimeDefinitionId\]')),
    /localAppId:/)
})

test('Web search settings expose provider test seam and UI status hooks', () => {
  const desktopApi = readFileSync(resolve(root, 'src/desktop-api.ts'), 'utf8')
  const preload = readFileSync(resolve(root, 'electron/preload.ts'), 'utf8')
  const main = readFileSync(resolve(root, 'electron/main.ts'), 'utf8')
  const settingsPage = readFileSync(resolve(root, 'src/components/setting/ClaudeAgentSettingsPage.tsx'), 'utf8')

  assert.match(desktopApi, /testGlobalWebSearchProvider\?:/)
  assert.match(preload, /DESKTOP_INVOKE_CHANNELS\.testGlobalWebSearchProvider/)
  assert.match(main, /DESKTOP_INVOKE_CHANNELS\.testGlobalWebSearchProvider/)
  assert.match(settingsPage, /data-testid="web-search-provider-test"/)
  assert.match(settingsPage, /data-testid="web-search-provider-test-status"/)
  assert.match(settingsPage, /data-testid="web-search-key-status"/)
})

test('Global MCP settings distinguish auto-test busy state from saving copy', () => {
  const settingsPage = readFileSync(resolve(root, 'src/components/setting/McpSettingsPage.tsx'), 'utf8')
  const zhLocale = readFileSync(resolve(root, 'src/locales/zh.json'), 'utf8')
  const enLocale = readFileSync(resolve(root, 'src/locales/en.json'), 'utf8')

  assert.match(settingsPage, /type GlobalMcpOperation = 'idle' \| 'saving' \| 'testing'/)
  assert.match(settingsPage, /setGlobalMcpOperation\('testing'\)[\s\S]{0,120}setGlobalMcpStatus\(t\('settings\.mcp\.testing/)
  assert.match(
    settingsPage,
    /operation === 'saving'\s*\?\s*t\('settings\.mcp\.savingShort'\)\s*:\s*operation === 'testing'\s*\?\s*t\('settings\.mcp\.testingShort'\)/,
  )
  assert.match(settingsPage, /testId="global-mcp-save-status"/)
  assert.doesNotMatch(
    settingsPage,
    /saving \? t\('settings\.mcp\.saving'\) : t\('settings\.mcp\.save'\)/,
  )
  assert.match(zhLocale, /"savingShort": "保存中"/)
  assert.match(enLocale, /"savingShort": "Saving"/)
})

test('Project MCP settings separate testing from saving and ignore stale async results', () => {
  const projectHomeSurface = readFileSync(resolve(root, 'src/components/chat/ProjectHomeSurface.tsx'), 'utf8')
  const panelStart = projectHomeSurface.indexOf('function McpSettingsPanel')
  const panelEnd = projectHomeSurface.indexOf('function CardOrderSettingsPanel')
  const modalStart = projectHomeSurface.indexOf('function AgentSettingsModal')
  const saveStart = projectHomeSurface.indexOf('const projectMcpAutoSave = useAutoSave')
  const refreshStart = projectHomeSurface.indexOf('const refreshProjectMcpProbeStatus = useCallback')
  assert.notEqual(panelStart, -1)
  assert.notEqual(panelEnd, -1)
  assert.notEqual(modalStart, -1)
  assert.notEqual(saveStart, -1)
  assert.notEqual(refreshStart, -1)
  const mcpPanel = projectHomeSurface.slice(panelStart, panelEnd)
  const agentSettingsModal = projectHomeSurface.slice(modalStart, panelStart)
  const saveMcpSettings = projectHomeSurface.slice(saveStart, refreshStart)

  assert.match(projectHomeSurface, /type ProjectMcpOperation = 'idle' \| 'saving' \| 'testing'/)
  assert.match(
    projectHomeSurface,
    /const \[mcpSettingsOperation, setMcpSettingsOperation\] = useState<ProjectMcpOperation>\('idle'\)/,
  )
  assert.match(projectHomeSurface, /agentSettingsLoadSeqRef\.current \+= 1/)
  assert.match(
    projectHomeSurface,
    /const isCurrentRequest = \(\) => agentSettingsLoadSeqRef\.current === requestSeq && projectPathRef\.current === requestProjectPath/,
  )
  assert.match(projectHomeSurface, /if \(!isCurrentRequest\(\)\) return[\s\S]{0,80}if \(!result\.ok\)/)
  assert.match(saveMcpSettings, /cancelProjectMcpProbe\(\)/)
  assert.match(projectHomeSurface, /const cancelProjectMcpProbe = useCallback\([\s\S]{0,140}\+\+projectMcpProbeSeqRef\.current[\s\S]{0,220}cancelMcpOperation\?\.\(id\)/)
  assert.match(projectHomeSurface, /useEffect\(\(\) => cancelProjectMcpProbe, \[cancelProjectMcpProbe\]\)/)
  assert.match(projectHomeSurface, /projectMcpProbeIdRef\.current = server\.id \?\? ''\s+const result = await testGlobalMcpServer\(server\)/)
  assert.ok(saveMcpSettings.includes("setMcpSettingsOperation((operation) => (operation === 'testing' ? 'idle' : operation))"))
  assert.match(
    projectHomeSurface,
    /setMcpSettingsOperation\('testing'\)[\s\S]{0,120}setMcpSettingsStatus\(t\('workspace\.agentSettingsMcpTestingEnabled'/,
  )
  assert.match(
    projectHomeSurface,
    /projectMcpProbeSeqRef\.current === requestSeq &&[\s\S]{0,120}agentSettingsPanelRef\.current === 'mcp'/,
  )
  assert.match(saveMcpSettings, /if \(projectPathRef\.current !== targetPath\) return/)

  assert.match(mcpPanel, /operation: ProjectMcpOperation/)
  assert.match(mcpPanel, /const testing = operation === 'testing'/)
  assert.match(mcpPanel, /disabled=\{testing \|\| saveState.status === 'invalid'\} onClick=\{onRefreshStatus\}/)
  assert.match(mcpPanel, /testId="project-mcp-save-status"/)
  assert.doesNotMatch(mcpPanel, /saving: boolean/)
  assert.doesNotMatch(agentSettingsModal, /mcpSettingsSaving/)
})
