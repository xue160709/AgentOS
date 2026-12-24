import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

// 仅在私有临时目录登记本次主代理。空工具列表配合 excludeDefaultComponents 才会移除默认工具。
export function textOnlyAgent(cwd: string) {
  const folder = join(cwd, '.agents', 'agents')
  const name = 'side-' + randomUUID().slice(0, 12)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  writeFileSync(
    join(folder, name + '.md'),
    `---
name: ${name}
description: Answer from provided text only
mainAgent: true
subagent: false
excludeDefaultComponents: true
tools: []
---
Use only the provided text. You cannot use tools, access a workspace, browse or delegate.
`,
    { mode: 0o600, flag: 'wx' },
  )
  return ['acp', '--agent', name, '--sandbox']
}
