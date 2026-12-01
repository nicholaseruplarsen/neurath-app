export interface JEvent {
  t: number
  k: string
  a?: string
  s?: string
  to?: string
  ch?: string
  d?: number
  p?: number
  sh?: number
  ct?: number
  tv?: number
  sb?: number
  cf?: number
  mn?: number
  mb?: number
  c?: [string, number, number, number?][]
  lt?: [number, number, number?]
  rc?: [number, number]
  n?: number
  byAgent?: 1
  [key: string]: unknown
}

export interface SlowInput {
  t: number
  k: string
  a: string
  s: string
  ms: number
  stage: string
  ch?: string
}

export function labelOf(target: EventTarget | null): { a: string; ch?: string } {
  const leaf = target instanceof Element ? target : null
  const d = leaf?.closest<HTMLElement>('[data-session-id], .ib-list [data-id], [data-chat-id], a.chat-chip[data-chat]')?.dataset
  const ch = d && (d.sessionId ?? d.chatId ?? d.chat ?? d.id)
  let el: Element | null = leaf
  for (let i = 0; el && i < 6; i++, el = el.parentElement) {
    const a = (el as HTMLElement).dataset?.uiAction || (el as HTMLElement).dataset?.action
    if (a) return { a, ch }
  }
  el = leaf?.closest('button, a, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="separator"], input, textarea, select, summary, label') ?? leaf
  if (!el) return { a: '?', ch }
  const cls = typeof el.className === 'string' ? el.className.split(/\s+/).find((c) => c && !c.startsWith('is-')) : undefined
  const aria = el.getAttribute('aria-label')
  const buttonish = /^(BUTTON|A)$/.test(el.tagName) || /button|tab|menuitem/.test(el.getAttribute('role') ?? '')
  const short = aria && buttonish && aria.length <= 30 && !/\d{3,}/.test(aria) ? aria : null
  return { a: `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}${short ? `[${short}]` : ''}`, ch }
}

export const JOURNAL_KIND: Record<string, string> = { c: 'Click', k: 'Key', r: 'Route', o: 'Open chat', s: 'Send', w: 'Scroll', z: 'Resize', m: 'Menu', e: 'Escape', p: 'Lagged', b: 'Page load', R: 'Remount' }
export const STAGE_LABEL: Record<string, string> = { p: 'First paint', sh: 'Screen shell', ct: 'Content', tv: 'Transcript', sb: 'At bottom', cf: 'Composer focused', rest: 'Waiting on calls' }

export function stageSegments(e: JEvent): { stage: string; from: number; to: number }[] {
  const points = (['p', 'sh', 'ct', 'tv', 'sb', 'cf'] as const).filter((s) => typeof e[s] === 'number').map((s) => ({ s, at: e[s] as number })).sort((a, b) => a.at - b.at)
  const out: { stage: string; from: number; to: number }[] = []
  let from = 0
  for (const p of points) {
    if (p.at > from) out.push({ stage: p.s, from, to: p.at })
    from = Math.max(from, p.at)
  }
  if ((e.d ?? 0) > from) out.push({ stage: 'rest', from, to: e.d! })
  return out
}

export const timedInputs = (ring: JEvent[], sinceMs: number): JEvent[] =>
  ring.filter((e) => typeof e.d === 'number' && e.k !== 'x' && e.k !== 'j' && e.t >= Date.now() - sinceMs).reverse()
