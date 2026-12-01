export interface SleepSpan {
  at: number
  until: number
  dark?: boolean
}

export const PMSET_LINE = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d) (Sleep|DarkWake|Wake)\s+\t/

export function parseSleeps(text: string): SleepSpan[] {
  const out: SleepSpan[] = []
  let asleep: number | null = null
  for (const line of text.split('\n')) {
    const m = PMSET_LINE.exec(line)
    if (!m) continue
    const t = Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4]}`)
    if (m[5] === 'Sleep') asleep ??= t
    else if (asleep !== null) {
      out.push(m[5] === 'DarkWake' ? { at: asleep, until: t, dark: true } : { at: asleep, until: t })
      asleep = null
    } else if (m[5] === 'Wake' && out.at(-1)?.dark) out.push({ at: t, until: t })
  }
  if (asleep !== null) out.push({ at: asleep, until: Infinity })
  return out
}

export function sleptWithin(spans: SleepSpan[], from: number, to: number): number {
  return spans.reduce((ms, s) => ms + Math.max(0, Math.min(to, s.until + 1000) - Math.max(from, s.at)), 0)
}

export function keepTail(lines: string[], n: number): string[] {
  return lines.length > n ? lines.slice(-n) : lines
}
