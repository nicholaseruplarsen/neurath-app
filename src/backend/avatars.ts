import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { agentIcon } from '../shared/avatar-icons'

export const iconsDir = () => process.env.HARNESS_ICONS_DIR || join(homedir(), '.neurath', 'icons', 'wc3')

const ICON = /^BTN[A-Za-z0-9_-]+$/

let listed: { at: number; names: string[] } | null = null
const sized = new Map<string, boolean>()

function classic(file: string): boolean {
  const known = sized.get(file)
  if (known !== undefined) return known
  let ok = false
  try {
    const fd = openSync(file, 'r')
    const head = Buffer.alloc(24)
    readSync(fd, head, 0, 24, 0)
    closeSync(fd)
    ok = head.readUInt32BE(16) === 64 && head.readUInt32BE(20) === 64
  } catch {
  }
  sized.set(file, ok)
  return ok
}

export function iconNames(): string[] {
  if (listed && Date.now() - listed.at < 30_000) return listed.names
  let names: string[] = []
  try {
    names = readdirSync(iconsDir())
      .filter((f) => f.endsWith('.png'))
      .map((f) => f.slice(0, -4))
      .filter((n) => ICON.test(n) && classic(join(iconsDir(), `${n}.png`)))
      .sort()
  } catch {
  }
  listed = { at: Date.now(), names }
  return names
}

export function installBundledIcons(appRoot: string): number {
  const bundled = join(appRoot, 'resources', 'icons', 'wc3')
  if (iconNames().length || !existsSync(bundled)) return 0
  mkdirSync(iconsDir(), { recursive: true })
  cpSync(bundled, iconsDir(), { recursive: true, force: false })
  listed = null
  return iconNames().length
}

export function iconData(names: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const n of names.slice(0, 400)) {
    if (!ICON.test(n) || !classic(join(iconsDir(), `${n}.png`))) continue
    try {
      out[n] = `data:image/png;base64,${readFileSync(join(iconsDir(), `${n}.png`)).toString('base64')}`
    } catch {
    }
  }
  return out
}

export function myPicture(): string | null {
  for (const [ext, type] of [['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['gif', 'image/gif'], ['webp', 'image/webp']]) {
    try {
      return `data:${type};base64,${readFileSync(join(homedir(), '.neurath', `me.${ext}`)).toString('base64')}`
    } catch {
    }
  }
  return null
}

const picksFile = (dir: string) => join(dir, 'avatars.json')

export function readPicks(dir: string): Record<string, string> {
  try {
    const v = JSON.parse(readFileSync(picksFile(dir), 'utf8'))
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

export const agentIconName = (dir: string, name: string): string | null => agentIcon(iconNames(), readPicks(dir), name)

export function setPick(dir: string, name: string, icon: string | null): Record<string, string> {
  if (!name.trim()) throw new Error('No agent name')
  if (icon !== null && !ICON.test(icon)) throw new Error(`Not an icon: ${icon}`)
  const picks = readPicks(dir)
  if (icon) picks[name] = icon
  else delete picks[name]
  mkdirSync(dir, { recursive: true })
  const tmp = `${picksFile(dir)}.tmp`
  writeFileSync(tmp, JSON.stringify(picks, null, 2))
  renameSync(tmp, picksFile(dir))
  return picks
}
