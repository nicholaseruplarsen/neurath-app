import { useState, type MouseEvent } from 'react'
import { sharedFetch, useShared } from '@/data/shared-fetch'

type State = { all: boolean; chats: string[] }

const TITLE_OFF = 'Iteration mode: agents in this chat stop running smoke, shots and ship’s checks after each change and don’t ship until you say; you look at each change yourself. ⌥-click turns it on for every chat'
const TITLE_ON = 'Iteration mode is on for this chat: agents skip smoke, shots and ship’s checks and don’t ship until you say. Click to turn it off'
const TITLE_ALL = 'Iteration mode is on for every chat (⌥-click turned it on). Click to turn it off everywhere'

const ITERATION = sharedFetch<State>(() => window.neurath.call<State>('iteration.get'))

export function IterationToggle({ chat }: { chat: string | null }) {
  const slot = useShared(ITERATION, 'all')
  const state = slot?.value ?? null
  const [setError, setSetError] = useState<string | null>(null)
  const error = setError ?? slot?.error ?? null
  const all = !!state?.all
  const on = all || (!!chat && !!state?.chats.includes(chat))
  const toggle = (e: MouseEvent) => {
    const target = all || e.altKey ? '*' : chat
    if (!target) return
    window.neurath.call<State>('iteration.set', target, all ? false : !on).then(
      (s) => (ITERATION.set('all', s), setSetError(null)),
      (err: Error) => setSetError(err.message)
    )
  }
  const disabled = !state ? (error ?? 'Loading…') : !chat && !all ? 'Send a first message to start this chat' : null
  const title = disabled ?? (error ? `Couldn’t change it: ${error}` : all ? TITLE_ALL : on ? TITLE_ON : TITLE_OFF)
  return (
    <div className="seg hxl-filter hxl-iterate">
      <button type="button" className={on ? 'is-on' : undefined} aria-pressed={on} data-action="iteration.set" disabled={!!disabled} title={title} onClick={toggle}>
        {on ? (all ? 'Iterating · all' : 'Iterating') : 'Iterate'}
      </button>
    </div>
  )
}
