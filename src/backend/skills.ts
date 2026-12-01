import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { frontmatter, hitsInLine, packsMentioned, promptOf, requestKind, skillsView, type ShipRecord, type SkillFile, type SkillHit, type SkillLoader, type SkillPack, type SkillsView } from '../shared/skills'

const HOME = homedir()
const CLAUDE = join(HOME, '.claude')
const PROJECTS = join(CLAUDE, 'projects')

const readJson = <T>(path: string): T | null => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return null
  }
}
const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}
const list = (p: string) => {
  try {
    return readdirSync(p)
  } catch {
    return []
  }
}

function skillFiles(root: string, depth = 4): string[] {
  if (!isDir(root)) return []
  const out: string[] = []
  const walk = (d: string, left: number) => {
    for (const f of list(d)) {
      if (f.startsWith('.') || f === 'node_modules') continue
      const p = join(d, f)
      if (f === 'SKILL.md') out.push(p)
      else if (left > 0 && isDir(p)) walk(p, left - 1)
    }
  }
  walk(root, depth)
  return out
}

function skillOf(file: string, pack: string, match: string): SkillFile {
  const fm = frontmatter(readFileSync(file, 'utf8'))
  const name = fm.name || basename(dirname(file))
  return { id: `${pack}/${name}`, pack, name, about: fm.description, path: file, match }
}

const homeRel = (p: string) => relative(HOME, p)

export function findPacks(repo: string): { packs: SkillPack[]; errors: string[] } {
  const errors: string[] = []
  const packs: SkillPack[] = []
  const vendored = join(repo, 'docs', 'agent-skills')
  if (!isDir(vendored)) errors.push(`No ${vendored} on this machine, so the vendored skills are missing.`)
  for (const d of list(vendored)) {
    const root = join(vendored, d)
    if (!isDir(root)) continue
    const match = `agent-skills/${d}`
    const skills = skillFiles(root).map((f) => skillOf(f, d, `agent-skills/${relative(vendored, dirname(f))}`))
    if (skills.length) packs.push({ id: d, label: d, source: 'vendored', path: root, match, loading: 'lazy', skills })
  }
  const user = join(CLAUDE, 'skills')
  for (const d of list(user)) {
    const root = join(user, d)
    if (!isDir(root) || d.startsWith('.')) continue
    const files = skillFiles(root, 2)
    if (!files.length) continue
    const synced = d === 'synced'
    packs.push({ id: synced ? 'claude.ai' : `user:${d}`, label: synced ? 'claude.ai skills' : d, source: 'user', path: root, match: homeRel(root), loading: 'preloaded', skills: files.map((f) => skillOf(f, synced ? 'claude.ai' : `user:${d}`, homeRel(dirname(f)))) })
  }
  const settings = readJson<{ enabledPlugins?: Record<string, boolean> }>(join(CLAUDE, 'settings.json'))
  const enabled = settings?.enabledPlugins ?? {}
  const installed = readJson<{ plugins?: Record<string, { installPath: string }[]> }>(join(CLAUDE, 'plugins', 'installed_plugins.json'))
  const plugin = (key: string, root: string) => {
    const name = key.split('@')[0]
    const files = skillFiles(join(root, 'skills'), 2)
    if (!files.length) return
    const id = `plugin:${key}`
    packs.push({ id, label: `${name} plugin`, source: 'plugin', path: root, match: homeRel(root), loading: enabled[key] ? 'preloaded' : 'off', skills: files.map((f) => skillOf(f, id, homeRel(dirname(f)))) })
  }
  for (const [key, installs] of Object.entries(installed?.plugins ?? {})) if (installs[0]?.installPath) plugin(key, installs[0].installPath)
  const syncedPlugins = join(CLAUDE, 'plugins', 'synced')
  for (const acct of list(syncedPlugins)) for (const name of list(join(syncedPlugins, acct))) if (isDir(join(syncedPlugins, acct, name))) plugin(`${name.replace(/~.*$/, '')}@synced`, join(syncedPlugins, acct, name))
  return { packs, errors }
}

const LOADER_GLOBS: { dir: string; ext: RegExp; kind: SkillLoader['kind'] }[] = [
  { dir: 'docs', ext: /\.md$/, kind: 'rules' },
  { dir: 'scripts', ext: /\.(mjs|js|cjs|ts)$/, kind: 'script' },
  { dir: 'src/backend', ext: /\.ts$/, kind: 'code' },
  { dir: 'src/shared', ext: /\.ts$/, kind: 'code' }
]
const NOT_LOADERS = /(^|\/)(feature-map|method-index)\.md$|^docs\/agent-skills\/(?!README\.md)|^src\/shared\/(control|backend|skills)\.ts$|^src\/backend\/skills\.ts$/

