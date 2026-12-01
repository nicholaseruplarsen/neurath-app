export interface FormEntry {
  question: string
  answer: string
}

export interface ProgramForm {
  id: string
  program: string
  file: string
  entries: FormEntry[]
}

const BOLD = /^\*\*(.+?)\*\*:?\s*(.*)$/
const H3 = /^#{3,6}\s+(.+)$/

export function parseForm(md: string): FormEntry[] {
  const out: FormEntry[] = []
  let cur: { question: string; lines: string[] } | null = null
  const flush = () => {
    if (cur && cur.question.trim()) out.push({ question: cur.question.trim().replace(/:$/, ''), answer: cur.lines.join('\n').trim() })
    cur = null
  }
  for (const line of md.split('\n')) {
    if (/^#{1,2}\s/.test(line)) {
      flush()
      continue
    }
    const h = H3.exec(line)
    const b = h ? null : BOLD.exec(line)
    if (h) {
      flush()
      cur = { question: h[1], lines: [] }
    } else if (b) {
      flush()
      cur = { question: b[1], lines: b[2] ? [b[2]] : [] }
    } else if (cur) cur.lines.push(line)
  }
  flush()
  return out
}

const YC = 'Y Combinator (YC)'
const A16Z = 'a16z Speedrun'
const AL = 'Alliance ALL19'
const EF = 'Entrepreneurs First (The Bridge)'
const CV = 'Conviction Embed'
const CF = 'cyber•Fund (The Monastery)'

