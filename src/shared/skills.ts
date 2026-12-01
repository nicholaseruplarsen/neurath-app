export type SkillSource = 'vendored' | 'user' | 'plugin' | 'builtin'

export interface SkillFile {
  id: string
  pack: string
  name: string
  about: string
  path: string
  match: string
}

export interface SkillPack {
  id: string
  label: string
  source: SkillSource
  path: string
  match: string
  loading: 'lazy' | 'preloaded' | 'off'
  skills: SkillFile[]
}

export type LoaderKind = 'rules' | 'script' | 'code' | 'profile' | 'auto'

export interface SkillLoader {
  id: string
  label: string
  kind: LoaderKind
  path: string | null
  about: string
  packs: string[]
}

export interface SkillHit {
  pack: string
  skill: string | null
  file: string
  session: string
  project: string
  at: number
  via: 'read' | 'skill'
  kind: string
}

export interface ShipRecord {
  pr: number
  chat: string
  title: string
  state: string
  at: number
}

export interface SkillChat {
  session: string
  project: string
  title: string
  agent: string
  kinds: string[]
  at: number
  reads: number
  skills: string[]
  files: string[]
  prs: { pr: number; title: string; state: string }[]
}

export interface SkillAgent {
  id: string
  label: string
  chats: number
  sub: string
}

export interface SkillKind {
  id: string
  label: string
  chats: number
}

export interface SkillFlow {
  agent: string
  kind: string
  chats: number
}

export interface SkillUse {
  pack: string
  kind: string
  chats: number
  reads: number
}

export interface SkillsView {
  since: number
  until: number
  host: string
  packs: (SkillPack & { chats: number; reads: number; prs: number; last: number | null })[]
  loaders: SkillLoader[]
  agents: SkillAgent[]
  kinds: SkillKind[]
  flows: SkillFlow[]
  uses: SkillUse[]
  chats: Record<string, SkillChat[]>
  scan: { files: number; done: number; scanning: boolean; error?: string }
  errors: string[]
}

export const SKILL_PERIODS = [
  { id: '7d', label: '7 days', ms: 7 * 86_400_000 },
  { id: '30d', label: '30 days', ms: 30 * 86_400_000 },
  { id: 'all', label: 'All', ms: 0 }
] as const
export type SkillPeriodId = (typeof SKILL_PERIODS)[number]['id']

export function frontmatter(text: string): { name: string; description: string } {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const get = (k: string) => m?.[1].match(new RegExp(`^${k}:\\s*(.*)$`, 'm'))?.[1].trim().replace(/^["']|["']$/g, '') ?? ''
  return { name: get('name'), description: get('description') }
}

export function projectLabel(dir: string): string {
  if (/neurath/i.test(dir)) return 'neurath'
  if (/lessons/i.test(dir)) return 'lessons'
  if (/^-(private-)?tmp(-|$)/.test(dir)) return 'scratch (/tmp)'
  const s = dir.replace(/^-(Users-[^-]+-Desktop|Users-[^-]+|home-[^-]+)(-+|$)/, '').replace(/-\d{6,}-?$/, '')
  return s.replace(/-+/g, ' ').trim() || 'home folder'
}

const READ_PATH = /"name":"(Read|Bash|Skill)","input":\{"(file_path|command|skill)":"((?:[^"\\]|\\.)*)"/g

