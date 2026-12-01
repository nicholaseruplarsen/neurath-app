import type { KeyboardEvent } from 'react'
import type { Actor } from '@/data/fixtures'

export const ACTOR: Record<Actor, { initial: string; name: string }> = {
  claude: { initial: 'C', name: 'Claude' },
  codex: { initial: 'X', name: 'Codex' },
  owner: { initial: 'N', name: 'You' },
  glm: { initial: 'G', name: 'GLM' },
  deepseek: { initial: 'D', name: 'DeepSeek' }
}

export function actorName(who: Actor): string {
  return ACTOR[who].name
}

export const clearOnEscape =
  (set: (value: string) => void) =>
  (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key !== 'Escape') return
    if (e.currentTarget.value) set('')
    else e.currentTarget.blur()
  }
