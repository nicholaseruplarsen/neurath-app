export type ReviewState = 'running' | 'done' | 'failed'

export interface Suggestion {
  title: string
  why: string
  message: string
  details?: string
  metric?: string
}

export function briefOf(s: Suggestion): string {
  return s.details === undefined ? s.message : [`**${s.title}**`, s.why, s.message.trim()].filter(Boolean).join('\n\n')
}

export interface JudgeReview {
  id: string
  state: ReviewState
  startedAt: string
  finishedAt: string | null
  markdown: string | null
  suggestions: Suggestion[]
  error: string | null
  trigger: 'manual' | 'auto'
  model: string
  costUsd: number | null
}

export const JUDGES: Record<'speed' | 'research' | 'lean', { name: string; signed: string; role: string | null; about: string }> = {
  speed: { name: 'Speed', signed: 'Speed', role: null, about: 'The speed agent: how fast requests to the Harness become merged PRs' },
  lean: { name: 'Lean', signed: 'Lean', role: null, about: 'The token-efficiency agent: how many tokens, model calls and samples agents spend per merged change' },
  research: { name: 'Theorist', signed: 'Theorist (Research-quality agent)', role: 'Research-quality agent', about: 'The research-quality agent, named after Richard Theorist' }
}

export interface Handled {
  state: 'sent' | 'done'
  at: string
  evidence?: string
}
