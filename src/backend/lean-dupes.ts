import type { ChatTokens } from './lean-ledger'

const DAY = 86_400_000
export interface PrInfo {
  title: string
  files: string[]
  mergedAt: string | null
}
export interface DupPair {
  later: ChatTokens
  earlier: ChatTokens
  reason: 'a' | 'b'
  score: number
}

const IGNORED = /(^|\/)(docs\/feature-map\.md|docs\/method-index\.md|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/
const STOP = new Set(
  'a an and are as at be but by can do does for from has have in into is it its no not of on or so that the their then there this to was were when which while who will with without you your we our i me my all any new now one only out over same up via each every should must just more less than also lean owner jarvis task chat'.split(' ')
)
export const tokens = (s: string): Set<string> => new Set((s.toLowerCase().match(/[a-z0-9][a-z0-9.\-_/]*[a-z0-9]|[a-z0-9]/g) ?? []).filter((w) => w.length > 1 && !STOP.has(w)))
export const jaccard = <T,>(a: Set<T>, b: Set<T>): number => {
  if (!a.size || !b.size) return 0
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n / (a.size + b.size - n)
}
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x)).length

const ROLLOVER = /^\s*(this continues the task|this is a follow-up to an earlier task)/i

export function findDuplicates(chats: ChatTokens[], briefs: Record<string, string>, prs: Record<number, PrInfo>): DupPair[] {
  const tasks = chats.filter((c) => c.kind === 'task').sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  const files = (c: ChatTokens) => new Set(c.prs.flatMap((p) => prs[p.number]?.files ?? []).filter((f) => !IGNORED.test(f)))
  const titles = (c: ChatTokens) => [c.title, ...c.prs.map((p) => prs[p.number]?.title ?? '')].join(' ')
  const info = new Map(tasks.map((c) => [c.id, { files: files(c), titleT: tokens(titles(c)), ownT: tokens(c.title.replace(/^[^:]{1,20}: /, '')), briefT: tokens(briefs[c.id] ?? '') }]))
  const out: DupPair[] = []
  for (let i = 0; i < tasks.length; i++) {
    const L = tasks[i]
    if (ROLLOVER.test(briefs[L.id] ?? '')) continue
    const l = info.get(L.id)!
    const start = Date.parse(L.startedAt)
    let best: DupPair | null = null
    for (let j = 0; j < i; j++) {
      const E = tasks[j]
      const merged = Math.max(0, ...E.prs.map((p) => Date.parse(p.at)))
      const until = Math.max(Date.parse(E.endedAt), merged ? merged + 7 * DAY : 0)
      if (start <= Date.parse(E.startedAt) || start > until) continue
      if (abTest(L.title, E.title)) continue
      if (reverts(L, E, prs) || (briefs[L.id] ?? '').includes(E.id.slice(0, 8))) continue
      const e = info.get(E.id)!
      const fj = jaccard(l.files, e.files)
      const a = l.files.size > 0 && fj >= 0.5 && shared(l.titleT, e.titleT) >= 2
      const bj = l.briefT.size >= 4 ? jaccard(l.briefT, e.briefT) : 0
      const tj = jaccard(l.ownT, e.ownT)
      const b = tj >= 0.6 && (bj >= 0.3 || !l.briefT.size)
      if (!a && !b) continue
      const p: DupPair = { later: L, earlier: E, reason: a ? 'a' : 'b', score: a ? fj : tj }
      if (!best || p.score > best.score) best = p
    }
    if (best) out.push(best)
  }
  return out
}

const models = (t: string) => new Set(t.toLowerCase().match(/\b(neon|claude|gemini|opus|sonnet|codex|gpt)\b/g) ?? [])
const abTest = (a: string, b: string) => {
  const [x, y] = [models(a), models(b)]
  return x.size > 0 && y.size > 0 && (x.size !== y.size || [...x].some((m) => !y.has(m)))
}

function reverts(L: ChatTokens, E: ChatTokens, prs: Record<number, PrInfo>): boolean {
  return L.prs.some((p) => {
    const t = prs[p.number]?.title ?? ''
    return /\brevert/i.test(t) && E.prs.some((q) => t.includes(`#${q.number}`) || (!!prs[q.number]?.title && t.includes(prs[q.number].title)))
  })
}

const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
const prList = (c: ChatTokens) => c.prs.map((p) => `#${p.number}`).join(' ') || 'no PR'

export function duplicateSection(chats: ChatTokens[], briefs: Record<string, string>, prs: Record<number, PrInfo>, now: number): string[] {
  const pairs = findDuplicates(chats, briefs, prs)
  const age = (p: DupPair) => now - Date.parse(p.later.startedAt)
  const week = pairs.filter((p) => age(p) < 7 * DAY)
  const last = pairs.filter((p) => age(p) >= 7 * DAY && age(p) < 14 * DAY)
  const read = (ps: DupPair[]) => k(ps.reduce((n, p) => n + p.later.read, 0))
  return [
    '## Duplicated work, last 7 days',
    'A task chat duplicates an earlier one when it started while that one was open or within 7 days after it merged, and (a) their merged PRs’ changed files overlap (Jaccard ≥0.5, generated docs and lockfiles ignored) with ≥2 shared title words, or (b) titles are near-identical (word Jaccard ≥0.6) and briefs overlap (≥0.3). Rollovers and follow-ups ("This continues the task", "This is a follow-up", or a brief naming the earlier chat) and reverts are not counted. Cost = context read of the later chat.',
    `- this week: ${week.length} pair${week.length === 1 ? '' : 's'}, ${read(week)} read`,
    `- last week: ${last.length} pair${last.length === 1 ? '' : 's'}, ${read(last)} read`,
    ...(week.length ? [] : ['- no pairs this week']),
    ...[...week]
      .sort((a, b) => b.later.read - a.later.read)
      .slice(0, 10)
      .map((p) => `  - ${p.later.title.slice(0, 60)} (${p.later.id.slice(0, 8)}, ${prList(p.later)}) → ${p.earlier.title.slice(0, 60)} (${p.earlier.id.slice(0, 8)}, ${prList(p.earlier)}): (${p.reason}) ${p.score.toFixed(2)}, ${k(p.later.read)} read`)
  ]
}
