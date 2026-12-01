export const DELETED = 'Recently Deleted'
export const DEFAULT_FOLDER = 'Notes'

export interface NoteSource {
  chat: string
  index: number
  provider?: string
  from?: string
  at?: string
  chatTitle?: string
}

export interface LearnNote {
  id: string
  folder: string
  title: string
  body: string
  source: NoteSource | null
  created: string
  updated: string
  deletedFrom?: string
}

export interface NotesStore {
  folders: string[]
  notes: LearnNote[]
}

export interface PinNoteRequest {
  text: string
  folder?: string
  title?: string
  source?: NoteSource | null
  blank?: boolean
}

export interface NoteChange {
  id: string
  title?: string
  body?: string
  folder?: string
}

export type FolderOp = { op: 'add'; name: string } | { op: 'rename'; name: string; to: string } | { op: 'remove'; name: string }

export const EMPTY: NotesStore = { folders: [DEFAULT_FOLDER], notes: [] }

const clean = (name: unknown): string => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)

const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  times: '×', cdot: '·', le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠', approx: '≈', infty: '∞', sum: 'Σ', prod: 'Π', in: '∈', to: '→', rightarrow: '→', perp: '⊥', mid: '|', dots: '…', ldots: '…', cdots: '…'
}
const SUB: Record<string, string> = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', n: 'ₙ', t: 'ₜ', x: 'ₓ' }
const SUP: Record<string, string> = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', n: 'ⁿ', i: 'ⁱ', T: 'ᵀ' }

export function mathText(tex: string): string {
  return tex
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)')
    .replace(/\\(?:mathrm|mathbf|mathit|text|operatorname|hat|bar|tilde)\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:left|right|big|Big|quad|qquad)\b|\\[,;!]/g, ' ')
    .replace(/\\([A-Za-z]+)/g, (_, name: string) => SYMBOLS[name] ?? name)
    .replace(/([_^])\{?([0-9A-Za-z])\}?(?![A-Za-z0-9}])/g, (_m, op: string, c: string) => (op === '_' ? SUB[c] : SUP[c]) ?? (op === '^' ? `^${c}` : c))
    .replace(/[{}_]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function plainLine(md: string): string {
  return md
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, t: string) => mathText(t))
    .replace(/\$([^$\n]+)\$/g, (_, t: string) => mathText(t))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function titleFrom(md: string): string {
  const first = md.split('\n').map(plainLine).find((l) => l.length > 0) ?? ''
  const cut = first.split(/(?<=[.:?!])\s/)[0] ?? first
  const t = (cut.length >= 8 ? cut : first).replace(/[.:]$/, '')
  return t.length > 70 ? `${t.slice(0, 69).trimEnd()}…` : t || 'New note'
}

export function previewOf(n: LearnNote): string {
  const rest = n.body.split('\n').map(plainLine).filter(Boolean)
  const lines = rest[0] && titleFrom(rest[0]) === n.title ? rest.slice(1) : rest
  return lines.join(' ').slice(0, 160) || 'No additional text'
}

export function normalise(raw: unknown): NotesStore {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<NotesStore>
  const notes = Array.isArray(s.notes) ? s.notes.filter((n): n is LearnNote => !!n && typeof n.id === 'string' && typeof n.body === 'string') : []
  const folders = [...new Set([...(Array.isArray(s.folders) ? s.folders.map(clean).filter(Boolean) : []), ...notes.map((n) => n.folder).filter((f) => f !== DELETED)])].filter((f) => f !== DELETED)
  return { folders: folders.length ? folders : [DEFAULT_FOLDER], notes }
}

export function pinNote(s: NotesStore, r: PinNoteRequest, id: string, now: string): { store: NotesStore; note: LearnNote } {
  const body = String(r?.text ?? '').trim()
  if (!body && !r.blank) throw new Error('Nothing to pin: the selection is empty')
  const folder = clean(r.folder) || s.folders[0] || DEFAULT_FOLDER
  if (folder === DELETED) throw new Error(`Notes can’t be made in ${DELETED}`)
  const note: LearnNote = { id, folder, title: clean(r.title) || titleFrom(body), body, source: r.source ?? null, created: now, updated: now }
  const folders = s.folders.includes(folder) ? s.folders : [...s.folders, folder]
  return { store: { folders, notes: [...s.notes, note] }, note }
}

