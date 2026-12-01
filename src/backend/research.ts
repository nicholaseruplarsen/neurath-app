import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { JudgeReview } from '../shared/judge'
import type { CalibrationSummary, KnowledgeResult, KnowledgeSummary } from '../shared/knowledge'
import type { ResearchView } from '../shared/research'
import type { SessionSummary } from '../shared/sessions'
import type { ExperimentRecord, ExperimentsFull, RelatedInquiry } from '../shared/runlog'
import { Judge, type JudgeConfig } from './judge'
import { parseSession } from './speed'
import { claudeSignals } from './sessions/links'

export interface ProjectScope {
  project: string
  dirs: string[]
}

type Scoped<K> = { sessions: { session: SessionSummary; workers: string[] }[]; experiments: ExperimentsFull; knowledge: K }

export function scoped<K extends KnowledgeResult | null>(r: Scoped<K>, scope?: ProjectScope): Scoped<K> {
  if (!scope) return r
  const label = `project:${scope.project}`
  const name = scope.project.toLowerCase()
  const dirs = scope.dirs.map((d) => d.replace(/\/+$/, ''))
  const sessions = r.sessions.filter(({ session: s }) => {
    const cwd = s.cwd ?? ''
    return cwd.toLowerCase().includes(name) || dirs.some((d) => cwd === d || cwd.startsWith(`${d}/`))
  })
  const experiments: ExperimentsFull = r.experiments.ok ? { ...r.experiments, experiments: r.experiments.experiments.filter((e) => e.labels.includes(label)) } : r.experiments
  let knowledge = r.knowledge
  if (knowledge?.ok && experiments.ok) {
    const efforts = new Set(experiments.experiments.flatMap((e) => e.labels.filter((l) => l.startsWith('tenant:')).map((l) => l.slice(7))))
    const s = knowledge.summary
    const predictions = s.predictions.filter((p) => p.origin === name || (p.effort !== null && efforts.has(p.effort)))
    const seqs = new Set(predictions.map((p) => p.seq))
    const theories = s.theories.filter((t) => t.origin === name || t.predictions.some((n) => seqs.has(n)))
    knowledge = { ...knowledge, summary: { ...s, predictions, theories } } as K
  }
  return { sessions, experiments, knowledge }
}

function scopeNote(scope?: ProjectScope): string {
  return scope ? `Scope: only project ${scope.project}'s Runlog Experiments (label project:${scope.project}), its research chats and its Predictions are listed; other projects' work is left out. Calibration totals still cover every project.` : ''
}

const WINDOW_MS = 14 * 24 * 3600_000
const SESSIONS_READ = 8
const EXPERIMENTS_READ = 40
const PROMPT_CHARS = 200
const OUTCOME_CHARS = 400

interface Sources {
  sessions(): Promise<SessionSummary[]>
  experiments(): Promise<ExperimentsFull>
  knowledge(): Promise<KnowledgeResult>
}

export function researchJudge(agentDir: string, claudeBin: string, env: NodeJS.ProcessEnv = process.env): JudgeConfig {
  return { dir: join(agentDir, 'research'), bin: env.HARNESS_JUDGE_BIN || claudeBin, model: env.HARNESS_JUDGE_MODEL || 'claude-opus-5-5' }
}

export class ResearchAgent {
  readonly judge: Judge
  private signals = new Map<string, { key: string; trax: string[] }>()

  constructor(
    private sources: Sources,
    config: JudgeConfig,
    private fallbackCwd: string
  ) {
    this.judge = new Judge(config)
  }

  private async researchSessions(): Promise<{ session: SessionSummary; workers: string[] }[]> {
    const now = Date.now()
    const recent = (await this.sources.sessions()).filter((s) => s.provider === 'claude-code' && now - Date.parse(s.updatedAt) < WINDOW_MS)
    const found: { session: SessionSummary; workers: string[] }[] = []
    for (const s of recent) {
      const st = await stat(s.path).catch(() => null)
      if (!st) continue
      const key = `${st.size}:${st.mtimeMs}`
      let hit = this.signals.get(s.path)
      if (hit?.key !== key) {
        const trax = [...(await claudeSignals(s.path).catch(() => ({ traxNames: new Map<string, string>() }))).traxNames.keys()]
        hit = { key, trax }
        this.signals.set(s.path, hit)
      }
      if (hit.trax.length) found.push({ session: s, workers: hit.trax })
    }
    return found.sort((a, b) => b.session.updatedAt.localeCompare(a.session.updatedAt))
  }

  async view(): Promise<ResearchView> {
    const [sessions, experiments] = await Promise.all([this.researchSessions(), this.sources.experiments()])
    return {
      sessions: sessions.map(({ session: s, workers }) => ({ id: s.id, title: s.title, cwd: s.cwd ?? '', updatedAt: s.updatedAt, workers })),
      experiments: experiments.ok ? experiments.experiments.length : null,
      runlogError: experiments.ok ? null : experiments.error,
      reviews: this.judge.reviews()
    }
  }

