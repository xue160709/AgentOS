import type { ChatModelPick, ClaudeAgentSettingsSnapshot } from '../claude-chat-types'
import type { ProjectSkillRunRequest } from '../components/types'
import type { AgentMcpServerConfig } from '../desktop-types'
import { claudeModels, protocolForTool } from '../shared-models'
import { providerHasCredential } from '../model-pick'

export type Match<T> = { kind: 'found'; value: T } | { kind: 'ambiguous' | 'missing' }

export function spokenName(value: string) {
  return value.normalize('NFKC').toLowerCase().trim().replace(/[\s「」『』“”"'‘’]/gu, '')
}

// An exact identifier wins over a similar one. A short form may only select one
// distinct record, never the first result in display order.
export function matchName<T>(items: T[], query: string, aliases: (item: T) => (string | undefined)[]): Match<T> {
  const key = spokenName(query)
  if (!key) return { kind: 'missing' }
  const exact = items.filter((item) => aliases(item).some((label) => label && spokenName(label) === key))
  if (exact.length) return unique(exact)
  if (key.length < 2) return { kind: 'missing' }
  return unique(items.filter((item) => aliases(item).some((label) => label && spokenName(label).includes(key))))
}

function unique<T>(items: T[]): Match<T> {
  if (items.length === 1) return { kind: 'found', value: items[0] }
  return { kind: items.length ? 'ambiguous' : 'missing' }
}

export function findProjectSkill(skills: ProjectSkillRunRequest[], name: string) {
  return matchName(skills, name.replace(/^\//, ''), (skill) =>
    [skill.title, skill.command?.replace(/^\//, ''), skill.relativePath, skill.path])
}

export function findMcpServer(servers: AgentMcpServerConfig[], name: string) {
  return matchName(servers, name, (server) => [server.name])
}

export type ModelTarget = ChatModelPick & { providerName: string }

export function findModelPick(snapshot: ClaudeAgentSettingsSnapshot, query: string, backendId = 'claude-code'): Match<ModelTarget> {
  const key = spokenName(query)
  if (!key) return { kind: 'missing' }
  const choices = snapshot.settings.providers.filter(providerHasCredential).flatMap((provider) => {
    const ids = backendId === 'claude-code' ? claudeModels(provider)
      : (provider.sharedModels ?? []).filter(model => protocolForTool(model, backendId)).map(model=>model.id)
    return ids.map((anthropicModel, index) => ({
      providerId: provider.id,
      providerName: provider.name || provider.id,
      anthropicModel,
      primary: index === 0,
      aliases: [provider.name, provider.presetId, provider.id].filter(Boolean).map(spokenName),
    }))
  })
  const exact = choices.filter((item) => {
    const model = spokenName(item.anthropicModel)
    return key === model || item.aliases.some((name) => [name + model, name + '/' + model, name + '的' + model].includes(key))
  })
  if (exact.length) return unique(exact)
  const provider = choices.filter((item) => item.primary && item.aliases.includes(key))
  if (provider.length) return unique(provider)
  const compact = (text: string) => spokenName(text).replace(/[-_]/g, '')
  const equivalent = choices.filter((item) => compact(item.anthropicModel) === compact(key))
  if (equivalent.length) return unique(equivalent)
  return matchName(choices, query, (item) => [item.anthropicModel])
}

export function normalizeExternalUrl(rawUrl: string): { href: string; label: string } | null {
  const input = rawUrl.trim().replace(/^(?:打开|访问|进入)\s*|^(?:open|visit|go to)\s+/i, '')
  if (/^(?:google|谷歌)(?:\s*(?:页面|网页|网站|page|website|site))?$/i.test(input)) {
    return { href: 'https://www.google.com/', label: 'Google' }
  }
  // Never strip an apparent suffix such as "page" or ".site" from a URL.
  if (!input || /[\s\\\u0000-\u001f]/u.test(input) || input.startsWith('/')) return null
  if (/^[a-z][a-z\d+.-]*:/i.test(input) && !/^https?:\/\//i.test(input) && !/^[\w.-]+\.\w+:\d+(?:[/?#]|$)/i.test(input)) return null
  try {
    const url = new URL(/^https?:\/\//i.test(input) ? input : 'https://' + input)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (!url.hostname.includes('.') || url.username || url.password || url.hostname.startsWith('.') || url.hostname.includes('..')) return null
    return { href: url.href, label: url.host.replace(/^www\./i, '') }
  } catch {
    return null
  }
}
