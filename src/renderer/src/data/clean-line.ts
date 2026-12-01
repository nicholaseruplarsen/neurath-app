export function clean(s: string | null | undefined, max = 140): string {
  const whole = (s ?? '').trim()
  const fromStart = /^[a-z,;:)\]]/.test(whole) ? whole.replace(/^[\s\S]*?(?:[.!?]\s+|\n)/, '') : whole
  const lines = fromStart
    .replace(/^From [^\n.]{1,40}(?:\(not from [^)]*\))?\.\s*/i, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+|\S*github\.com\/\S*/g, '')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•>]|\d+[.)]|#+)\s+/, '').replace(/[*_`~]+/g, '').replace(/\s+/g, ' ').trim())
    .filter((l) => l && !/^\|/.test(l) && !/^[-=|: ]+$/.test(l) && !/^(from |done means)/i.test(l))
  const first = lines[0] ?? ''
  const sentence = /^(.{20,}?[.!?])(\s|$)/.exec(first)?.[1] ?? first
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence
}