export function findLoaders(repo: string, packs: SkillPack[], agentDir: string): SkillLoader[] {
  const out: SkillLoader[] = []
  let index: string[] | null = null
  try {
    index = packsMentioned(readFileSync(join(repo, 'docs', 'agent-skills', 'README.md'), 'utf8'), packs)
  } catch {
    index = null
  }
  const add = (path: string, label: string, kind: SkillLoader['kind']) => {
    let text = ''
    try {
      text = readFileSync(path, 'utf8')
    } catch {
      return
    }
    const direct = packsMentioned(text, packs)
    const viaIndex = !path.endsWith('agent-skills/README.md') && text.includes('agent-skills/README.md') ? (index ?? []) : []
    const hit = [...new Set([...direct, ...viaIndex])]
    if (hit.length) out.push({ id: label, label, kind, path, about: [firstLine(text, packs), viaIndex.length && !direct.length ? 'It points to docs/agent-skills/README.md, which lists the skills.' : null].filter(Boolean).join(' '), packs: hit })
  }
  for (const f of ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md']) add(join(repo, f), f, 'rules')
  add(join(CLAUDE, 'CLAUDE.md'), '~/.claude/CLAUDE.md', 'rules')
  add(join(repo, 'docs', 'agent-skills', 'README.md'), 'docs/agent-skills/README.md', 'rules')
  for (const g of LOADER_GLOBS) {
    const walk = (d: string) => {
      for (const f of list(d)) {
        const p = join(d, f)
        const rel = relative(repo, p)
        if (isDir(p)) {
          if (!f.startsWith('.') && f !== 'node_modules' && !rel.startsWith('docs/agent-skills')) walk(p)
        } else if (g.ext.test(f) && !NOT_LOADERS.test(rel)) add(p, rel, g.kind)
      }
    }
    walk(join(repo, g.dir))
  }
  for (const f of list(join(agentDir, 'profiles'))) if (f.endsWith('.json')) add(join(agentDir, 'profiles', f), `profile ${f.replace(/\.json$/, '')}`, 'profile')
  const auto = packs.filter((p) => p.loading === 'preloaded').map((p) => p.id)
  if (auto.length) out.push({ id: 'claude-code', label: 'Claude Code, every chat', kind: 'auto', path: join(CLAUDE, 'settings.json'), about: 'Claude Code lists ~/.claude/skills and enabled plugins’ skills (settings.json → enabledPlugins) in every chat’s prompt, and the agent opens one with the Skill tool.', packs: auto })
  return out
}

function firstLine(text: string, packs: SkillPack[]): string | null {
  const keys = packs.filter((p) => p.source === 'vendored').flatMap((p) => [p.match, `${p.id}/SKILL.md`])
  const line = text.split('\n').find((l) => keys.some((k) => l.includes(k)) || l.includes('agent-skills/README'))
  return line ? line.trim().slice(0, 400) : null
}

interface FileScan {
  size: number
  offset: number
  hits: SkillHit[]
  prompt?: string
}
interface ScanState {
  key: string
  files: Record<string, FileScan>
}

let state: ScanState | null = null
let running: Promise<void> | null = null
let progress = { files: 0, done: 0, error: undefined as string | undefined }
const NEEDLES = ['agent-skills/', '.claude/skills', '.claude/plugins', '"name":"Skill"']

function transcripts(): { path: string; session: string; project: string }[] {
  const out: { path: string; session: string; project: string }[] = []
  for (const project of list(PROJECTS)) {
    const pdir = join(PROJECTS, project)
    if (!isDir(pdir)) continue
    for (const f of list(pdir)) {
      const p = join(pdir, f)
      if (f.endsWith('.jsonl')) out.push({ path: p, session: f.slice(0, -6), project })
      else if (isDir(join(p, 'subagents'))) for (const s of list(join(p, 'subagents'))) if (s.endsWith('.jsonl')) out.push({ path: join(p, 'subagents', s), session: f, project })
    }
  }
  return out
}

async function scanFile(path: string, from: number, size: number, packs: SkillPack[], session: string, project: string, prompt0 = ''): Promise<{ offset: number; hits: SkillHit[]; prompt: string }> {
  const fh = await open(path, 'r')
  const hits: SkillHit[] = []
  let prompt = prompt0
  let offset = from
  try {
    const CHUNK = 8 * 1024 * 1024
    let carry = ''
    while (offset < size) {
      const buf = Buffer.alloc(Math.min(CHUNK, size - offset))
      const { bytesRead } = await fh.read(buf, 0, buf.length, offset)
      if (!bytesRead) break
      const text = carry + buf.toString('utf8', 0, bytesRead)
      const cut = text.lastIndexOf('\n')
      offset += bytesRead
      if (cut < 0) {
        carry = text
        continue
      }
      carry = text.slice(cut + 1)
      for (const line of text.slice(0, cut).split('\n')) {
        const p = promptOf(line)
        if (p) prompt = p
        else if (NEEDLES.some((n) => line.includes(n))) hits.push(...hitsInLine(line, packs, session, project, requestKind(prompt)))
      }
    }
    offset -= Buffer.byteLength(carry)
  } finally {
    await fh.close()
  }
  return { offset, hits, prompt }
}

function scan(cacheFile: string, packs: SkillPack[]): Promise<void> {
  if (running) return running
  const key = 'v2|' + packs.map((p) => `${p.id}:${p.skills.length}:${p.match}`).join('|')
  if (!state) {
    const saved = readJson<ScanState>(cacheFile)
    state = saved?.key === key ? saved : { key, files: {} }
  }
  if (state.key !== key) state = { key, files: {} }
  const s = state
  running = (async () => {
    const all = transcripts()
    progress = { files: all.length, done: 0, error: undefined }
    let changed = false
    for (const t of all) {
      let size = 0
      try {
        size = statSync(t.path).size
      } catch {
        progress.done++
        continue
      }
      const prev = s.files[t.path]
      const from = prev && prev.size <= size ? prev.offset : 0
      if (!prev || prev.size !== size) {
        const r = await scanFile(t.path, from, size, packs, t.session, t.project, from ? (prev?.prompt ?? '') : '')
        s.files[t.path] = { size, offset: r.offset, hits: [...(from ? (prev?.hits ?? []) : []), ...r.hits], prompt: r.prompt.slice(0, 1500) }
        changed = true
      }
      progress.done++
    }
    const live = new Set(all.map((t) => t.path))
    for (const p of Object.keys(s.files)) if (!live.has(p)) delete s.files[p]
    if (changed) writeFileSync(cacheFile, JSON.stringify(s))
  })()
    .catch((e: Error) => {
      progress.error = e.message
    })
    .finally(() => {
      running = null
    })
  return running
}

function ships(): ShipRecord[] {
  const dir = join(HOME, '.neurath', 'ships')
  const out: ShipRecord[] = []
  for (const f of list(dir)) {
    if (!f.endsWith('.json')) continue
    const r = readJson<{ pr?: number; chat?: string; title?: string; state?: string; endedAt?: string; startedAt?: string }>(join(dir, f))
    if (r?.pr && r.chat) out.push({ pr: r.pr, chat: r.chat, title: r.title ?? '', state: r.state ?? '', at: Date.parse(r.endedAt ?? r.startedAt ?? '') || 0 })
  }
  return out
}

export interface SkillsDeps {
  repo: string
  app: string
  agentDir: string
  titles: () => Record<string, string>
  agents: () => Record<string, string>
}

export async function skillsViewOf(deps: SkillsDeps, periodMs: number): Promise<SkillsView> {
  const until = Date.now()
  const { packs, errors } = findPacks(deps.repo)
  const loaders = findLoaders(deps.repo, packs, deps.agentDir)
  if (deps.app !== deps.repo && !loaders.some((l) => l.label === 'CLAUDE.local.md')) loaders.push(...findLoaders(deps.app, packs, '/nonexistent').filter((l) => l.label === 'CLAUDE.local.md'))
  if (!existsSync(PROJECTS)) errors.push(`No transcripts at ${PROJECTS}, so no chat shows as using a skill.`)
  const first = !state
  const job = scan(join(deps.agentDir, 'skills-usage.json'), packs)
  await Promise.race([job, new Promise((r) => setTimeout(r, first ? 4000 : 300))])
  const hits = Object.values(state?.files ?? {}).flatMap((f) => f.hits)
  return skillsView({
    since: periodMs ? until - periodMs : 0,
    until,
    host: process.env.HARNESS_AWAY === '1' ? process.env.HARNESS_AWAY_NAME || 'devbox' : hostname(),
    packs,
    loaders,
    hits,
    ships: ships(),
    titles: deps.titles(),
    agents: deps.agents(),
    scan: { files: progress.files, done: progress.done, scanning: !!running, ...(progress.error ? { error: progress.error } : {}) },
    errors
  })
}
