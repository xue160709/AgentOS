export const VOICE_COMMAND_SHORTCUT = 'Option+Space'
export const voiceShortcuts = [VOICE_COMMAND_SHORTCUT, 'Option+Shift+Space', 'CommandOrControl+Shift+Space', 'CommandOrControl+Shift+L'] as const
export type VoiceShortcut = typeof voiceShortcuts[number]

export function isVoiceShortcut(value: unknown): value is VoiceShortcut {
  return voiceShortcuts.some((shortcut) => shortcut === value)
}
