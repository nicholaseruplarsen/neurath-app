import type { CSSProperties } from 'react'

const STOPS: [number, [number, number, number]][] = [
  [0.5, [255, 242, 179]],
  [0.75, [255, 184, 51]],
  [1, [255, 84, 38]]
]

export function heatColor(v: number): string | null {
  if (!(v >= 0.5)) return null
  const x = Math.min(v, 1)
  const i = x < 0.75 ? 0 : 1
  const [a, ca] = STOPS[i]
  const [b, cb] = STOPS[i + 1]
  const f = (x - a) / (b - a)
  const c = ca.map((n, k) => Math.round(n + (cb[k] - n) * f))
  return `color-mix(in srgb, rgb(${c.join(' ')}) var(--heat-ink, 100%), var(--text))`
}

export const heat = (v: number): CSSProperties => {
  const c = heatColor(v)
  return c ? { color: c } : {}
}

export const cpuHeat = (cpu: number) => cpu / 300
export const memHeat = (mb: number) => mb / 4096
export const callHeat = (ms: number) => ms / 120_000
export const turnHeat = (ms: number) => ms / 3_600_000
