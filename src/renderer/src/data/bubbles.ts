import { useEffect } from 'react'
import { usePersistentState } from '@/data/persist'
import { useInbox, GROUP_OF_KEY, type InboxView } from '@/data/inbox'
import { nameHue } from '../../../shared/inbox'
import '@/styles/bubble-sides.css'

export const BUBBLE_SIDES_KEY = 'chat.bubbleSides'
export const BUBBLE_COLORS_KEY = 'chat.bubbleColors'
export const BUBBLE_TINTS_KEY = 'chat.bubbleTints'
export const BUBBLE_TINT_DEFAULTS_KEY = 'chat.bubbleTintDefaults'
export const MY_TINT = '@me'
export const MY_DEFAULT_TINT = '#26526a'
export type BubbleSides = 'sender' | 'mine'
export type BubbleColors = 'mine' | 'group' | 'off'
export type BubbleTints = Record<string, string>

export const BUBBLE_SIDES: { value: BubbleSides; label: string }[] = [
  { value: 'sender', label: 'By sender' },
  { value: 'mine', label: 'Only mine on the right' }
]
export const BUBBLE_COLORS: { value: BubbleColors; label: string }[] = [
  { value: 'mine', label: 'Mine distinct' },
  { value: 'group', label: 'Per group' },
  { value: 'off', label: 'Off' }
]

const HEX = /^#[0-9a-f]{6}$/i
const hex2 = (n: number) => Math.round(n * 255).toString(16).padStart(2, '0')

function hslHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return `#${hex2(f(0))}${hex2(f(8))}${hex2(f(4))}`
}

const MY_HUE = 201
const awayFromMine = (h: number) => (Math.abs(((h - MY_HUE + 540) % 360) - 180) < 30 ? (h + 70) % 360 : h)
export const defaultGroupTint = (group: string): string => hslHex(awayFromMine(nameHue(group)), 0.4, 0.3)

export const factoryTint = (key: string): string => (key === MY_TINT ? MY_DEFAULT_TINT : defaultGroupTint(key))
const valid = (v: string | undefined): v is string => !!v && HEX.test(v)
export const defaultTintOf = (saved: BubbleTints, key: string): string => (valid(saved[key]) ? saved[key] : factoryTint(key))
export const tintOf = (tints: BubbleTints, key: string, saved: BubbleTints = {}): string => (valid(tints[key]) ? tints[key] : defaultTintOf(saved, key))

export function senderGroup(inbox: InboxView | null, moved: Record<string, string>, senderId: string | null | undefined, viewingChat: string | null | undefined): string {
  const rowOf = (id: string | null | undefined) => (id ? inbox?.rows.find((r) => r.id === id || r.id.startsWith(id)) : undefined)
  const row = rowOf(senderId) ?? rowOf(viewingChat)
  return row ? (moved[row.id] ?? row.group ?? row.name) : 'Other'
}

export function bubbleGroups(inbox: InboxView | null, moved: Record<string, string>): string[] {
  const rows = inbox?.rows.filter((r) => !r.archived) ?? []
  return [...new Set(rows.map((r) => moved[r.id] ?? r.group ?? r.name))].sort((a, b) => (a === 'Jarvis' ? -1 : b === 'Jarvis' ? 1 : a.localeCompare(b)))
}

export function useBubbleLook(): void {
  const [sides] = usePersistentState<BubbleSides>(BUBBLE_SIDES_KEY, 'sender')
  const [colors] = usePersistentState<BubbleColors>(BUBBLE_COLORS_KEY, 'mine')
  const [tints] = usePersistentState<BubbleTints>(BUBBLE_TINTS_KEY, {})
  const [saved] = usePersistentState<BubbleTints>(BUBBLE_TINT_DEFAULTS_KEY, {})
  const mine = tintOf(tints, MY_TINT, saved)
  useEffect(() => {
    const root = document.documentElement
    root.dataset.bubbleSides = BUBBLE_SIDES.some((s) => s.value === sides) ? sides : 'sender'
    root.dataset.bubbleColors = BUBBLE_COLORS.some((c) => c.value === colors) ? colors : 'mine'
    root.style.setProperty('--my-tint', mine)
  }, [sides, colors, mine])
}

export function useSenderGroupTint(senderId: string | null | undefined, viewingChat: string | null | undefined): string | null {
  const inbox = useInbox()
  const [colors] = usePersistentState<BubbleColors>(BUBBLE_COLORS_KEY, 'mine')
  const [moved] = usePersistentState<Record<string, string>>(GROUP_OF_KEY, {})
  const [tints] = usePersistentState<BubbleTints>(BUBBLE_TINTS_KEY, {})
  const [saved] = usePersistentState<BubbleTints>(BUBBLE_TINT_DEFAULTS_KEY, {})
  if (colors !== 'group') return null
  return tintOf(tints, senderGroup(inbox, moved, senderId, viewingChat), saved)
}
