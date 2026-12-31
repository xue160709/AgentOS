import type { VoiceCommandMode } from './desktop-types'
import { parseWorkspaceCommand } from './multimodal/workspace-commands'
import { classifyVoiceAutoRoute, normalizeVoiceCommand, voiceSafetyBlock } from './multimodal/voice-routing'

// These are input templates. Selection never invokes an executor or bypasses
// the normal checks for skill availability, ambiguous targets and approval.
const templates = [
  { id: 'new', kind: 'command', zh: '新建对话', en: 'new chat' },
  { id: 'search', kind: 'command', zh: '打开全局搜索', en: 'open global search' },
  { id: 'settings', kind: 'command', zh: '打开设置', en: 'open settings' },
  { id: 'page', kind: 'command', zh: '当前页面有什么', en: 'what is on this page' },
  { id: 'summary', kind: 'answer', zh: '总结当前对话', en: 'summarize this conversation' },
] as const

export type QuickAction = { id: string; kind: 'command' | 'skill' | 'answer'; text: string; label: string }

export function quickActions(locale: 'zh' | 'en', skills: string[], query: string): QuickAction[] {
  const search = query.slice(1).trim().toLowerCase()
  const actions: QuickAction[] = templates
    .filter(item => (item.zh + ' ' + item.en).toLowerCase().includes(search))
    .map(item => ({
      id: item.id, kind: item.kind,
      text: item[locale], label: item[locale],
    }))
  for (const title of skills) {
    if (!title.toLowerCase().includes(search)) continue
    actions.push({
      id: 'skill-' + title, kind: 'skill', label: title,
      text: locale === 'zh' ? '运行' + title + '技能' : 'run ' + title + ' skill',
    })
  }
  return actions
}

export function voiceDestination(mode: VoiceCommandMode, text: string) {
  if (mode === 'chat') return 'answer'
  const operation = parseWorkspaceCommand(text)
  const blocked = voiceSafetyBlock(normalizeVoiceCommand(text), operation?.op)
  if (blocked) return 'blocked'
  if (operation) return 'command'
  return mode === 'command' ? 'command' : classifyVoiceAutoRoute(text)
}