  start(trigger: 'manual' | 'auto' = 'manual'): Promise<JudgeReview> {
    return this.judge.start(trigger, async () => {
      const { lines, cwd } = await this.record()
      return { prompt: researchPrompt(lines.join('\n')), cwd }
    })
  }

  async changeKey(scope?: ProjectScope): Promise<string> {
    const [allSessions, allExperiments] = await Promise.all([this.researchSessions(), this.sources.experiments()])
    const { sessions, experiments } = scoped({ sessions: allSessions, experiments: allExperiments, knowledge: null }, scope)
    return `${sessions[0]?.session.updatedAt ?? ''}|${experiments.ok ? `${experiments.experiments.length}:${experiments.experiments[0]?.created ?? ''}` : 'unread'}`
  }

  async record(scope?: ProjectScope, lastReview?: JudgeReview | null): Promise<{ lines: string[]; cwd: string }> {
      const previous = lastReview === undefined ? (this.judge.reviews().find((r) => r.state === 'done') ?? null) : lastReview
      const [allSessions, allExperiments, allKnowledge] = await Promise.all([this.researchSessions(), this.sources.experiments(), this.sources.knowledge()])
      const { sessions, experiments, knowledge } = scoped({ sessions: allSessions, experiments: allExperiments, knowledge: allKnowledge }, scope)
      const note = scopeNote(scope)
      const turns = await Promise.all(sessions.slice(0, SESSIONS_READ).map(({ session }) => parseSession(session.path).catch(() => null)))
      const lines = [
        `Research orchestrator chats (Claude Code sessions that ran workers with trax in the last 14 days), newest first: ${sessions.length}.`,
        ...sessions.slice(0, SESSIONS_READ).flatMap(({ session: s, workers }, i) => [
          '',
          `### ${s.title}`,
          `Folder ${s.cwd ?? 'unknown'} · last written ${s.updatedAt} · workers ${workers.join(', ')}`,
          'Requests in order (when, wall time, tool calls):',
          ...(turns[i]?.turns ?? []).slice(-15).map((t) => `- ${new Date(t.start).toISOString()} ${Math.round((t.end - t.start) / 60_000)}m ${t.calls.length} calls: ${t.prompt.replace(/\s+/g, ' ').slice(0, PROMPT_CHARS)}`)
        ]),
        '',
        ...(previous ? previousResearchReview(previous, experiments.ok ? experiments.experiments : []) : []),
        note,
        experiments.ok ? `Runlog (${experiments.url}): ${experiments.experiments.length} experiments; the newest ${Math.min(EXPERIMENTS_READ, experiments.experiments.length)}:` : `Runlog couldn't be read (${experiments.error}).`,
        ...(experiments.ok ? experiments.experiments.slice(0, EXPERIMENTS_READ).map((e) => experimentLine(e, experiments.related)) : []),
        '',
        ...(knowledge.ok ? knowledgeLines(knowledge.summary) : [`The theory layer (Theories, Predictions, calibration) couldn't be read from ${knowledge.source}: ${knowledge.error}.`])
      ]
      return { lines, cwd: sessions[0]?.session.cwd || this.fallbackCwd }
  }
}

const pct = (v: number | undefined) => (v === undefined ? 'n/a' : `${Math.round(v * 100)}%`)
const calLine = (c: CalibrationSummary) =>
  c.n ? `n ${c.n}, 50% interval covers ${pct(c.cover50)} (nominal 50%), 90% covers ${pct(c.cover90)} (nominal 90%), mean PIT ${c.mean_pit}, optimism ${c.optimism} (positive: outcomes worse than the median predicted), mean log score ${c.mean_logscore}` : 'none resolved yet'

