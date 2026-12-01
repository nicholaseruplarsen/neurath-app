import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '@/components/icons'
import { Ticking } from '@/components/Ticking'
import { duration } from '@/data/quiet'
import { usePersistentState } from '@/data/persist'
import { callTitle, useBackgroundCalls, type RunningCall } from '@/data/running-calls'
import { CallOutput } from '@/components/RunningCalls'

type Session = RunningCall & { endedAt?: number }

export const BashPanelKey = createContext<string>('')
const chats = new Map<string, { seen: Map<string, RunningCall>; done: Map<string, Session> }>()

const ranS = (s: Session, now: number) => (s.startedAt ? Math.max(0, Math.floor(((s.endedAt ?? now) - Date.parse(s.startedAt)) / 1000)) : null)

function useSessions(chat: string): Session[] {
  const running = useBackgroundCalls()
  let state = chats.get(chat)
  if (!state) chats.set(chat, (state = { seen: new Map(), done: new Map() }))
  const { seen, done } = state
  const live = new Set(running.map((c) => c.id))
  for (const [id, c] of seen) {
    if (live.has(id)) continue
    seen.delete(id)
    done.set(id, { ...c, endedAt: Date.now() })
  }
  for (const c of running) {
    seen.set(c.id, c)
    done.delete(c.id)
  }
  const ended = [...done.values()]
  return [...ended, ...running].sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''))
}

export function BashPanel() {
  const chat = useContext(BashPanelKey)
  const sessions = useSessions(chat)
  const [picked, setPicked] = usePersistentState<string | null>(`bash.tab:${chat}`, null)
  const [, bump] = useState(0)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const newest = sessions.filter((s) => !s.endedAt).at(-1) ?? sessions.at(-1)
  const current = sessions.find((s) => s.id === picked) ?? newest
  const lastNewest = useRef(newest?.id)
  useEffect(() => {
    if (newest && !newest.endedAt && newest.id !== lastNewest.current) setPicked(newest.id)
    lastNewest.current = newest?.id
  }, [newest, setPicked])
  if (!current) return null
  const at = sessions.indexOf(current)
  const go = (i: number) => {
    const s = sessions[(i + sessions.length) % sessions.length]
    setPicked(s.id)
    tabs.current[(i + sessions.length) % sessions.length]?.focus()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') go(at + 1)
    else if (e.key === 'ArrowLeft') go(at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(sessions.length - 1)
    else if (e.key === 'Escape') (e.target as HTMLElement).blur()
    else if ((e.key === 'Delete' || e.key === 'Backspace') && current.endedAt) close(current)
    else return
    e.preventDefault()
  }
  const close = (s: Session) => {
    chats.get(chat)?.done.delete(s.id)
    bump((n) => n + 1)
    if (s.id === current.id) setPicked(null)
    else setPicked(current.id)
  }
  const runningCount = sessions.filter((s) => !s.endedAt).length
  return (
    <section className="bp" aria-label={`Command sessions: ${runningCount} running, ${sessions.length - runningCount} finished`}>
      <div className="bp-tabs" role="tablist" aria-label="Command sessions" onKeyDown={onKey}>
        {sessions.map((s, i) => {
          const title = callTitle(s)
          const on = s.id === current.id
          return (
            <div key={s.id} className={`bp-tab${on ? ' is-on' : ''}${s.endedAt ? ' is-done' : ''}`}>
              <button
                type="button"
                role="tab"
                ref={(el) => {
                  tabs.current[i] = el
                }}
                id={`bp-tab-${s.id}`}
                aria-selected={on}
                aria-controls="bp-view"
                tabIndex={on ? 0 : -1}
                className="bp-tab-btn"
                title={`${title}\n${s.endedAt ? 'Finished' : 'Running in the background'} · ←/→ switch sessions`}
                onClick={() => setPicked(s.id)}
              >
                <span className={`bp-dot${s.endedAt ? '' : ' is-live'}`} aria-hidden />
                <span className="bp-tab-title">{title}</span>
                {s.startedAt && <Ticking className="bp-tab-time" text={(now) => duration(ranS(s, now) ?? 0)} />}
              </button>
              {s.endedAt && (
                <button type="button" className="icon-btn bp-tab-close" aria-label={`Close ${title}`} title="Close this finished session (Delete)" onClick={() => close(s)}>
                  <Icon name="close" size={11} />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <div className="bp-view" id="bp-view" role="tabpanel" aria-labelledby={`bp-tab-${current.id}`} key={current.id}>
        <div className="bp-state small muted">
          {current.endedAt ? (
            <span title="The command returned; this is the last output seen while it ran">done · ran {duration(ranS(current, current.endedAt) ?? 0)}</span>
          ) : (
            <span title="Started in the background: Claude went on while it runs">
              background · running <Ticking className="bp-tab-time" text={(now) => duration(ranS(current, now) ?? 0)} />
            </span>
          )}
        </div>
        <CallOutput call={current} quiet={!current.endedAt} />
      </div>
    </section>
  )
}
