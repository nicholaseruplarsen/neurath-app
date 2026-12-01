import { useAgentNotes } from './agent-notes'
import { autoAt, withoutAutoTail } from '../../../shared/waiting-ask'

export type WaitItem = { key: string; title: string | null; text: string; raw: string; link: string | null; asked: string | null }

const URL_RE = /https?:\/\/[^\s)>\]]+/
const PR_RE = /\(?#(\d{2,5})\)?/

const plain = (s: string): string => {
  const t = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]+/g, '').replace(/\s+/g, ' ').trim()
  return t.length > 300 ? `${t.slice(0, 299).trimEnd()}…` : t
}

export function waitingItems(md: string | null | undefined, repo = 'your-github/neurath'): WaitItem[] {
  const lines = (md ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
  const bullets = lines.some((l) => /^[-*•]\s|^\d+[.)]\s/.test(l)) ? lines.filter((l) => /^[-*•]\s|^\d+[.)]\s/.test(l)) : lines
  return bullets.flatMap((raw) => {
    const asked = autoAt(raw)
    const body = withoutAutoTail(raw).replace(/^(?:[-*•]|\d+[.)])\s+/, '')
    if (/^(none|nothing)\.?$/i.test(body)) return []
    const m = /^\*\*(.+?)\*\*:?\s*(.*)$/.exec(body) ?? /^([^:]{2,40}):\s+(.+)$/.exec(body)
    const title = m ? m[1].replace(/:$/, '').trim() : null
    const rest = m ? m[2] : body
    const url = URL_RE.exec(rest)?.[0] ?? null
    const pr = PR_RE.exec(rest)?.[1]
    const link = url ?? (pr ? `https://github.com/${repo}/pull/${pr}` : null)
    return [{ key: raw, title, text: plain(rest), raw, link, asked }]
  })
}

export const withoutItem = (md: string, raw: string): string =>
  md.split('\n').filter((l) => l.trim() !== raw).join('\n').trim()

export function useWaiting(id: string): { items: WaitItem[]; md: string } {
  const { value } = useAgentNotes(id, false)
  const md = value?.sections.waiting?.text ?? ''
  return { items: waitingItems(md), md }
}
