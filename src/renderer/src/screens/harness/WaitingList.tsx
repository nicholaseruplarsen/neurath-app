import { useState } from 'react'
import { setNotes } from '@/data/agent-notes'
import { withoutItem, type WaitItem } from '@/data/waiting'
import { clockTime } from '@/data/sessions'
import '@/styles/waiting-list.css'

const squash = (s: string) => s.replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').toLowerCase()

function askedRow(id: string, text: string): HTMLElement | null {
  const want = squash(text.replace(/^…/, '')).slice(0, 60)
  const rows = [...document.querySelectorAll<HTMLElement>(`.t-msg[data-origin="${CSS.escape(id)}"]`)]
  return rows.reverse().find((r) => squash(r.dataset.markdown ?? '').includes(want)) ?? null
}

export function WaitingList({ id, items, md }: { id: string; items: WaitItem[]; md: string }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  if (!items.length) return null
  const tick = async (it: WaitItem) => {
    setBusy(it.key)
    setErr(null)
    try {
      await setNotes(id, 'waiting', withoutItem(md, it.raw))
    } catch (e) {
      setErr(`Couldn’t update: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(null)
    }
  }
  const show = (it: WaitItem) => {
    const row = askedRow(id, it.text)
    if (!row) return setErr('That reply isn’t loaded below: scroll up in the chat to find it.')
    setErr(null)
    row.scrollIntoView({ block: 'center' })
    row.classList.add('wl-found')
    row.addEventListener('animationend', () => row.classList.remove('wl-found'), { once: true })
  }
  return (
    <div className="wl">
      <span className="wl-head">Waiting on you</span>
      <ul className="wl-list" aria-live="polite">
        {items.map((it) => (
          <li key={it.key} className="wl-item" data-auto={it.asked ? '' : undefined}>
            <button type="button" className="wl-tick" disabled={busy === it.key} aria-label={`Mark handled: ${it.title ?? it.text}`} title="Mark handled (removes it from this agent’s list; restore it from its profile)" onClick={() => void tick(it)} />
            <span className="wl-text" title={it.asked ? `Asked at ${clockTime(it.asked)} at the end of a reply. Neurath added it; it goes when you answer in this chat or tick it.\n\n${it.text}` : it.raw.replace(/\*\*/g, '')}>
              {it.title && <span className="wl-title">{it.title}{it.asked ? ` ${clockTime(it.asked)}` : ''}: </span>}
              {it.text}
            </span>
            {it.asked && <button type="button" className="wl-link wl-show" data-action="local" title="Scroll the chat to the reply that asked it" onClick={() => show(it)}>Show</button>}
            {it.link && <a className="wl-link" href={it.link} target="_blank" rel="noreferrer" title={it.link}>Open</a>}
          </li>
        ))}
      </ul>
      {err && <p className="wl-err" role="alert">{err}</p>}
    </div>
  )
}
