import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { companySlug } from '../shared/company-home'
import { companyName, companyPlan, nameClashes, planSummary, roleModels, type CompanyPlan, type CompanyRoleKey } from '../shared/company-template'
import { resolveModel } from '../shared/inbox'
import { enqueue, type AgentConfig } from './agent'
import { writeNotes } from './agent-notes'
import { awayCall, awayHost } from './away'
import { ChatRegistry } from './chats'
import { agentNames } from './inbox'
import { createOrchestrator } from './made-orchestrators'

export interface CompanyResult {
  dryRun: boolean
  plan: CompanyPlan
  summary: string
  clashes: string[]
  created: { key: CompanyRoleKey; id: string; name: string; model?: string }[]
  lead: { id: string; name: string } | null
  post?: { id: string; made: boolean; error?: string }
}

export interface HomeKb {
  exists: (id: string) => Promise<boolean>
  write: (id: string, text: string) => Promise<unknown>
}

const BY = 'Neurath (New company…)'
const RESERVED = ['jarvis', 'harness', 'venture', 'analyst', 'compute', 'owner', 'you']
const MAC_DESKTOP = '~/Desktop'

export async function newCompany(config: AgentConfig, input: unknown, dryRun: unknown, kb?: HomeKb): Promise<CompanyResult> {
  const dry = dryRun !== false
  if (process.platform === 'darwin') {
    if (!awayHost()) throw new Error('A company’s sessions run on devbox, and devbox isn’t connected (no away backend is set)')
    return (await awayCall(dry ? 'company.plan' : 'company.create', [input], 60_000)) as CompanyResult
  }
  const raw = (input ?? {}) as Record<string, unknown>
  let slug: string | null = null
  try {
    slug = companySlug(companyName(raw.name))
  } catch {}
  const postExists = slug && kb ? await kb.exists(slug).catch(() => false) : false
  const r = companyOnThisHost(config, raw, dry, undefined, postExists)
  if (dry || !kb) return r
  if (postExists) return { ...r, post: { id: r.plan.home.post, made: false } }
  try {
    await kb.write(r.plan.home.post, r.plan.home.postText)
    return { ...r, post: { id: r.plan.home.post, made: true } }
  } catch (e) {
    return { ...r, post: { id: r.plan.home.post, made: false, error: (e as Error).message }, summary: `${r.summary}\nCouldn’t write post:${r.plan.home.post}: ${(e as Error).message}` }
  }
}

export function companyOnThisHost(config: AgentConfig, input: Record<string, unknown>, dry: boolean, kickOffLead: (chat: string, text: string) => void = (chat, text) => enqueue(config, chat, text), postExists = false): CompanyResult {
  const chats = new ChatRegistry(config.dir).read()
  const jarvis = chats.find((c) => c.scope === 'jarvis' && !c.archived)
  if (!jarvis) throw new Error('No Jarvis chat to report to; a company reports to Jarvis')
  const names = agentNames(config.dir, config.cwd)
  const open = new Set(chats.filter((c) => !c.archived).map((c) => c.id))
  const taken = [...RESERVED, ...Object.entries(names).filter(([id]) => open.has(id)).map(([, n]) => n.name), ...chats.filter((c) => !c.archived && c.title).map((c) => c.title!)]
  const desktop = existsSync(MAC_DESKTOP) ? MAC_DESKTOP : join(homedir(), 'Desktop')
  const plan = companyPlan({ name: String(input.name ?? ''), about: input.about == null ? undefined : String(input.about), folder: input.folder == null ? undefined : String(input.folder) }, { jarvis: { name: names[jarvis.id]?.name ?? 'Jarvis', id: jarvis.id }, desktop })
  if (!plan.folder.startsWith('/')) throw new Error(`The folder must be an absolute path: ${plan.folder}`)
  const clashes = nameClashes(plan.name, taken)
  const existing = { folder: existsSync(plan.folder), files: plan.files.map((f) => f.path).filter((p) => existsSync(p)), post: postExists }
  const models = roleModels(input)
  const modelLine = Object.keys(models).length ? `\nModels: ${plan.roles.map((r) => `${r.name} ${models[r.key] ? resolveModel(models[r.key]!) : 'default'}`).join(', ')}` : ''
  const summary = planSummary(plan, existing) + modelLine + (clashes.length ? `\nBlocked: ${clashes.join(', ')} already exist${clashes.length === 1 ? 's' : ''}; pick another company name` : '')
  if (dry) return { dryRun: true, plan, summary, clashes, created: [], lead: null }
  if (clashes.length) throw new Error(`${clashes.join(', ')} already exist${clashes.length === 1 ? 's' : ''}; pick another company name`)

  mkdirSync(plan.folder, { recursive: true })
  const fresh = !existsSync(join(plan.folder, '.git'))
  for (const f of plan.files)
    if (!existing.files.includes(f.path)) {
      mkdirSync(dirname(f.path), { recursive: true })
      writeFileSync(f.path, f.text)
    }
  if (fresh) {
    try {
      execFileSync('git', ['init', '-q'], { cwd: plan.folder })
      execFileSync('git', ['add', '-A'], { cwd: plan.folder })
      execFileSync('git', ['commit', '-qm', `${plan.name}: init from Neurath's new-company template`], { cwd: plan.folder })
    } catch {}
  }

  const ids = new Map<CompanyRoleKey, string>()
  const created: CompanyResult['created'] = []
  for (const r of plan.roles) {
    const made = createOrchestrator(config, { name: r.name, cwds: [plan.folder], parent: r.parent ? ids.get(r.parent)! : null, brief: r.brief, start: false, company: plan.name, roleTag: r.roleTag })
    ids.set(r.key, made.id)
    const model = models[r.key] ? resolveModel(models[r.key]!) : undefined
    if (model) new ChatRegistry(config.dir).update(made.id, { claudeModel: model })
    created.push({ key: r.key, id: made.id, name: r.name, ...(model ? { model } : {}) })
    for (const [section, text] of Object.entries(r.profile)) writeNotes(config.dir, made.id, section, text, BY)
  }
  const lead = plan.roles.find((r) => r.key === 'coo')!
  const leadId = ids.get('coo')!
  const registry = new ChatRegistry(config.dir)
  registry.update(jarvis.id, { members: [...new Set([...(registry.get(jarvis.id)?.members ?? []), leadId])] })
  kickOffLead(leadId, kickoff(plan, lead.name))
  return { dryRun: false, plan, summary: summary.replace(' (dry run: nothing created)', ' (created)'), clashes: [], created, lead: { id: leadId, name: lead.name } }
}

function kickoff(p: CompanyPlan, lead: string): string {
  return `From Neurath (automatic), not from Owner.

You are ${lead}, the COO of ${p.name}, just made with New company…: the Lead of the ${p.group} group in the Agents list, reporting to ${p.reportsTo.name}. Your C-suite exists and waits for your briefs: ${p.companiesEntry.swarm.join(', ')}. You work in ${p.folder}. Your progress dashboard for Owner is post:${p.home.post} in Notes (keep it current) and your experiment ledger is ${p.home.ledger}. Your standing brief is in your instructions: start on it now, and reply with the plan and what you started.`
}
