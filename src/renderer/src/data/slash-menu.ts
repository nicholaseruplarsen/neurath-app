import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { sharedFetch, useShared } from '@/data/shared-fetch'
import type { ChatCommands, SlashCommand } from '../../../shared/agent'

const MAX = 50

const RUN_BY_COMPOSER: SlashCommand[] = [
  { name: 'archive', description: 'Archive this chat (a task chat closes its task); nothing is sent', argumentHint: '' },
  { name: 'model', description: 'Switch this chat’s model (Claude, Gemini Neon or Codex): alone it opens the picker, “/model neon” switches at once; nothing is sent', argumentHint: '[model]' }
]

const COMMANDS = sharedFetch<ChatCommands>(() => window.neurath.agent.commands())

export function useCommands(open: boolean): ChatCommands | null {
  const slot = useShared(COMMANDS, open ? 'all' : null)
  return useMemo(() => {
    if (!slot || (!slot.value && !slot.error)) return null
    if (!slot.error) return slot.value
    const c = slot.value
    return { commands: c?.commands ?? [], models: c?.models ?? [], at: c?.at ?? null, error: slot.error }
  }, [slot])
}

export function useSlashMenu(draft: string, setDraft: (d: string) => void, send: () => void) {
  const query = draft.match(/^\/(\S*)$/)?.[1] ?? null
  const [dismissed, setDismissed] = useState<string | null>(null)
  const open = query !== null && dismissed !== draft
  const commands = useCommands(query !== null)
  const q = (query ?? '').toLowerCase()
  const theirs = (commands?.commands ?? []).filter((c) => !RUN_BY_COMPOSER.some((r) => r.name === c.name))
  const matches = open
    ? [...RUN_BY_COMPOSER.filter((c) => c.name.startsWith(q)), ...theirs.filter((c) => c.name.toLowerCase().startsWith(q)), ...theirs.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q))].slice(0, MAX)
    : []
  const [selected, setSelected] = useState(0)
  useEffect(() => setSelected(0), [query])
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    list.current?.querySelector(`[data-i="${selected}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const complete = (c: SlashCommand) => setDraft(`/${c.name} `)

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || !matches.length || e.nativeEvent.isComposing) {
      if (open && e.key === 'Escape') {
        e.preventDefault()
        setDismissed(draft)
        return true
      }
      return false
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setSelected((s) => (s + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length)
      return true
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault()
      const c = matches[selected]
      if (e.key === 'Enter' && c.name === query) send()
      else complete(c)
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      setDismissed(draft)
      return true
    }
    return false
  }

  return { open, query, commands, matches, selected, setSelected, complete, list, onKey }
}

export type SlashMenuState = ReturnType<typeof useSlashMenu>
