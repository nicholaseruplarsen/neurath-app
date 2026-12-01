import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { THEME_ID, type ThemePack, type ThemePackSummary } from '../shared/themes'
import { devCheckout } from './code-graph'

export const themesDir = () => process.env.HARNESS_THEMES_DIR || join(homedir(), '.neurath', 'themes')
const builtInDir = () => join(devCheckout(), 'themes')

const packIds = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((id) => THEME_ID.test(id) && statSync(join(dir, id)).isDirectory()) : [])
const packDir = (id: string): string | null => [themesDir(), builtInDir()].map((d) => join(d, id)).find((d) => existsSync(d)) ?? null

const TOKEN = /^--[a-z0-9-]+$/i
const ICON = /^[a-z0-9-]+$/i
const MAX_CSS = 256_000
const MAX_ICON = 64_000

function tokens(v: unknown, where: string, problems: string[]): Record<string, string> {
  if (v === undefined) return {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    problems.push(`${where} is not an object of --token → value`)
    return {}
  }
  const out: Record<string, string> = {}
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    const name = k.startsWith('--') ? k : `--${k}`
    if (!TOKEN.test(name)) problems.push(`${where}: ${k} is not a token name`)
    else if (typeof val !== 'string' || /[;{}<]/.test(val)) problems.push(`${where}: ${k} needs a CSS value without ; { } <`)
    else out[name] = val
  }
  return out
}

function readJson(file: string): { json: Record<string, unknown> | null; error: string | null } {
  try {
    const json = JSON.parse(readFileSync(file, 'utf8'))
    return json && typeof json === 'object' && !Array.isArray(json) ? { json, error: null } : { json: null, error: 'theme.json is not an object' }
  } catch (e) {
    return { json: null, error: `theme.json: ${e instanceof Error ? e.message : String(e)}` }
  }
}

export function listThemes(): ThemePackSummary[] {
  return [...new Set([...packIds(themesDir()), ...packIds(builtInDir())])].sort().map((id) => {
    const file = join(packDir(id)!, 'theme.json')
    const { json, error } = existsSync(file) ? readJson(file) : { json: null, error: null }
    return { id, name: typeof json?.name === 'string' ? json.name : id, error }
  })
}

export function loadTheme(id: string): ThemePack {
  if (typeof id !== 'string' || !THEME_ID.test(id)) throw new Error(`A theme id is lower-case letters, digits and dashes (a folder in ${themesDir()})`)
  const dir = packDir(id)
  if (!dir) throw new Error(`No theme pack ${id}: make the folder ${join(themesDir(), id)} with a theme.json`)
  const problems: string[] = []
  const file = join(dir, 'theme.json')
  const { json, error } = existsSync(file) ? readJson(file) : { json: {}, error: null }
  if (error) problems.push(error)
  const j = json ?? {}
  let css = ''
  if (existsSync(join(dir, 'theme.css'))) {
    css = readFileSync(join(dir, 'theme.css'), 'utf8')
    if (css.length > MAX_CSS) {
      problems.push(`theme.css is over ${MAX_CSS / 1000} KB; left out`)
      css = ''
    }
  }
  const icons: Record<string, string> = {}
  const iconDir = join(dir, 'icons')
  if (existsSync(iconDir)) {
    for (const f of readdirSync(iconDir)) {
      const name = f.replace(/\.svg$/i, '')
      if (!f.toLowerCase().endsWith('.svg') || !ICON.test(name)) continue
      const svg = readFileSync(join(iconDir, f), 'utf8')
      if (svg.length > MAX_ICON) problems.push(`icons/${f} is over ${MAX_ICON / 1000} KB; left out`)
      else icons[name] = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
    }
  }
  return {
    id,
    name: typeof j.name === 'string' ? j.name : id,
    tokens: tokens(j.tokens, 'tokens', problems),
    light: tokens(j.light, 'light', problems),
    dark: tokens(j.dark, 'dark', problems),
    css,
    icons,
    problems
  }
}
