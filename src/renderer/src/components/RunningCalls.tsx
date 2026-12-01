import { useState, type CSSProperties, type ReactNode } from 'react'
import { ClaudeWorking } from '@/components/ClaudeWorking'
import { Ticking } from '@/components/Ticking'
import { duration } from '@/data/quiet'
import { RunningCallsContext, progressOf, useForegroundCall, useRunningCall, useRunningCalls, type RunningCall } from '@/data/running-calls'
import { BashPanel, BashPanelKey } from '@/components/BashPanel'
import type { Provider } from '../../../shared/sessions'

const FOLDED_LINES = 4

export function RunningCallsProvider({ provider, id, on, children }: { provider: Provider | undefined; id: string | null | undefined; on: boolean; children: ReactNode }) {
  return (
    <BashPanelKey.Provider value={`${provider}:${id}`}>
      <RunningCallsContext.Provider value={useRunningCalls(provider, id, on)}>{children}</RunningCallsContext.Provider>
    </BashPanelKey.Provider>
  )
}

export function WorkingSpark({ size, label }: { size: number; label: string }) {
  if (useForegroundCall()) return null
  return (
    <div className="hxl-spark" role="status" aria-label={label} title={label}>
      <ClaudeWorking activity="think" size={size} label={label} />
    </div>
  )
}

export function BackgroundCalls() {
  return <BashPanel />
}

export function RunningOutput({ id }: { id: string | undefined }) {
  const call = useRunningCall(id)
  if (!call) return null
  return (
    <div className="rc-call rc-inline" role="status" aria-label="This call's output so far">
      <CallOutput call={call} />
    </div>
  )
}

const ranS = (call: RunningCall, now: number) => (call.startedAt ? Math.max(0, Math.floor((now - Date.parse(call.startedAt)) / 1000)) : null)

export function CallOutput({ call, quiet = true }: { call: RunningCall; quiet?: boolean }) {
  const [open, setOpen] = useState(false)
  const lines = call.output?.lines ?? []
  const shown = open ? lines : lines.slice(-FOLDED_LINES)
  const hidden = lines.length - shown.length
  const progress = progressOf(lines[lines.length - 1])
  const outputAt = call.output && lines.length ? Date.parse(call.output.updatedAt) : null
  return (
    <>
      {call.command && (
        <code className="rc-cmd" title={call.command}>
          {call.command.split('\n')[0]}
        </code>
      )}
      {progress !== null && (
        <div className="rc-bar" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} title={`${Math.round(progress)}%, from its newest output line`}>
          <i style={{ '--p': progress / 100 } as CSSProperties} />
        </div>
      )}
      {lines.length > 0 ? (
        <>
          <pre className="rc-out">
            {(hidden > 0 || call.output?.more) && !open && '…\n'}
            {shown.join('\n')}
          </pre>
          <div className="rc-foot small muted">
            {(hidden > 0 || open) && (
              <button type="button" className="rc-toggle" onClick={() => setOpen(!open)}>
                {open ? 'Show the last lines only' : `Show ${lines.length} lines`}
              </button>
            )}
            {quiet && outputAt !== null && <Ticking text={(now) => quietLine(now, outputAt)} />}
          </div>
        </>
      ) : (
        <p className="rc-none small muted">
          <Ticking text={(now) => noOutput(call, ranS(call, now))} />
        </p>
      )}
    </>
  )
}

function quietLine(now: number, outputAt: number): string {
  const s = Math.floor((now - outputAt) / 1000)
  return s >= 10 ? `Nothing new for ${duration(s)}` : ''
}

function noOutput(call: RunningCall, ran: number | null): string {
  const time = ran !== null ? ` in ${duration(ran)}` : ''
  if (call.outputSeen === 'not-shell') return `Not a shell command, so there is no output to show until it returns.`
  if (call.outputSeen === 'unavailable') return `Claude Code keeps no live output for this command; it shows when the command finishes.`
  return `No output yet: the command has printed nothing${time}.`
}

