import { readFileSync } from 'node:fs'
import type { ManagedChat } from './chats'
import { companyHome, companySlug, ledgerFile, type CompanyHome } from '../shared/company-home'
import type { CompanyLead } from '../shared/companies'
import { ORCHESTRATORS } from './orchestrators'

const ofCompany = (c: ManagedChat) => !!(c.made as { company?: string } | undefined)?.company
const executive = (c: ManagedChat) => !ofCompany(c) && /^C[A-Z]O$/.test(c.roleTag?.trim() ?? '')
const ORDER = ['compute', 'venture']

export function companyLeads(chats: ManagedChat[], harness: string | null): CompanyLead[] {
  const open = chats.filter((c) => !c.archived && !c.judge && c.role === 'coordinator' && c.scope !== 'jarvis' && !executive(c))
  const scoped = ORDER.flatMap((s) => {
    const c = open.find((x) => x.scope === s)
    return c ? [{ id: c.id, name: ORCHESTRATORS.find((o) => o.scope === s)!.name, createdAt: c.createdAt }] : []
  })
  const made = open
    .filter((c) => !c.scope && c.made?.group && c.id !== harness)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((c) => ({ id: c.id, name: c.made!.group!, createdAt: c.createdAt }))
  const h = harness ? open.find((c) => c.id === harness) : undefined
  return [...scoped, ...made, ...(h ? [{ id: h.id, name: 'Harness', createdAt: h.createdAt }] : [])]
}

export async function companyHomeOf(chats: ManagedChat[], id: string, harness: string | null, readPost: (id: string) => Promise<{ title?: unknown; summary?: unknown }>): Promise<CompanyHome | null> {
  const lead = companyLeads(chats, harness).find((l) => l.id === id)
  const chat = chats.find((c) => c.id === id)
  if (!lead || !chat) return null
  const folder = chat.made?.dirs?.[0] ?? chat.cwd ?? null
  let ledgerText: string | null = null
  if (folder)
    try {
      ledgerText = readFileSync(ledgerFile(folder), 'utf8')
    } catch {}
  const post = await readPost(companySlug(lead.name)).catch(() => null)
  return companyHome({ name: lead.name, folder, post, ledgerText })
}