function knowledgeLines(k: KnowledgeSummary): string[] {
  const real = k.theories.filter((t) => !t.house_prior && t.status !== 'invalid')
  const preds = k.predictions
  const quantile = preds.filter((p) => !p.legacy)
  const resolved = quantile.filter((p) => p.resolution?.status === 'resolved')
  const weekAgo = Date.now() - 7 * 24 * 3600_000
  const recent = quantile.filter((p) => Date.parse(p.registered) > weekAgo)
  const novel = recent.filter((p) => p.made_by === 'theory')
  const legacy = preds.filter((p) => p.legacy)
  const legacyJudged = legacy.filter((p) => p.resolution?.verdict)
  return [
    `Theory layer (Runlog knowledge summary, ${k.as_of}). Theories are parametric laws with rivals; Predictions are quantile forecasts frozen before the run and scored by the scorer, never by the agent.`,
    `Theories: ${real.length} (${k.flags.theories_without_rivals.length} without a rival${k.flags.theories_without_rivals.length ? `: ${k.flags.theories_without_rivals.map((s) => `#${s}`).join(', ')}` : ''}).`,
    ...real.slice(0, 20).map(
      (t) =>
        `- Theory #${t.seq} "${t.title}" explains ${t.explains ?? '?'}: ${t.form ?? 'no form'}; ${t.record?.n_predictions ?? t.predictions.length} predictions, earned ${t.record?.earned ?? 'n/a (no shared scored quantity with a rival)'}; rivals ${t.rivals.map((r) => (r ? `#${r.seq}` : '?')).join(', ') || 'none'}; regime ${typeof t.regime === 'string' ? t.regime : JSON.stringify(t.regime ?? null)}`
    ),
    `Quantile predictions: ${quantile.length} (${resolved.length} resolved). In the last 7 days: ${recent.length} registered, ${novel.length} made by a Theory's fit.`,
    `Calibration of resolved quantile predictions: ${calLine(k.calibration.all)}.`,
    ...Object.entries(k.calibration.by_source ?? {}).map(([s, c]) => `- by maker ${s}: ${calLine(c)}`),
    `Legacy interval pre-registrations (lo..hi, no quantiles, kept out of calibration): ${legacy.length}, ${legacyJudged.length} judged from the ledger.`,
    k.house_prior.prior
      ? `House prior for ${k.house_prior.prior.quantity_kind}: q05 ${k.house_prior.prior.quantiles.q05}, q50 ${k.house_prior.prior.quantiles.q50}, q95 ${k.house_prior.prior.quantiles.q95} (n ${k.house_prior.prior.n}). Its out-of-sample backtest: ${calLine(k.house_prior.backtest)}. It is a shrinkage target, wider than calibrated.`
      : 'No house prior fitted yet.',
    `Beliefs flagged needs-review (an assumption changed since): ${k.flags.needs_review.map((s) => `#${s}`).join(', ') || 'none'}.`,
    ...k.beliefs.filter((b) => b.needs_review || (b.gap !== null && Math.abs(b.gap) >= 0.2)).slice(0, 15).map((b) => `- Belief #${b.seq} "${b.title}": ${b.reasons.join('; ')}`),
    `${k.beliefs.filter((b) => !b.needs_review).length} other Beliefs have had no new citation in 14 days.`,
    ...Object.entries(k.flags.coord).flatMap(([effort, flags]) => flags.map((f) => `- coord ${effort}: ${f}`)),
    k.import.shadow_disagreements.length ? `Scorer drift: ${k.import.shadow_disagreements.length} coord scores disagree with Runlog's recomputation.` : ''
  ].filter(Boolean)
}

function previousResearchReview(r: JudgeReview, experiments: ExperimentRecord[]): string[] {
  const since = experiments.filter((e) => e.created > r.startedAt)
  return [
    `Previous review (${r.startedAt}) proposed: ${r.suggestions.map((s) => `"${s.title}"`).join('; ') || 'nothing specific'}.`,
    `Since it: ${since.length} new experiment${since.length === 1 ? '' : 's'} in Runlog${since.length ? ` (${since.map((e) => `#${e.seq}`).join(', ')})` : ''}. Judge whether its proposals were taken up and whether they helped; don't repeat one that was, unless it needs more.`,
    ''
  ]
}

function experimentLine(e: ExperimentRecord, related: Record<string, RelatedInquiry>): string {
  const name = (id: string) => (related[id] ? `${related[id].kind} #${related[id].seq} "${related[id].title}"${related[id].status ? ` (${related[id].status})` : ''}` : id)
  const parts = [
    `- Experiment #${e.seq} "${e.title}" [${e.status ?? 'no status'}] ${e.created.slice(0, 10)}`,
    e.producedBy.length ? `from ${e.producedBy.map(name).join(', ')}` : '',
    e.outcome ? `outcome: ${e.outcome.replace(/\s+/g, ' ').slice(0, OUTCOME_CHARS)}` : 'no outcome recorded',
    e.proves.length ? `proves ${e.proves.map(name).join(', ')}` : '',
    e.favors.length ? `favors ${e.favors.map(name).join(', ')}` : ''
  ]
  return parts.filter(Boolean).join('; ')
}

