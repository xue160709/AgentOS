import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'

test('external projects discover and expand the bundled data-card skill', async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'agentos-skill-test-'))
  try {
    const output = path.join(temporary, 'agent-context.mjs')
    await build({ entryPoints: ['electron/agent-context.ts'], outfile: output, bundle: true, platform: 'node', format: 'esm', packages: 'external', logLevel: 'silent' })
    const { discoverAgentContext, resolvePromptWithContext } = await import(pathToFileURL(output).href)
    const catalog = await discoverAgentContext(temporary)
    assert.equal(catalog.ok, true)
    const skill = catalog.skills.find((item) => item.command === 'a2ui-project-home-panel')
    assert.ok(skill, 'the application skill is discoverable outside the application project')
    assert.equal(skill.path, path.resolve('.agents/skills/a2ui-project-home-panel/SKILL.md'))
    const prompt = await resolvePromptWithContext('统计文章数量', catalog, { forcedSkillCommand: 'a2ui-project-home-panel' })
    assert.match(prompt, /automatically invoked.*a2ui-project-home-panel/)
    assert.match(prompt, /Required Role Loop/)
    assert.ok(prompt.includes(skill.path), 'the agent receives a usable absolute source path')
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
})

test('discoverAgentContext ignores .agent, .cursor, and AGENT.md while reading .agents and AGENTS.md', async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'agentos-context-filter-test-'))
  try {
    const projectRoot = path.join(temporary, 'project')
    await mkdir(path.join(projectRoot, '.agent', 'skills', 'ignored-agent-skill'), { recursive: true })
    await mkdir(path.join(projectRoot, '.cursor', 'rules'), { recursive: true })
    await mkdir(path.join(projectRoot, '.agents', 'skills', 'kept-agents-skill'), { recursive: true })
    await writeFile(path.join(projectRoot, '.agent', 'skills', 'ignored-agent-skill', 'SKILL.md'), '---\nname: ignored-agent-skill\n---\nIgnored')
    await writeFile(path.join(projectRoot, '.cursor', 'rules', 'project.mdc'), 'Ignored cursor rule')
    await writeFile(path.join(projectRoot, '.agents', 'skills', 'kept-agents-skill', 'SKILL.md'), '---\nname: kept-agents-skill\n---\nKept')
    await writeFile(path.join(projectRoot, 'AGENT.md'), '# Legacy singular AGENT.md')
    await writeFile(path.join(projectRoot, 'AGENTS.md'), '# Active AGENTS.md')

    const output = path.join(temporary, 'agent-context.mjs')
    await build({ entryPoints: ['electron/agent-context.ts'], outfile: output, bundle: true, platform: 'node', format: 'esm', packages: 'external', logLevel: 'silent' })
    const { discoverAgentContext, searchAgentKnowledge, listProjectSkillNames } = await import(pathToFileURL(output).href)

    const catalog = await discoverAgentContext(projectRoot)
    assert.equal(catalog.ok, true)
    assert.equal(catalog.skills.some((item) => item.command === 'ignored-agent-skill'), false)
    assert.equal(catalog.skills.some((item) => item.command === 'kept-agents-skill'), true)
    assert.deepEqual(await listProjectSkillNames(projectRoot), ['kept-agents-skill'])
    assert.equal(catalog.instructionFiles.some((item) => item.name === 'AGENT.md' || item.name === 'project.mdc'), false)
    assert.equal(catalog.instructionFiles.some((item) => item.name === 'AGENTS.md' && item.path === path.join(projectRoot, 'AGENTS.md')), true)

    const knowledge = await searchAgentKnowledge([{ id: 'p1', name: 'project', path: projectRoot }], '', { limit: 50 })
    assert.equal(knowledge.ok, true)
    assert.equal(knowledge.items.some((item) => item.relativePath === 'AGENT.md'), false)
    assert.equal(knowledge.items.some((item) => item.relativePath === 'AGENTS.md'), true)
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
})
