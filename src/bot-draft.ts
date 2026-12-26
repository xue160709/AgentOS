export type BotSuggestion = { name: string; role: string; instructions: string }
export type DraftReply = BotSuggestion | { question: string }

export function suggestion(value: unknown): BotSuggestion | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3) return
  const { name, role, instructions } = value as BotSuggestion
  if (![name, role, instructions].every(v => typeof v === 'string' && v.trim())) return
  if (name.length > 40 || /[@\u0000-\u001f\u007f]/.test(name) || role.length > 120 || instructions.length > 8000) return
  return { name:name.trim(), role:role.trim(), instructions:instructions.trim() }
}

export function parseDraft(text: string): DraftReply | undefined {
  if (text.length > 60000) return
  try {
    const value = JSON.parse(text.trim().match(/^```(?:json|bot-draft)\s*\n([\s\S]*?)\n```$/)?.[1] ?? text)
    if (typeof value?.question === 'string' && Object.keys(value).length === 1 &&
        value.question.trim() && value.question.length <= 500) return {question:value.question.trim()}
    return suggestion(value)
  } catch { return }
}
