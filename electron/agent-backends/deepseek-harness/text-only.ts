import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// SDK 允许加载仅本次进程生效的 Cordis 扩展。注册表不展示工具，执行守卫也拒绝本地和动态工具。
export function textOnlyPatch(cwd: string) {
  const plugin = join(cwd, 'no-tools.mjs')
  const patch = join(cwd, 'no-tools.yml')
  writeFileSync(
    plugin,
    `import { writeFileSync } from 'node:fs'
export default function noTools(ctx) {
  ctx.tools.guard(() => 'Tools are disabled in a text discussion')
  ctx.on('agent/created', ({agent}) => { agent.ctx.tools.restrict({ allow: [] }) })
  writeFileSync(new URL('./ready',import.meta.url), 'ok', { mode: 0o600 })
}`,
    { mode: 0o600, flag: 'wx' },
  )
  writeFileSync(patch, JSON.stringify([{ insert: [{ id: 'agentos-text-only', name: plugin, inject: ['tools'] }] }]), {
    mode: 0o600,
    flag: 'wx',
  })
  return {
    args: ['--patch', patch],
    check() {
      if (!existsSync(join(cwd, 'ready'))) throw new Error('DeepSeek Harness did not confirm text-only mode')
    },
  }
}
