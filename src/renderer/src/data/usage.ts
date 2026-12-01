import type { ChatContext, ContextBreakdown, ContextCategory } from '../../../shared/agent'
import type { MenuItem } from './menu'
import { usePolled } from './polled'

export const tokens = (n: number): string => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(n))

export function until(iso: string, now: number): string {
  const min = Math.round((Date.parse(iso) - now) / 60_000)
  if (min <= 0) return 'Reset since Claude Code last reported it'
  if (min < 60) return `Resets in ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `Resets in ${h} hr ${min % 60} min`
  const d = Math.floor(h / 24)
  return `Resets in ${d} day${d === 1 ? '' : 's'} ${h % 24} hr`
}

export function useChatContext(chat: string | null, open: boolean) {
  return usePolled<ChatContext | null>(
    `agent.context:${chat}`,
    () => (chat ? window.neurath.call<ChatContext>('agent.context', chat, open) : Promise.resolve(null)),
    (v) => (!chat ? 3_600_000 : !open ? 60_000 : v?.measuring ? 1000 : 3000)
  )
}

const ORDER = ['messages', 'system_tools', 'system_prompt', 'mcp_tools', 'skills', 'memory_files', 'custom_agents', 'slash_commands']

export function contextRows(b: ContextBreakdown): { inContext: ContextCategory[]; deferred: ContextCategory[] } {
  const rank = (c: ContextCategory) => (c.kind === 'free' ? 1001 : c.kind === 'buffer' ? 1000 : ORDER.indexOf(c.id) < 0 ? 999 : ORDER.indexOf(c.id))
  return {
    inContext: b.categories.filter((c) => c.kind !== 'deferred' && (c.tokens > 0 || c.kind !== 'used')).sort((a, z) => rank(a) - rank(z)),
    deferred: b.categories.filter((c) => c.kind === 'deferred' && c.tokens > 0)
  }
}

export function compactChoices(modelWindow: number | null): number[] {
  return [100_000, 150_000, 200_000, 300_000, 400_000, 500_000, 750_000, 1_000_000].filter((n) => !modelWindow || n <= modelWindow)
}

export function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} hr ago` : `${Math.round(h / 24)} d ago`
}

export const setAutoCompact = (chat: string, size: number | null) => window.neurath.call<ChatContext>('agent.autoCompact', chat, size)

export function compactItems(picked: number | null, defaultLabel: string, modelWindow: number | null, pick: (size: number | null) => unknown): MenuItem[] {
  const sizes = compactChoices(modelWindow)
  if (picked && !sizes.includes(picked)) sizes.push(picked)
  return [
    { label: defaultLabel, hint: 'Settings › Agents', checked: picked === null, run: () => pick(null) },
    ...sizes.sort((a, z) => a - z).map((n, i) => ({ label: tokens(n), checked: picked === n, separator: i === 0, run: () => pick(n) }))
  ]
}