export function hitsInLine(line: string, packs: SkillPack[], session: string, project: string, kind = 'other'): SkillHit[] {
  if (!line.includes('"tool_use"')) return []
  const at = Date.parse(line.match(/"timestamp":"([^"]+)"/)?.[1] ?? '') || 0
  const out: (Omit<SkillHit, 'kind'> & { kind?: string })[] = []
  for (const m of line.matchAll(READ_PATH)) {
    const [, tool, , raw] = m
    if (tool === 'Skill') {
      const name = raw.split(':').pop() ?? raw
      const plugin = raw.includes(':') ? raw.split(':')[0] : null
      const cands = packs.flatMap((p) => p.skills.filter((s) => s.name === name).map((s) => ({ p, s })))
      const hit = cands.find((c) => plugin && c.p.id.includes(plugin)) ?? cands[0]
      out.push(hit ? { pack: hit.p.id, skill: hit.s.id, file: hit.s.path, session, project, at, via: 'skill' } : { pack: 'builtin', skill: `builtin/${raw}`, file: raw, session, project, at, via: 'skill' })
      continue
    }
    const text = raw.replace(/\\\//g, '/')
    for (const p of packs) {
      if (!p.match || !text.includes(`${p.match}/`)) continue
      if (tool === 'Bash' && !/\b(cat|sed|head|tail|less|bat|rg|grep)\b/.test(text)) continue
      const start = text.indexOf(`${p.match}/`)
      const file = text.slice(start).split(/[\s'"|;&<>]/)[0]
      if (/\/(README|LICENSE)(\.md)?$/i.test(file)) continue
      const skill = [...p.skills].sort((a, b) => b.match.length - a.match.length).find((s) => file.startsWith(`${s.match}/`))
      out.push({ pack: p.id, skill: skill?.id ?? null, file, session, project, at, via: 'read' })
    }
  }
  return out.map((h) => ({ ...h, kind }))
}

export function packsMentioned(text: string, packs: SkillPack[]): string[] {
  return packs.filter((p) => p.source === 'vendored' && (text.includes(p.match) || text.includes(`${p.id}/SKILL.md`))).map((p) => p.id)
}

export const REQUEST_KINDS: { id: string; label: string; test: RegExp }[] = [
  { id: 'motion', label: 'Animation or polish', test: /\b(animat\w*|motion|transitions?|easing|spring|drag\w*|gestures?|polish\w*|feel (better|smooth|snappy)|jank\w*)\b/i },
  { id: 'learn', label: 'Tutoring or study', test: /\b(tutor\w*|socratic|study\w*|exam|lecture|homework|quiz\w*|teach\w*)\b/i },
  { id: 'ui', label: 'UI request', test: /\b(ui|screens?|page|buttons?|layout|css|design\w*|tabs?|panels?|modals?|charts?|components?|styl\w+|icons?|header|sidebar|visual\w*|menus?|dialogs?|forms?|shadcn|card|pane)\b/i },
  { id: 'ship', label: 'Ship or review', test: /\b(ship\w*|pr|pull request|release|review\w*|merge\w*)\b/i },
  { id: 'research', label: 'Research or training', test: /\b(research\w*|papers?|experiments?|training|train|runs?|gpu|eval\w*|dataset)\b/i },
  { id: 'fix', label: 'Bug or fix', test: /\b(bug|fix\w*|broken|crash\w*|error|fails?|stuck)\b/i }
]
export const OTHER_KIND = { id: 'other', label: 'Other request' }

export function requestKind(prompt: string): string {
  return REQUEST_KINDS.find((k) => k.test.test(prompt))?.id ?? OTHER_KIND.id
}

const kindLabel = (id: string) => REQUEST_KINDS.find((k) => k.id === id)?.label ?? OTHER_KIND.label

export function promptOf(line: string): string | null {
  if (!line.includes('"type":"user"') || line.includes('"tool_result"') || line.includes('"isMeta":true')) return null
  let j: { type?: string; message?: { role?: string; content?: unknown } }
  try {
    j = JSON.parse(line)
  } catch {
    return null
  }
  if (j.type !== 'user' || j.message?.role !== 'user') return null
  const c = j.message.content
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x: { type?: string; text?: string }) => (x?.type === 'text' ? (x.text ?? '') : '')).join('\n') : ''
  const t = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').replace(/<(command|local-command)[^>]*>[\s\S]*?<\/[^>]*>/g, '').trim()
  return t ? t.slice(0, 1500) : null
}

export interface RegistryChat {
  id: string
  title?: string
  role?: string
  scope?: string
  coordinator?: string
  agentName?: string
  codexSessionId?: string
}

export function chatAgents(rows: RegistryChat[]): Record<string, string> {
  const by = new Map(rows.map((c) => [c.id, c]))
  const out: Record<string, string> = {}
  for (const c of rows) {
    const boss = c.role === 'coordinator' ? c : c.coordinator ? by.get(c.coordinator) : undefined
    out[c.codexSessionId ?? c.id] = boss ? (boss.title ?? boss.agentName ?? 'Coordinator') : c.scope === 'jarvis' ? 'Jarvis' : 'Chats you started'
  }
  return out
}

export function agentOf(agents: Record<string, string>, session: string, project: string): string {
  return agents[session] ?? (/lessons/i.test(project) ? 'Learn tutor' : `Other chats · ${projectLabel(project)}`)
}

export interface SkillsInput {
  since: number
  until: number
  host: string
  packs: SkillPack[]
  loaders: SkillLoader[]
  hits: SkillHit[]
  ships: ShipRecord[]
  titles: Record<string, string>
  agents: Record<string, string>
  scan: SkillsView['scan']
  errors: string[]
}

export function skillsView(input: SkillsInput): SkillsView {
  const hits = input.hits.filter((h) => !input.since || h.at >= input.since)
  const packs = [...input.packs]
  if (hits.some((h) => h.pack === 'builtin')) {
    const names = [...new Set(hits.filter((h) => h.pack === 'builtin').map((h) => h.skill!))]
    packs.push({ id: 'builtin', label: 'Built-in skills', source: 'builtin', path: '', match: '', loading: 'preloaded', skills: names.map((n) => ({ id: n, pack: 'builtin', name: n.replace(/^builtin\//, ''), about: 'Ships inside Claude Code or claude.ai, so there is no file here.', path: '', match: '' })) })
  }
  const shipsBy = new Map<string, ShipRecord[]>()
  for (const s of input.ships) shipsBy.set(s.chat, [...(shipsBy.get(s.chat) ?? []), s])
  const chats: Record<string, SkillChat[]> = {}
  const uses = new Map<string, SkillUse & { sessions: Set<string> }>()
  const flows = new Map<string, SkillFlow & { sessions: Set<string> }>()
  const agentChats = new Map<string, Set<string>>()
  const kindChats = new Map<string, Set<string>>()
  const add = (m: Map<string, Set<string>>, k: string, s: string) => m.set(k, (m.get(k) ?? new Set()).add(s))
  for (const p of packs) {
    const mine = hits.filter((h) => h.pack === p.id)
    const by = new Map<string, SkillHit[]>()
    for (const h of mine) by.set(h.session, [...(by.get(h.session) ?? []), h])
    chats[p.id] = [...by.entries()]
      .map(([session, hs]) => ({
        session,
        project: hs[0].project,
        title: input.titles[session] ?? `${projectLabel(hs[0].project)} · ${session.slice(0, 8)}`,
        agent: agentOf(input.agents, session, hs[0].project),
        kinds: [...new Set(hs.map((h) => h.kind || OTHER_KIND.id))],
        at: Math.max(...hs.map((h) => h.at)),
        reads: hs.length,
        skills: [...new Set(hs.flatMap((h) => (h.skill ? [h.skill] : [])))],
        files: [...new Set(hs.map((h) => h.file))],
        prs: (shipsBy.get(session) ?? []).filter((s) => s.at >= Math.min(...hs.map((h) => h.at))).map((s) => ({ pr: s.pr, title: s.title, state: s.state }))
      }))
      .sort((a, b) => b.at - a.at)
    for (const h of mine) {
      const kind = h.kind || OTHER_KIND.id
      const agent = agentOf(input.agents, h.session, h.project)
      const uk = `${p.id}\n${kind}`
      const u = uses.get(uk) ?? { pack: p.id, kind, chats: 0, reads: 0, sessions: new Set<string>() }
      u.reads++
      u.sessions.add(h.session)
      uses.set(uk, u)
      const fk = `${agent}\n${kind}`
      const f = flows.get(fk) ?? { agent, kind, chats: 0, sessions: new Set<string>() }
      f.sessions.add(h.session)
      flows.set(fk, f)
      add(agentChats, agent, h.session)
      add(kindChats, kind, h.session)
    }
  }
  const all = Object.values(chats).flat()
  const agents = [...agentChats.entries()]
    .map(([id, ss]) => {
      const ks = new Set(all.filter((c) => c.agent === id).flatMap((c) => c.kinds))
      return { id, label: id, chats: ss.size, sub: `${ss.size} chat${ss.size === 1 ? '' : 's'} · ${ks.size} kind${ks.size === 1 ? '' : 's'}` }
    })
    .sort((a, b) => b.chats - a.chats || a.label.localeCompare(b.label))
  const order = [...REQUEST_KINDS.map((k) => k.id), OTHER_KIND.id]
  const kinds = [...kindChats.entries()].map(([id, ss]) => ({ id, label: kindLabel(id), chats: ss.size })).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  return {
    since: input.since,
    until: input.until,
    host: input.host,
    packs: packs.map((p) => {
      const cs = chats[p.id] ?? []
      return { ...p, chats: cs.length, reads: cs.reduce((n, c) => n + c.reads, 0), prs: new Set(cs.flatMap((c) => c.prs.map((x) => x.pr))).size, last: cs[0]?.at ?? null }
    }),
    loaders: input.loaders.filter((l) => l.packs.length),
    agents,
    kinds,
    flows: [...flows.values()].map(({ sessions, ...f }) => ({ ...f, chats: sessions.size })),
    uses: [...uses.values()].map(({ sessions, ...u }) => ({ ...u, chats: sessions.size })),
    chats,
    scan: input.scan,
    errors: input.errors
  }
}

export const SK_BOX = { w: 220, h: 50 }
export const SK_COL = [130, 470, 810, 1150] as const
export const SK_ROW = 64
export const SK_TOP = 56
export const SK_W = 1280

export type SkCol = 0 | 1 | 2 | 3
export interface SkNode {
  key: string
  col: SkCol
  x: number
  y: number
  label: string
  sub: string
  off?: boolean
}
export interface SkEdge {
  key: string
  from: string
  to: string
  count: number
  d: string
  lx: number
  ly: number
}

const SOURCE_ORDER: Record<SkillSource, number> = { vendored: 0, user: 1, plugin: 2, builtin: 3 }

export function skillsLayout(v: SkillsView): { nodes: SkNode[]; edges: SkEdge[]; h: number } {
  const packs = [...v.packs].sort((a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] || b.chats - a.chats || a.label.localeCompare(b.label))
  const col = <T,>(items: T[], c: SkCol, mk: (t: T) => Omit<SkNode, 'col' | 'x' | 'y'>): SkNode[] => items.map((t, i) => ({ ...mk(t), col: c, x: SK_COL[c], y: SK_TOP + i * SK_ROW }))
  const rows = Math.max(v.agents.length, v.kinds.length, packs.length, v.loaders.length, 1)
  const center = (ns: SkNode[]) => {
    const pad = ((rows - ns.length) * SK_ROW) / 2
    return ns.map((n) => ({ ...n, y: n.y + pad }))
  }
  const nodes = [
    ...center(col(v.agents, 0, (a) => ({ key: `agent:${a.id}`, label: a.label, sub: a.sub }))),
    ...center(col(v.kinds, 1, (k) => ({ key: `kind:${k.id}`, label: k.label, sub: `${k.chats} chat${k.chats === 1 ? '' : 's'}` }))),
    ...center(col(packs, 2, (p) => ({ key: `pack:${p.id}`, label: p.label, sub: `${p.skills.length} skill${p.skills.length === 1 ? '' : 's'} · ${p.loading === 'off' ? 'turned off' : p.loading === 'preloaded' ? 'in every chat' : 'read on demand'}`, off: p.loading === 'off' }))),
    ...center(col(v.loaders, 3, (l) => ({ key: `loader:${l.id}`, label: l.label, sub: LOADER_SUB[l.kind] })))
  ]
  const at = new Map(nodes.map((n) => [n.key, n]))
  const curve = (key: string, from: string, to: string, count: number, t = 0.5): SkEdge | null => {
    const a = at.get(from)
    const b = at.get(to)
    if (!a || !b) return null
    const x1 = a.x + SK_BOX.w / 2
    const x2 = b.x - SK_BOX.w / 2 - 4
    const mx = (x1 + x2) / 2
    const u = 1 - t
    const lx = u * u * u * x1 + 3 * u * t * mx + t * t * t * x2
    const ly = (u * u * u + 3 * u * u * t) * a.y + (3 * u * t * t + t * t * t) * b.y
    return { key, from, to, count, d: `M${x1},${a.y} C${mx},${a.y} ${mx},${b.y} ${x2},${b.y}`, lx, ly }
  }
  const y = (k: string) => at.get(k)?.y ?? 0
  const spread = <T,>(list: T[], self: T, into: (t: T) => string, from: (t: T) => string, lo = 0.3, span = 0.55) => {
    const same = list.filter((w) => into(w) === into(self)).sort((p, q) => y(from(p)) - y(from(q)))
    return same.length < 2 ? lo + span / 2 : lo + (span * same.indexOf(self)) / (same.length - 1)
  }
  const edges = [
    ...v.flows.map((f) => curve(`flow:${f.agent}:${f.kind}`, `agent:${f.agent}`, `kind:${f.kind}`, f.chats, spread(v.flows, f, (w) => w.kind, (w) => `agent:${w.agent}`, 0.62, 0.3))),
    ...v.uses.map((u) => curve(`use:${u.kind}:${u.pack}`, `kind:${u.kind}`, `pack:${u.pack}`, u.chats, spread(v.uses, u, (w) => w.pack, (w) => `kind:${w.kind}`))),
    ...v.loaders.flatMap((l) => l.packs.map((p) => curve(`load:${l.id}:${p}`, `pack:${p}`, `loader:${l.id}`, 0)))
  ].filter((e): e is SkEdge => !!e)
  return { nodes, edges, h: SK_TOP * 2 + (rows - 1) * SK_ROW }
}

const LOADER_SUB: Record<LoaderKind, string> = { rules: 'rules file', script: 'script', code: 'app code', profile: 'agent profile', auto: 'Claude Code itself' }