export const FORM_MAP: Record<string, Record<string, string[]>> = {
  'Company name': { [YC]: ['Company name'], [A16Z]: ['Startup Name'], [AL]: ['Company name'], [CV]: ['Company name'], [CF]: ['Project name'] },
  'Company or product URL': { [YC]: ['Company URL', 'Please provide a link to the product'], [A16Z]: ['Company Website'], [AL]: ['Website URL'], [CV]: ['Company website'], [CF]: ['Website'] },
  'Links: LinkedIn, X, GitHub, Telegram': { [A16Z]: ['Links'], [AL]: ['Links', 'Company Twitter URL'], [CV]: ['LinkedIn', 'Personal website', 'Github'], [CF]: ['Links'] },
  'Where do you live now, and where will the company be based?': { [YC]: ['Where do you live now', 'Explain your decision regarding location'], [A16Z]: ['Where do you intend to build', 'Location and education'], [AL]: ['Specify the exact city', 'Upon joining Alliance'] },
  'Describe what you do in one line (50 characters is best).': { [YC]: ['Describe what your company does'], [A16Z]: ['Pitch your startup in one sentence'], [AL]: ['What are you building?'], [CV]: ['In a single phrase'] },
  'Pitch what you are building in one paragraph. What does it do?': { [YC]: ['What is your company going to make'], [A16Z]: ['Startup Description'], [AL]: ['Pitch what you'], [CF]: ['Problem'] },
  'What problem are you solving, for whom, and how do they get by today?': { [CV]: ['What problem is your company solving'], [A16Z]: ['Startup Description'], [CF]: ['Problem'] },
  'What are you building to solve it, and how did you decide on this product?': { [CV]: ['What is your company building'], [YC]: ['What is your company going to make'] },
  'Who are the founders? Who writes the code, and is everyone full-time?': { [YC]: ['Founder', 'Who writes code'], [A16Z]: ['Are you full-time', 'Number of Full-Time Founders', 'Founder Details', 'Tell us more about the team', 'Are you technical enough'], [AL]: ['Number of founders', 'Name / Role', 'Are all founders working'], [CV]: ['Do you have any cofounders'], [EF]: ['Applying with a cofounder'], [CF]: ['Co-founders'] },
  'Are you looking for a cofounder?': { [YC]: ['Are you looking for a cofounder'], [CV]: ['Do you have any cofounders'], [EF]: ['Applying with a cofounder'], [CF]: ['Co-founders'] },
  'What is the most impressive thing you have built or done? Evidence of exceptional ability.': { [EF]: ['Most impressive product', 'Competitions, awards, papers'], [AL]: ['Provide evidence of exceptional ability'], [CV]: ['What have you done that'], [A16Z]: ['Relevant experience'], [CF]: ['Proudest achievement'] },
  'Relevant experience, and the most impressive commercial outcome you’ve driven': { [A16Z]: ['Relevant experience', 'How many years of professional'], [EF]: ['Most impressive commercial outcome'], [CF]: ['Why this problem'] },
  'Where did you learn what you know? Education.': { [EF]: ['Where did you learn what you know'], [A16Z]: ['Location and education'] },
  'What are you obsessed with? Something weird or niche, and how much time it took.': { [EF]: ['What are you obsessed with'], [CV]: ['What’s something weird', "What's something weird"] },
  'A strong opinion you held and acted on, even when smart people said you were wrong': { [EF]: ['A strong opinion'] },
  'A time you got into a room you weren’t invited to': { [EF]: ['A time you got into a room'] },
  'The most surprising discovery you’ve made using AI': { [EF]: ['Most surprising discovery'] },
  'One-minute founder video': { [YC]: ['Founder Video'], [AL]: ['Founder Intro URL'], [EF]: ['One-minute video'], [CV]: ['Founder video'] },
  'Two best references': { [EF]: ['Two best references'] },
  'How far along are you? Users, revenue, traction.': { [YC]: ['How far along are you', 'Are people using your product', 'When will you have a version', 'Do you have revenue'], [AL]: ['What’s your current traction', "What's your current traction"], [CV]: ['What have you built and shipped', 'Do you have users', 'Do you have revenue'], [CF]: ['Traction'] },
  'How long have you been working on this, and how much of it full-time?': { [YC]: ['How long have each of you'], [AL]: ['When did you start working on this startup'], [CV]: ['When did you start working on this'], [A16Z]: ['When was your startup founded'] },
  'What tech stack are you using? Include AI models and AI coding tools.': { [YC]: ['What tech stack'] },
  'Why this idea, why you, and why now?': { [YC]: ['Why did you pick this idea', 'Why this idea', 'Domain expertise', 'How I know people need it'], [AL]: ['When did you start working on this startup'], [CV]: ['Why now'], [CF]: ['Why this problem'] },
  'Who are your competitors, and what do you understand that they don’t?': { [YC]: ['Who are your competitors'], [AL]: ['What other companies are solving'], [CV]: ['Who are your competitors'], [CF]: ['Why we\'re better and our moat'] },
  'The most undervalued opportunity of the next 10 years, and how AI-native your thinking is': { [EF]: ['Most undervalued opportunity'] },
  'How do or will you make money? How much could you make?': { [YC]: ['How do or will you make money'], [A16Z]: ['Anything else we should know'], [CV]: ['Anything else?'] },
  'Legal entity and equity split': { [YC]: ['Have you formed ANY legal entity', 'If you have not formed the company yet'], [AL]: ['What is the equity breakdown'] },
  'Money raised so far, current fundraise, burn and runway': { [YC]: ['Have you taken any investment', 'Are you currently fundraising', 'Please provide any relevant details about your current fundraise'], [AL]: ['Tell us about your fundraising history', 'Investment terms checkbox'], [CV]: ['Have you already raised capital', 'Are you currently fundraising'], [CF]: ['Raised to date'] },
  'Other ideas you considered': { [YC]: ['If you had any other ideas'], [CV]: ['What other ideas did you consider'] },
  'What do you want from the program? What milestone would it unlock by the end of the batch?': { [CV]: ['What do you want to get done'], [CF]: ['Plan for May 2027'] },
  'Why this program? How did you hear about it?': { [YC]: ['What convinced you to apply', 'How did you hear about Y Combinator'], [A16Z]: ['Where did you learn about speedrun'], [AL]: ['What prompted you to apply', 'Internal referral'], [CF]: ['How I learned about cyber•Fund'] },
  'Have you applied before, or joined another accelerator?': { [YC]: ['If you are applying with the same idea', 'If you have already participated'], [AL]: ['If you have previously applied'], [EF]: ['Applied to a previous cohort'] }
}

const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").trim()

export function formAnswers(question: string, program: string, entries: FormEntry[]): FormEntry[] {
  const want = FORM_MAP[question]?.[program]
  if (!want) return []
  return want.flatMap((p) => entries.filter((e) => norm(e.question).startsWith(norm(p)))).filter((e, i, a) => a.indexOf(e) === i)
}

export function askedBy(question: string, asks: string[]): string[] {
  return [...new Set([...asks, ...Object.keys(FORM_MAP[question] ?? {})])]
}
