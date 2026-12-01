export const QA_SECTIONS = ['basics', 'company', 'founder', 'progress', 'market', 'money', 'program', 'interview'] as const
export type QaSection = (typeof QA_SECTIONS)[number]

export const QA_SECTION_LABEL: Record<QaSection, string> = {
  basics: 'Basics',
  company: 'Company',
  founder: 'Founder',
  progress: 'Progress',
  market: 'Idea and market',
  money: 'Money and equity',
  program: 'About the program',
  interview: 'Interview prep'
}

export interface QaItem {
  id: string
  section: QaSection
  question: string
  asks: string[]
  answer: string
  short: string
  updatedAt: string
}

export type QaPatch = Partial<Pick<QaItem, 'section' | 'question' | 'asks' | 'answer' | 'short'>>

export interface QaView {
  items: QaItem[]
  store: string
}

export const isSection = (s: unknown): s is QaSection => typeof s === 'string' && (QA_SECTIONS as readonly string[]).includes(s)

export function checkQaPatch(p: unknown): QaPatch {
  if (!p || typeof p !== 'object') throw new Error('A Q&A change is an object: { question?, answer?, short?, asks?, section? }')
  const o = p as Record<string, unknown>
  const out: QaPatch = {}
  for (const k of ['question', 'answer', 'short'] as const) {
    if (o[k] === undefined) continue
    if (typeof o[k] !== 'string') throw new Error(`${k} is text`)
    out[k] = (o[k] as string).slice(0, 20_000)
  }
  if (out.question !== undefined && !out.question.trim()) throw new Error('A question can’t be empty; remove it instead')
  if (o.section !== undefined) {
    if (!isSection(o.section)) throw new Error(`section is one of ${QA_SECTIONS.join(', ')}`)
    out.section = o.section
  }
  if (o.asks !== undefined) {
    if (!Array.isArray(o.asks) || o.asks.some((a) => typeof a !== 'string')) throw new Error('asks is a list of program names')
    out.asks = [...new Set((o.asks as string[]).map((a) => a.trim()).filter(Boolean))]
  }
  return out
}

export const samePrograms = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export const isAnswered = (q: Pick<QaItem, 'answer'>) => q.answer.trim().length > 0

export function coverage(items: QaItem[], program: string): { asked: number; answered: number } {
  const mine = items.filter((q) => q.asks.some((a) => samePrograms(a, program)))
  return { asked: mine.length, answered: mine.filter(isAnswered).length }
}

export function filterQa(items: QaItem[], program: string | null, query: string): QaItem[] {
  const q = query.trim().toLowerCase()
  return items.filter((it) => (!program || it.asks.some((a) => samePrograms(a, program))) && (!q || `${it.question}\n${it.answer}\n${it.short}`.toLowerCase().includes(q)))
}

export function groupBySection(items: QaItem[]): { section: QaSection; items: QaItem[] }[] {
  return QA_SECTIONS.map((section) => ({ section, items: items.filter((i) => i.section === section) })).filter((g) => g.items.length)
}

export function qaMarkdown(items: QaItem[], title = 'Every application question'): string {
  const parts = [`# ${title}`]
  for (const g of groupBySection(items)) {
    parts.push(`\n## ${QA_SECTION_LABEL[g.section]}`)
    for (const q of g.items) {
      parts.push(`\n**${q.question}**${q.asks.length ? `  \n_Asked by: ${q.asks.join(', ')}_` : ''}\n\n${q.answer.trim() || '_(not answered yet)_'}`)
      if (q.short.trim()) parts.push(`\n_Short:_ ${q.short.trim()}`)
    }
  }
  return `${parts.join('\n')}\n`
}

type Seed = Omit<QaItem, 'id' | 'updatedAt' | 'short'> & { short?: string }

export const QA_SEED: Seed[] = []

export function seedItems(at: string, id: (i: number) => string): QaItem[] {
  return QA_SEED.map((s, i) => ({ short: '', ...s, id: id(i), updatedAt: at }))
}
