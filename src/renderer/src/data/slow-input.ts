import type { JEvent, SlowInput } from './journal-format'

const KINDS = new Set(['c', 'k', 'o', 's', 'r', 'e', 'm'])
const STAGES = ['p', 'sh', 'ct', 'tv', 'sb'] as const

export const byUiAction = (e: JEvent): boolean => String(e.a ?? '').startsWith('ui.') || !!e.c?.some((c) => String(c[0]).startsWith('ui.'))

export function slowInput(e: JEvent, threshold: number): SlowInput | null {
  if (!KINDS.has(e.k) || e.tvTimeout || e.left !== undefined || e.hid || e.byAgent || byUiAction(e)) return null
  let ms = 0
  let stage = ''
  for (const s of STAGES) {
    const v = e[s]
    if (typeof v === 'number' && v > ms) [ms, stage] = [v, s]
  }
  if (ms < threshold) return null
  return { t: e.t, k: e.k, a: String(e.a ?? '?'), s: String(e.to ?? e.s ?? '?'), ms, stage, ...(e.ch ? { ch: e.ch } : {}) }
}
