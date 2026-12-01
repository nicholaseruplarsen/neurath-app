import { useState } from 'react'
import { useWatchdog, type WatchdogProblem } from '@/data/watchdog'

export function WatchdogBanner() {
  const problems = useWatchdog()
  if (!problems.length) return null
  return (
    <>
      {problems.map((p) => (
        <WatchdogLine key={`${p.kind}:${p.chat}`} problem={p} />
      ))}
    </>
  )
}

function WatchdogLine({ problem: p }: { problem: WatchdogProblem }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | string>('idle')
  const restart = () => {
    setState('busy')
    window.neurath.call<boolean>('agent.restartRunner', p.chat).then(
      (ended) => setState(ended ? 'done' : 'Its runner had already stopped'),
      (e: Error) => setState(e.message)
    )
  }
  const failed = state !== 'idle' && state !== 'busy' && state !== 'done'
  return (
    <p className="hxl-grid-error small" role="alert">
      <span>
        <b>{p.title ?? `Chat ${p.chat.slice(0, 8)}`}</b>: {p.text}
        {state === 'done' && ' Restarted; messages in line go to a fresh runner.'}
        {failed && ` ${state}.`}
      </span>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={!p.pid || state === 'busy' || state === 'done'}
        title={!p.pid ? 'It has no runner; Neurath starts one for its messages when the chat is next looked at' : 'End its runner and the Claude Code it started; a message it was handing over waits in Failed for a retry'}
        onClick={restart}
      >
        {state === 'busy' ? 'Restarting…' : 'Restart runner'}
      </button>
    </p>
  )
}
