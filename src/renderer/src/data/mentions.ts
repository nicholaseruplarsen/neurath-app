export function mentionQuery(draft: string, caret: number): { query: string; start: number } | null {
  const m = draft.slice(0, caret).match(/(^|\s)@([\w./-]*)$/)
  return m ? { query: m[2], start: caret - m[2].length - 1 } : null
}

export function matchFiles(files: string[], query: string, max = 8): string[] {
  const q = query.toLowerCase()
  const name = (p: string) => p.slice(p.lastIndexOf('/') + 1).toLowerCase()
  const starts = files.filter((p) => name(p).startsWith(q))
  const contains = files.filter((p) => !name(p).startsWith(q) && p.toLowerCase().includes(q))
  const subsequence = q.length > 1 ? files.filter((p) => !p.toLowerCase().includes(q) && isSubsequence(q, p.toLowerCase())) : []
  return [...starts, ...contains, ...subsequence].slice(0, max)
}

export interface MentionAgent {
  id: string
  name: string
  role: string
  hue: number
  model: string | null
  kind: string
  archived?: boolean
}

export function matchAgents(rows: MentionAgent[], query: string, max = 6): MentionAgent[] {
  const q = query.toLowerCase()
  const rank = (r: MentionAgent): number => {
    const n = r.name.toLowerCase()
    const role = (r.role ?? '').toLowerCase()
    if (n.startsWith(q)) return 0
    if (role.split(/\W+/).some((w) => w.startsWith(q))) return 1
    if (n.includes(q) || role.includes(q)) return 2
    return -1
  }
  return rows
    .filter((r) => !r.archived && r.name)
    .map((r) => ({ r, k: rank(r) }))
    .filter((x) => x.k >= 0)
    .sort((a, b) => a.k - b.k)
    .slice(0, max)
    .map((x) => x.r)
}

export function agentMentionText(a: { id: string; name: string }): string {
  return `[@${a.name}](#/session/claude-code/${a.id})`
}

function isSubsequence(q: string, s: string): boolean {
  let i = 0
  for (const ch of s) if (ch === q[i] && ++i === q.length) return true
  return false
}
