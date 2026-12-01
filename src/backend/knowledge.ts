import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { KnowledgeOverview, KnowledgeOverviewResult, KnowledgeResult, KnowledgeSummary, TheoryDetailResult } from '../shared/knowledge'
import { viaSsh } from './compute'
import { swr } from './swr'

const DEFAULTS = { url: 'http://127.0.0.1:8775', ssh: 'devbox' as string | null }
const FRESH_MS = 60_000

function readConfig(): { url: string; ssh: string | null; error: string | null } {
  const cfg = readConfigFile()
  return process.env.HARNESS_AWAY === '1' ? { ...cfg, ssh: null } : cfg
}

function readConfigFile(): { url: string; ssh: string | null; error: string | null } {
  const path = process.env.HARNESS_KNOWLEDGE_FILE || join(homedir(), '.neurath', 'knowledge.json')
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return { ...DEFAULTS, error: null }
  }
  try {
    const raw = JSON.parse(text) as { url?: unknown; ssh?: unknown }
    const url = typeof raw.url === 'string' && /^https?:\/\/\S+$/.test(raw.url.trim()) ? raw.url.trim().replace(/\/+$/, '') : DEFAULTS.url
    const ssh = raw.ssh === null ? null : typeof raw.ssh === 'string' && raw.ssh.trim() ? raw.ssh.trim() : DEFAULTS.ssh
    return { url, ssh, error: null }
  } catch (e) {
    return { ...DEFAULTS, error: `${path} is not valid JSON: ${e instanceof Error ? e.message : e}` }
  }
}

async function direct(url: string): Promise<string> {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
  const text = await res.text()
  if (!res.ok) throw new Error(`${new URL(url).origin} answered ${res.status} ${res.statusText}`.trim())
  return text
}

const overviews = new WeakMap<KnowledgeSummary, KnowledgeOverview>()

function overview(s: KnowledgeSummary): KnowledgeOverview {
  const kept = overviews.get(s)
  if (kept) return kept
  const { theories, predictions, ...rest } = s
  const quantile = predictions.filter((p) => !p.legacy)
  const open = quantile.filter((p) => !p.resolution || p.resolution.status === 'open').length
  const value: KnowledgeOverview = {
    ...rest,
    theories: theories.map((t) => ({
      id: t.id,
      seq: t.seq,
      title: t.title,
      status: t.status,
      house_prior: t.house_prior,
      form: t.form,
      n_predictions: t.record?.n_predictions ?? t.predictions.length,
      earned: typeof t.record?.earned === 'number' ? t.record.earned : null,
      has_rival: t.rivals.length > 0
    })),
    counts: { quantile: quantile.length, legacy: predictions.length - quantile.length, open }
  }
  overviews.set(s, value)
  return value
}

export class Knowledge {
  async summary(): Promise<KnowledgeOverviewResult> {
    const r = await this.full()
    return r.ok ? { ok: true, source: r.source, summary: overview(r.summary) } : r
  }

  async theory(seq: number): Promise<TheoryDetailResult> {
    const r = await this.full()
    if (!r.ok) return { ok: false, error: r.error }
    const theory = r.summary.theories.find((t) => t.seq === seq)
    if (!theory) return { ok: false, error: `no Theory #${seq}` }
    const mine = new Set(theory.predictions)
    return { ok: true, theory, predictions: r.summary.predictions.filter((p) => mine.has(p.seq)) }
  }

  full(): Promise<KnowledgeResult> {
    const cfg = readConfig()
    const url = `${cfg.url}/api/addons/knowledge/summary`
    const source = cfg.ssh ? `${cfg.ssh}:${new URL(cfg.url).port || '80'}` : new URL(cfg.url).host
    if (cfg.error) return Promise.resolve({ ok: false, source, error: cfg.error })
    return swr.get(`knowledge.summary ${cfg.ssh ?? ''} ${url}`, FRESH_MS, () => load(url, cfg.ssh, source)).catch((e: unknown) => {
      const message = e instanceof Error ? e.message : String(e)
      return { ok: false as const, source, error: /Unexpected token|JSON/.test(message) && !/knowledge/.test(message) ? 'the Venture server did not answer JSON' : message }
    })
  }
}

async function load(url: string, ssh: string | null, source: string): Promise<KnowledgeResult> {
  const text = await (ssh ? viaSsh(ssh, url) : direct(url))
  const value = JSON.parse(text) as KnowledgeSummary | { detail?: string }
  if (!value || typeof value !== 'object' || !('theories' in value)) {
    const detail = (value as { detail?: string })?.detail
    throw new Error(detail === 'Not Found' ? 'the Venture server has no knowledge addon yet (it runs an older Runlog)' : `unexpected answer: ${text.trim().slice(0, 120)}`)
  }
  return { ok: true, source, summary: value }
}
