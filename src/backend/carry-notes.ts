import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type CarriedFiles = Partial<Record<'notes' | 'profile' | 'profileHistory' | 'goal', string>>

const paths = (dir: string, id: string): Record<keyof CarriedFiles, string> => ({
  notes: join(dir, 'notes', `${id}.txt`),
  profile: join(dir, 'profiles', `${id}.json`),
  profileHistory: join(dir, 'profiles', `${id}.history.jsonl`),
  goal: join(dir, 'goals', `${id}.md`)
})

export function carryFiles(dir: string, id: string): CarriedFiles {
  const out: CarriedFiles = {}
  for (const [k, p] of Object.entries(paths(dir, id)) as [keyof CarriedFiles, string][])
    if (existsSync(p)) out[k] = readFileSync(p, 'utf8')
  return out
}

function mergeLines(here: string, came: string, byStamp: boolean): string {
  if (!here.trim() || came.startsWith(here)) return came
  if (here.startsWith(came)) return here
  const seen = new Set<string>()
  const all = [...here.split('\n'), ...came.split('\n')].filter((l) => l && !seen.has(l) && seen.add(l))
  if (byStamp) all.sort((a, b) => (a.slice(0, 16) < b.slice(0, 16) ? -1 : a.slice(0, 16) > b.slice(0, 16) ? 1 : 0))
  return `${all.join('\n')}\n`
}

export function placeFiles(dir: string, id: string, files: unknown): string[] {
  if (!files || typeof files !== 'object' || !/^[0-9a-f-]{36}$/.test(id)) return []
  const placed: string[] = []
  for (const [k, p] of Object.entries(paths(dir, id)) as [keyof CarriedFiles, string][]) {
    const came = (files as CarriedFiles)[k]
    if (typeof came !== 'string') continue
    const here = existsSync(p) ? readFileSync(p, 'utf8') : ''
    const next = k === 'notes' || k === 'profileHistory' ? mergeLines(here, came, k === 'notes') : came
    if (next === here) continue
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, next)
    placed.push(k)
  }
  return placed
}
