export const LEDGER_PATH = 'ledger/experiments.jsonl'

export const companySlug = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')

export const ledgerFile = (folder: string): string => `${folder.replace(/\/+$/, '')}/${LEDGER_PATH}`

export interface LedgerRow {
  id: string
  title: string
  status: string
  verdict: string | null
  owner: string | null
  updated: string | null
}

export interface LedgerSummary {
  total: number
  status: Record<string, number>
  verdict: Record<string, number>
  recent: LedgerRow[]
  bad: number
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

export function ledgerSummary(text: string, recent = 5): LedgerSummary {
  const rows: LedgerRow[] = []
  let bad = 0
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const o = JSON.parse(line) as Record<string, unknown>
      const id = str(o.id)
      if (!o || typeof o !== 'object' || !id) throw new Error('no id')
      rows.push({ id, title: str(o.title) ?? id, status: str(o.status) ?? 'unknown', verdict: str(o.verdict), owner: str(o.owner), updated: str(o.updated) })
    } catch {
      bad++
    }
  }
  const byId = new Map<string, LedgerRow>()
  for (const r of rows) byId.set(r.id, r)
  const list = [...byId.values()]
  const count = (k: (r: LedgerRow) => string | null) => {
    const out: Record<string, number> = {}
    for (const r of list) {
      const v = k(r)
      if (v) out[v] = (out[v] ?? 0) + 1
    }
    return out
  }
  const order = list.map((r, i) => ({ r, i })).sort((a, b) => (b.r.updated ?? '').localeCompare(a.r.updated ?? '') || b.i - a.i)
  return { total: list.length, status: count((r) => r.status), verdict: count((r) => r.verdict), recent: order.slice(0, recent).map((x) => x.r), bad }
}

export interface CompanyHome {
  name: string
  folder: string | null
  post: { id: string; title: string; summary: string | null } | null
  postId: string
  ledger: { path: string; summary: LedgerSummary | null }
}

export function companyHome(input: { name: string; folder: string | null; post: { title?: unknown; summary?: unknown } | null; ledgerText: string | null }): CompanyHome {
  const postId = companySlug(input.name)
  const path = input.folder ? ledgerFile(input.folder) : LEDGER_PATH
  return {
    name: input.name,
    folder: input.folder,
    postId,
    post: input.post ? { id: postId, title: str(input.post.title) ?? input.name, summary: str(input.post.summary) } : null,
    ledger: { path, summary: input.ledgerText === null ? null : ledgerSummary(input.ledgerText) }
  }
}

export function homePost(p: { name: string; about: string; folder: string; lead: string; cto: string; cro: string; reportsTo: string; today: string }): string {
  const ledger = ledgerFile(p.folder)
  return `---
title: "${p.name.replace(/"/g, '\\"')}: progress dashboard"
summary: "${(p.about || `${p.name}, an autonomous spinout run by ${p.lead}`).replace(/"/g, '\\"').replace(/\n/g, ' ')}"
---

**Status (${p.today}):** Just started from Neurath's new-company template. ${p.lead} (COO) writes the plan in \`${p.folder}/PLAN.md\`. Own spend: **$0 / $0**.

| Dimension | Current state | Source |
|---|---|---|
| **North star** | Set by ${p.lead} with Owner through ${p.reportsTo} | \`PLAN.md\` |
| **First milestone** | Not set yet | \`PLAN.md\` |
| **Spend** | $0 own spend; reserved items go to ${p.reportsTo} | company rules |
| **Active bottleneck** | Named by ${p.cto} (CTO) with its number | ${p.cto} |
| **Needs Owner** | Nothing yet | ${p.reportsTo} |

## Experiments

Every experiment is one JSON line in \`${ledger}\`, written before it runs (${p.cro} owns it): \`id\`, \`title\`, \`owner\`, \`status\` (planned, in_progress, done, dropped), \`bound\`, \`mechanism\`, \`prediction\`, \`win_bar\`, \`tie_bar\`, \`lose_bar\`, then \`measured\` and \`verdict\` (pending, win, tie, lose) once it has run, and \`updated\` (YYYY-MM-DD). Neurath's Companies screen reads it for the ledger summary.

## How to keep this post

${p.lead} updates the status line and the table whenever something changes, with real numbers and their sources; deeper write-ups go in posts under this one.
`
}
