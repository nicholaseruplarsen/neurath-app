import { open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ClaudeIcons, ClaudeProject, ProjectsResult } from '../shared/projects'
import type { SessionSummary } from '../shared/sessions'
import type { SessionCatalog } from './sessions'
import type { ManagedChat } from './chats'
import { buildProjects, meOf } from './project-build'

const HEAD_BYTES = 64 * 1024
const TAIL_BYTES = 4 * 1024 * 1024
const SESSION_HEAD = 32 * 1024

function jsonValueAt(text: string, key: string): unknown {
  const at = text.indexOf(`"${key}":`)
  if (at < 0) return undefined
  let i = at + key.length + 3
  while (text[i] === ' ') i++
  if (text[i] !== '[' && text[i] !== '{') return undefined
  let depth = 0
  let inString = false
  for (let j = i; j < text.length; j++) {
    const c = text[j]
    if (inString) {
      if (c === '\\') j++
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === '[' || c === '{') depth++
    else if ((c === ']' || c === '}') && --depth === 0) {
      try {
        return JSON.parse(text.slice(i, j + 1))
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

async function readSlice(path: string, from: number, length: number): Promise<string> {
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.alloc(length)
    const { bytesRead } = await fh.read(buf, 0, length, from)
    return buf.subarray(0, bytesRead).toString('utf8')
  } finally {
    await fh.close()
  }
}

export class ClaudeProjects {
  private snapshot: { key: string; importedAt: string | null; channels: any[]; pinned: string[] } | null = null
  private owners = new Map<string, { key: string; project: string | null }>()

  constructor(
    private sessions: SessionCatalog,
    private managed: () => ManagedChat[] = () => [],
    readonly source: string | null = process.env.HARNESS_CLAUDE_DATASET || (process.env.HARNESS_CLAUDE_DIR ? null : join(homedir(), 'Desktop/claude-harness/latest-template/dataset.json'))
  ) {}

  async list(): Promise<ProjectsResult> {
    const loaded = await this.load()
    if (!loaded.ok) return loaded
    const { channels, pinned, importedAt } = loaded.snapshot
    const listed = await this.sessions.latestWithoutWaitingOnRelist()
    if (this.built?.snapshot !== loaded.snapshot || this.built.listed !== listed) this.built = { snapshot: loaded.snapshot, listed, projects: buildProjects(channels, pinned, await this.threads(listed)) }
    return { ok: true, source: this.source ?? '', importedAt, projects: this.built.projects, cloud: this.sessions.cloud.state() }
  }
  private built: { snapshot: object; listed: readonly SessionSummary[]; projects: ClaudeProject[] } | null = null

  async member(id: string): Promise<{ id: string; me: string | null } | null> {
    const loaded = await this.load()
    if (!loaded.ok) return null
    const c = loaded.snapshot.channels.find((c) => c?.id === id && !c.archived_at && !c.disabled_at)
    return c ? { id, me: meOf(c) } : null
  }

  private async load(): Promise<{ ok: true; snapshot: NonNullable<ClaudeProjects['snapshot']> } | { ok: false; source: string; reason: string }> {
    if (!this.source) return { ok: false, source: '', reason: 'Set HARNESS_CLAUDE_DATASET to read the Claude app’s projects beside another Claude Code store.' }
    let st
    try {
      st = await stat(this.source)
    } catch {
      return { ok: false, source: this.source, reason: 'No claude-harness snapshot here. Import one with npm run claude:reference -- import, or set HARNESS_CLAUDE_DATASET.' }
    }
    const key = `${st.size}:${st.mtimeMs}`
    if (this.snapshot?.key !== key) {
      const head = await readSlice(this.source, 0, Math.min(HEAD_BYTES, st.size))
      const tail = await readSlice(this.source, Math.max(0, st.size - TAIL_BYTES), Math.min(TAIL_BYTES, st.size))
      const channels = jsonValueAt(tail, 'channels')
      if (!Array.isArray(channels)) return { ok: false, source: this.source, reason: 'The snapshot has no projects in it.' }
      const pinned = jsonValueAt(head, 'homeProjectsPinnedOrder')
      const importedAt = /^\{"importedAt":"([^"]+)"/.exec(head)?.[1] ?? null
      this.snapshot = { key, importedAt, channels, pinned: Array.isArray(pinned) ? pinned.map((p) => String(p).replace(/^epitaxy-project:/, '')) : [] }
    }
    return { ok: true, snapshot: this.snapshot }
  }

  private async threads(listed: readonly SessionSummary[]): Promise<Map<string, SessionSummary[]>> {
    const out = new Map<string, SessionSummary[]>()
    const started = new Map(this.managed().flatMap((c) => (c.project ? [[c.id, c.project.id] as const] : [])))
    for (const s of listed) {
      if (s.provider !== 'claude-code') continue
      const key = `${s.sizeBytes}:${s.updatedAt}`
      let owner = this.owners.get(s.path)
      if (owner?.key !== key) {
        const project =
          owner?.project || started.get(s.id) || (/<project id=\\?"(chan_\w+)\\?"/.exec(await readSlice(s.path, 0, SESSION_HEAD).catch(() => ''))?.[1] ?? null)
        owner = { key, project }
        this.owners.set(s.path, owner)
      }
      if (owner.project) out.set(owner.project, [...(out.get(owner.project) ?? []), s])
    }
    return out
  }
}


export async function claudeIcons(source: string | null): Promise<ClaudeIcons | null> {
  if (!source) return null
  const assets = join(dirname(source), 'vendor/frontend/assets/v1')
  const mtime = await stat(assets).then((s) => s.mtimeMs, () => -1)
  if (iconsKept?.assets !== assets || iconsKept.mtime !== mtime) iconsKept = { assets, mtime, icons: readClaudeIcons(assets) }
  const kept = iconsKept
  return kept.icons.catch((e) => {
    if (iconsKept === kept) iconsKept = null
    throw e
  })
}
let iconsKept: { assets: string; mtime: number; icons: Promise<ClaudeIcons | null> } | null = null

async function readClaudeIcons(assets: string): Promise<ClaudeIcons | null> {
  let names: string[]
  try {
    names = await readdir(assets)
  } catch {
    return null
  }
  let font: string | null = null
  for (const f of names.filter((n) => n.endsWith('.css'))) {
    const css = await readFile(join(assets, f), 'utf8').catch(() => '')
    const m = /font-family:"?Anthropicons-FizzyLake"?;src:url\([^)]*\/([\w.-]+\.woff2)\)/.exec(css)
    if (m) {
      font = m[1]
      break
    }
  }
  if (!font || !names.includes(font)) return null
  let codepoints: Record<string, number> | null = null
  for (const f of names.filter((n) => /^shared-frame-.*\.js$/.test(n))) {
    const js = await readFile(join(assets, f), 'utf8').catch(() => '')
    const at = js.search(/\bOwl:5\d{4}\b/)
    if (at < 0) continue
    const start = js.lastIndexOf('{', at)
    const end = js.indexOf('}', at)
    codepoints = {}
    for (const m of js.slice(start, end).matchAll(/([A-Za-z]\w*):(\d{5})/g)) {
      const cp = Number(m[2])
      if (cp >= 0xe000 && cp <= 0xf8ff) codepoints[m[1]] = cp
    }
    break
  }
  if (!codepoints || !Object.keys(codepoints).length) return null
  const bytes = await readFile(join(assets, font))
  return { font: bytes.toString('base64'), codepoints }
}

export async function claudeFonts(source: string | null): Promise<{ normal: string; italic: string } | null> {
  if (!source) return null
  const assets = join(dirname(source), 'vendor/frontend/assets/v1')
  try {
    for (const name of (await readdir(assets)).filter(n => n.endsWith('.css'))) {
      const css = await readFile(join(assets, name), 'utf8')
      const faces = [...css.matchAll(/@font-face\{[^}]*font-family:anthropic-sans;[^}]*\}/g)].map(m => m[0])
      const file = (style: string) => {
        const face = faces.find(f => f.includes(`font-style:${style};`))
        return face?.match(/\/([\w.-]+\.woff2)\)/)?.[1]
      }
      const normal = file('normal'), italic = file('italic')
      if (normal && italic) {
        const [a, b] = await Promise.all([readFile(join(assets, normal)), readFile(join(assets, italic))])
        if (a.length > 2_000_000 || b.length > 2_000_000) return null
        return { normal: a.toString('base64'), italic: b.toString('base64') }
      }
    }
  } catch { }
  return null
}
