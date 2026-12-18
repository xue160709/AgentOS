import { isVoiceShortcut, type VoiceShortcut } from '../src/voice-shortcuts'

type Registration = {
  register: (accelerator: string, callback: () => void) => boolean
  unregister: (accelerator: string) => void
}

export class VoiceShortcutRegistration {
  current?: VoiceShortcut

  constructor(private readonly shortcuts: Registration, private readonly toggle: () => void) {}

  change(shortcut: unknown, persist: () => void) {
    if (!isVoiceShortcut(shortcut)) return false
    const previous = this.current
    if (previous === shortcut) {
      persist()
      return true
    }
    try {
      if (!this.shortcuts.register(shortcut, this.toggle)) return false
    } catch {
      return false
    }
    try {
      persist()
    } catch (error) {
      this.shortcuts.unregister(shortcut)
      throw error
    }
    this.current = shortcut
    if (previous) this.shortcuts.unregister(previous)
    return true
  }

  dispose() {
    if (this.current) this.shortcuts.unregister(this.current)
    this.current = undefined
  }
}
