import type { CoordinatorProject } from '../../../shared/coordinator'

export interface ChannelSection {
  key: string
  name: string
  icon: string | null
  color: string | null
  channels: CoordinatorProject[]
}

interface ProjectLike {
  id: string
  name: string
  icon?: string | null
  color?: string | null
  folders: string[]
  sessions: { id: string }[]
}

const HOME = /^(\/home\/[^/]+|\/Users\/[^/]+|~)\/?$/

export function channelSections(list: CoordinatorProject[], projects: ProjectLike[]): ChannelSection[] {
  const bySession = new Map<string, ProjectLike>()
  const byFolder = new Map<string, ProjectLike>()
  for (const p of projects) {
    for (const s of p.sessions) bySession.set(s.id, p)
    for (const f of p.folders) if (!byFolder.has(f)) byFolder.set(f, p)
  }
  const out: ChannelSection[] = []
  const at = new Map<string, ChannelSection>()
  for (const c of list) {
    const p = bySession.get(c.id) ?? (c.cwd ? byFolder.get(c.cwd) : undefined)
    const key = p ? `p:${p.id}` : !c.cwd || HOME.test(c.cwd) ? 'general' : `d:${c.cwd}`
    const name = p ? p.name : key === 'general' ? 'General' : (c.cwd?.split('/').filter(Boolean).pop() ?? 'General')
    let s = at.get(key)
    if (!s) {
      s = { key, name, icon: p?.icon ?? null, color: p?.color ?? null, channels: [] }
      at.set(key, s)
      out.push(s)
    }
    s.channels.push(c)
  }
  return out
}

export function serverOf(sections: ChannelSection[], channel: string): ChannelSection | null {
  return sections.find((s) => s.channels.some((c) => c.id === channel)) ?? sections[0] ?? null
}

export function serverEntry(section: ChannelSection): string {
  const need = section.channels.find((c) => c.needsYou > 0)
  if (need) return need.id
  return [...section.channels].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id ?? ''
}

export const serverNeeds = (section: ChannelSection) => section.channels.reduce((n, c) => n + c.needsYou, 0)
