import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const KEEP = 40
const KEEP_MS = 24 * 3600_000

export interface Shot {
  path: string
  width: number
  height: number
  bounds: { x: number; y: number; width: number; height: number } | null
  target: string
  screen: string
  at: string
  overlay?: string | null
}

export function saveShot(value: unknown): Shot {
  const v = (value ?? {}) as { png?: unknown } & Omit<Shot, 'path'>
  if (typeof v.png !== 'string' || !v.png) throw new Error('The window sent no picture')
  const dir = join(homedir(), '.neurath', 'shots')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `window-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
  writeFileSync(path, Buffer.from(v.png, 'base64'))
  prune(dir)
  return { path, width: v.width, height: v.height, bounds: v.bounds ?? null, target: v.target, screen: v.screen, at: v.at, ...('overlay' in v ? { overlay: v.overlay ?? null } : {}) }
}

function prune(dir: string): void {
  try {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.png'))
      .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
    files.forEach((x, i) => {
      if (i >= KEEP || Date.now() - x.t > KEEP_MS) rmSync(join(dir, x.f), { force: true })
    })
  } catch {}
}
