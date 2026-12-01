import { everyVisible } from './visible'

export const BEAT_MS = 600

export const beatUpAt = (ms: number, period = BEAT_MS): boolean => Math.floor(ms / period) % 2 === 1

function setBeat(): void {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  document.documentElement.toggleAttribute('data-beat', !still && beatUpAt(Date.now()))
}

if (typeof document !== 'undefined') everyVisible(setBeat, BEAT_MS, false, true)
