import type { IconName } from '@/components/icons'

export function toolIcon(name: string): IconName {
  const n = name.toLowerCase()
  if (/bash|shell|exec|command|terminal/.test(n)) return 'terminal'
  if (/write|edit|patch|notebook/.test(n)) return 'edit'
  if (/read|view|cat/.test(n)) return 'file'
  if (/grep|glob|search|find|ls$/.test(n)) return 'search'
  if (/web|fetch|browser|navigate/.test(n)) return 'globe'
  if (/todo|plan|task|output/.test(n)) return 'list'
  if (/agent|spawn/.test(n)) return 'agents'
  return 'check'
}
