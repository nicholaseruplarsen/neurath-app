import type { IconName } from '@/components/icons'
import type { Route } from '@/data/route'

export const NAV: { route: Route; label: string; icon: IconName; key?: number; glyph?: string; child?: true }[] = [
  { route: 'files', label: 'File explorer', icon: 'folder', key: 8 },
  { route: 'team', label: 'Team', icon: 'agents' },
  { route: 'tools', label: 'Tools', icon: 'wrench' },
  { route: 'discover', label: 'Chats on this machine', icon: 'search' },
]
export const NAV_KEYS: Record<string, number> = Object.fromEntries([...NAV.flatMap((n, i) => (n.key ? [[String(n.key), i] as const] : []))])