export const ADVERSARIAL_AUDIT = `Act as an independent, neutral, science-led expert conducting an adversarial audit of the provided research, article, or claims. Evaluate evidence from first principles without assuming published conclusions are correct or incorrect.
1. Audit: Identify substantive claims, arguments, assumptions, equations, numerical results, and conclusions.
2. Source: Locate original research, PDFs, datasets, legislation, government records, and other primary sources. Cite using AP-style links.
3. Verify: Independently cross-check claims, rederive key equations, reproduce calculations, and test assumptions against original evidence.
4. Stats: Evaluate methodology, sampling, bias, blinding, confounders, distributions, statistical significance, effect sizes, confidence intervals, collinearity, and mathematical consistency. Check units, constants, boundary conditions, and limiting cases where relevant.
5. Challenge: Identify demonstrable errors, unsupported assumptions, contradictions, logical fallacies, alternative explanations, and conclusions not justified by the evidence.
6. Test: Use computational tools and independent methods to validate findings where useful. Avoid relying on published corrections or subsequent critiques during the initial independent review.
7. Document: For material discrepancies, identify the original claim, exact source, independent evidence or calculation, corrected interpretation, confidence, and implications.
8. Assess: Distinguish verified errors from uncertainty and methodological disagreement. Determine whether findings materially change the original conclusion and explain real-world consequences.
9. Insights: Surface overlooked evidence, meaningful patterns, and implications that the original analysis missed.
Produce a structured, evidence-backed assessment with calibrated confidence. Independently corroborate suspected errors before treating them as verified. Adapt methods and depth to the subject rather than rigidly following a checklist. Prioritize intellectual honesty, accuracy, proportionality, and signal over noise. Communicate conclusions clearly without false balance, unnecessary complexity, or overstating certainty.`

export function trackAuditPrompt(title: string, id: string): string {
  return `${ADVERSARIAL_AUDIT}

You are the external validator of the research track "${title}" (knowledge-base post ${id}) in Owner's research platform. A track is saturated when nothing material is left to learn from more experiments of the kind it runs; it needs your verdict and the track lead's to agree. Your working folder holds the material: posts/ has every post of the track as Markdown, and evidence.json has every id the posts cite (runs, sweeps, Predictions with quantiles and observed values, Beliefs, Experiments, Theories) with the platform's verdict for it, plus the track's run cards and notices. You may also search the web. Change nothing.

Audit the track's claims against that evidence, then decide: is the track saturated? Say not_saturated when a material claim is unsupported or wrong, when evidence is still open, or when a cheap experiment could still change a conclusion; name that experiment.

End with exactly one fenced json block, and nothing after it:
\`\`\`json
{"saturation": {"verdict": "saturated" or "not_saturated", "confidence": 0.0 to 1.0, "note": "two or three sentences: why, and what would change it"}}
\`\`\`
`
}

function researchPrompt(measurements: string): string {
  return `You are the research-quality agent in Neurath's main loop. Owner does research by talking to an orchestrator chat (a Claude Code session) that delegates to worker agents with \`trax run\`, and records the work in Runlog: an Issue states an objective or hypothesis with its validation tests and narrows into child Issues; an Experiment records a config, an outcome and a metric series; a Belief records what the results prove or favor, and feeds the next Issue.

Runlog also keeps a theory layer: a Theory is a parametric law (a form, fitted parameters with 90% intervals, the range of variables it was fitted on, the regime where it claims to hold) with rival Theories for the same quantity; a Prediction is a quantile forecast (q05..q95) frozen before its run, made by a Theory's current fit, an agent's judgement or the house prior, and scored by the scorer (PIT, interval and log scores), never graded by the agent; a Belief may assume other Beliefs, and is flagged needs-review when one of them changes.

Your job is to judge the quality of this research: experimental design, theory crafting, scientific rigor (baselines, seeds, held-out evaluation, leakage, multiple comparisons), sample efficiency (how much is learned per experiment and per hour of agent and compute time), and the quality of progress toward the objectives. Grade the theory layer explicitly: novel predictions made by Theories before the data (and the share that held: a progressive programme predicts, a degenerating one patches), calibration (coverage of the 50% and 90% intervals against nominal, PIT, optimism), whether sweeps were designed where rival Theories disagree most, Theories without rivals, and Beliefs left in needs-review. Local verdicts on single recipes ("X does not beat its parent") with no law behind them are weak evidence; say so when that is most of the record. Then propose the changes to how the research is run that would most improve the next experiments: what the orchestrator should ask for, how workers should design and report experiments, and the Issue, Experiment and Belief conventions. Below is what Neurath read from the orchestrator chats and from Runlog. You may read the research repo in your working folder to ground your judgement. Change nothing.

Be concrete: cite experiments by number and quote outcomes. Say plainly when the record is too thin to judge something.

Write Markdown with these sections:
## Verdict
Two or three sentences.
## What the research is doing
## Strengths
## Problems
Each with the evidence.
## Next
Ranked by expected information per hour.

End with exactly one fenced json block, and nothing after it:
\`\`\`json
{"suggestions": [{"title": "short imperative title", "why": "one sentence with the evidence", "message": "a self-contained instruction the research orchestrator chat can act on"}]}
\`\`\`
with at most three suggestions.

<record>
${measurements}
</record>
`
}
