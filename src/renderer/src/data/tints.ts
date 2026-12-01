import type { IconName } from '@/components/icons'

export type Tint = 'read' | 'edit' | 'run' | 'git' | 'test' | 'web' | 'task' | 'done' | 'failed'

const BY_ICON: Partial<Record<IconName, Tint>> = {
  file: 'read',
  search: 'read',
  folder: 'read',
  eye: 'read',
  edit: 'edit',
  terminal: 'run',
  download: 'run',
  branch: 'git',
  flask: 'test',
  globe: 'web',
  list: 'task',
  agents: 'task'
}

export function tintClass(icon: IconName, state?: { failed?: boolean; done?: boolean }): string {
  const t: Tint | undefined = state?.failed ? 'failed' : state?.done ? 'done' : BY_ICON[icon]
  return t ? `tint-${t}` : ''
}
