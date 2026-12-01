export function verdictLine(markdown: string | null): string | null {
  if (!markdown) return null
  const m = markdown.match(/##\s*Verdict\s*\n+([\s\S]*?)(?=\n#{1,3} |$)/)
  const text = (m ? m[1] : markdown).replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim()
  const first = text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text
  return first.length > 260 ? `${first.slice(0, 257)}…` : first
}