export function changeNote(s: NotesStore, c: NoteChange, now: string): { store: NotesStore; note: LearnNote } {
  const old = s.notes.find((n) => n.id === c?.id)
  if (!old) throw new Error('That note no longer exists')
  const folder = c.folder === undefined ? old.folder : clean(c.folder)
  if (!folder) throw new Error('A folder needs a name')
  const note: LearnNote = {
    ...old,
    title: c.title === undefined ? old.title : clean(c.title) || titleFrom(c.body ?? old.body),
    body: c.body === undefined ? old.body : c.body,
    folder,
    updated: now
  }
  if (folder !== DELETED) delete note.deletedFrom
  const folders = folder === DELETED || s.folders.includes(folder) ? s.folders : [...s.folders, folder]
  return { store: { folders, notes: s.notes.map((n) => (n.id === note.id ? note : n)) }, note }
}

export function removeNote(s: NotesStore, id: string, now: string): { store: NotesStore; gone: boolean } {
  const old = s.notes.find((n) => n.id === id)
  if (!old) throw new Error('That note no longer exists')
  if (old.folder === DELETED) return { store: { ...s, notes: s.notes.filter((n) => n.id !== id) }, gone: true }
  const note = { ...old, folder: DELETED, deletedFrom: old.folder, updated: now }
  return { store: { ...s, notes: s.notes.map((n) => (n.id === id ? note : n)) }, gone: false }
}

export function restoreNote(s: NotesStore, id: string, now: string): { store: NotesStore; note: LearnNote } {
  const old = s.notes.find((n) => n.id === id)
  if (!old) throw new Error('That note no longer exists')
  return changeNote(s, { id, folder: old.deletedFrom || s.folders[0] || DEFAULT_FOLDER }, now)
}

export function folderOp(s: NotesStore, f: FolderOp): NotesStore {
  const name = clean(f?.name)
  if (!name) throw new Error('A folder needs a name')
  if (name === DELETED) throw new Error(`“${DELETED}” is kept by Notes`)
  if (f.op === 'add') {
    if (s.folders.includes(name)) throw new Error(`There is already a folder “${name}”`)
    return { ...s, folders: [...s.folders, name] }
  }
  if (!s.folders.includes(name)) throw new Error(`No folder “${name}”`)
  if (f.op === 'rename') {
    const to = clean(f.to)
    if (!to || to === DELETED) throw new Error('Pick another name')
    if (to !== name && s.folders.includes(to)) throw new Error(`There is already a folder “${to}”`)
    return {
      folders: s.folders.map((x) => (x === name ? to : x)),
      notes: s.notes.map((n) => (n.folder === name ? { ...n, folder: to } : n.deletedFrom === name ? { ...n, deletedFrom: to } : n))
    }
  }
  const folders = s.folders.filter((x) => x !== name)
  return {
    folders: folders.length ? folders : [DEFAULT_FOLDER],
    notes: s.notes.map((n) => (n.folder === name ? { ...n, folder: DELETED, deletedFrom: name } : n))
  }
}

export function matches(n: LearnNote, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = `${n.title}\n${n.body}\n${n.folder}\n${n.source?.from ?? ''}\n${n.source?.chatTitle ?? ''}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

export function dateGroup(iso: string, now: Date): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return 'Older'
  const today = dayStart(now)
  const day = 86_400_000
  if (t >= today) return 'Today'
  if (t >= today - day) return 'Yesterday'
  if (t >= today - 7 * day) return 'Previous 7 Days'
  if (t >= today - 30 * day) return 'Previous 30 Days'
  const d = new Date(t)
  return d.getFullYear() === now.getFullYear() ? d.toLocaleString('en-GB', { month: 'long' }) : String(d.getFullYear())
}

export function groupNotes(notes: LearnNote[], now: Date): { label: string; notes: LearnNote[] }[] {
  const sorted = [...notes].sort((a, b) => b.updated.localeCompare(a.updated))
  const out: { label: string; notes: LearnNote[] }[] = []
  for (const n of sorted) {
    const label = dateGroup(n.updated, now)
    const last = out[out.length - 1]
    if (last?.label === label) last.notes.push(n)
    else out.push({ label, notes: [n] })
  }
  return out
}

export function folderCounts(s: NotesStore): Record<string, number> {
  const c: Record<string, number> = {}
  for (const f of s.folders) c[f] = 0
  for (const n of s.notes) c[n.folder] = (c[n.folder] ?? 0) + 1
  return c
}
