import { useWorkspaceVoice, voiceEdit } from '../../multimodal/workspace-voice'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLabels } from './labels'
import { sideChatAliases } from '../sidebar-navigation'

export function SelectionActions({ open }: { open: (tab: 'btw' | 'team', text: string, asTeamGoal?: boolean) => void }) {
  const [selection, set] = useState<{ text: string; left: number; top: number }>()
  const label = useLabels()
  useEffect(() => {
    const clear = () => set(undefined)
    const onChange = () => {
      const s = window.getSelection()
      if (!s?.rangeCount || s.isCollapsed) return clear()
      const range = s.getRangeAt(0)
      const bubble = (n: Node) =>
        (n instanceof Element ? n : n.parentElement)?.closest('#chat-transcript .chat-message__bubble')
      if (!bubble(range.startContainer) || !bubble(range.endContainer)) return clear()
      const text = s.toString().trim()
      if (!text) return clear()
      const rect = range.getBoundingClientRect()
      set({
        text,
        left: Math.max(8, Math.min(innerWidth - 190, rect.left)),
        top: rect.top > 60 ? rect.top - 42 : rect.bottom + 6,
      })
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clear()
    }
    document.addEventListener('selectionchange', onChange)
    document.addEventListener('scroll', clear, true)
    window.addEventListener('resize', clear)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('selectionchange', onChange)
      document.removeEventListener('scroll', clear, true)
      window.removeEventListener('resize', clear)
      window.removeEventListener('keydown', onKey)
    }
  }, [])
  const useSelection = (tab: 'btw' | 'team', text: string, asGoal?: boolean) => {
    open(tab, text, asGoal)
    window.getSelection()?.removeAllRanges()
    set(undefined)
  }
  useWorkspaceVoice(selection?.text, {
    selectionGoal: () => selection && selection.text.length <= 6000 && window.getSelection()?.toString().trim() === selection.text &&
      voiceEdit(selection.text, () => useSelection('team', selection.text, true), () =>
        !!document.querySelector('[data-testid=mode-team][aria-pressed=true]') &&
        document.querySelector<HTMLTextAreaElement>('[data-testid=discussion-goal]')?.value === selection.text),
  }, '.discussion-selection')
  if (!selection) return null
  return createPortal(
    <div
      data-mm-label={label('btw')}
      className="discussion-selection"
      style={{ top: selection.top, left: selection.left }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {(['btw', 'team'] as const).map((tab) => (
        <button
          data-mm-label={label(tab === 'btw' ? 'btw' : 'teamTab')}
          data-mm-aliases={tab === 'btw' ? sideChatAliases : undefined}
          title={tab === 'btw' ? label('btwHint') : undefined}
          key={tab}
          type="button"
          data-testid={'selection-' + tab}
          onClick={() => useSelection(tab, selection.text)}
        >
          {label(tab === 'btw' ? 'btw' : 'teamTab')}
        </button>
      ))}
    </div>,
    document.body,
  )
}
