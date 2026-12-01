import { useRef, useState } from 'react'
import { CopyButton } from '@/components/MessageContent'
import { areaPath, blocks, duration, isHeavyStep, laneOf, matches, memory, useTrajectory } from '@/data/trajectory'
import type { Provider } from '@/data/sessions'
import type { TrajectoryStep } from '../../../shared/trajectory'

const LANES = [
  { lane: 'input', label: 'Input' },
  { lane: 'model', label: 'Model' },
  { lane: 'tools', label: 'Tools' }
] as const

const KIND = { user: 'User', context: 'Context', assistant: 'Assistant', tool: 'Tool' } as const

export function Trajectory({ provider, id }: { provider: Provider; id: string }) {
  const { value: t, error } = useTrajectory(provider, id)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const rows = useRef<HTMLDivElement>(null)

  if (provider !== 'claude-code') return <p className="traj-empty muted">A trajectory is read from a Claude Code session’s log; Codex logs don’t time their model calls.</p>
  if (error && !t) return <p className="traj-empty muted">Couldn’t read this session’s trajectory: {error}</p>
  if (!t) return <p className="traj-empty muted">Reading the session’s log…</p>
  if (!t.steps.length) return <p className="traj-empty muted">This session has no prompts or calls yet.</p>

  const goTo = (step: number) => {
    setQuery('')
    setOpen(step)
    requestAnimationFrame(() => rows.current?.querySelector(`[data-step="${step}"]`)?.scrollIntoView({ block: 'center' }))
  }
  const shown = t.steps.map((s, i) => ({ s, i })).filter(({ s }) => matches(s, query))
  const strip = blocks(t)
  const used = t.resources
  const cpuTop = used ? Math.max(used.cores * 100, used.peakCpu) : 0

  return (
    <div className="traj">
      <div className="traj-bar">
        <span className="traj-stat" title="From the session’s first entry to its last">
          <b>{duration(t.totalMs)}</b> total
        </span>
        <span className="traj-stat" title="Time a model call was being answered, from its input being ready to its last block">
          <b>{duration(t.modelMs)}</b> model · {t.modelCalls} calls
        </span>
        <span className="traj-stat" title="Time a tool call was running, from the call to its result">
          <b>{duration(t.toolMs)}</b> tools · {t.toolCalls} calls
        </span>
        <span className="traj-stat" title="Time between turns, waiting for the next prompt">
          <b>{duration(t.idleMs)}</b> waiting for you
        </span>
        {t.contextFirst !== null && (
          <span className="traj-stat" title="The input the first and the latest model call read, cached or not">
            <b>
              {Math.round(t.contextFirst / 1000)}k → {Math.round((t.contextLast ?? t.contextFirst) / 1000)}k
            </b>{' '}
            context
          </span>
        )}
        {used?.recorded && (
          <button
            type="button"
            className="traj-stat traj-stat-peak"
            disabled={used.peakCpuStep === null}
            title={used.peakCpuStep === null ? 'No tool call was running when this session’s processes were sampled' : `The most this session’s processes used, of ${used.cores * 100}% (${used.cores} cores). Shows the call that was running then.`}
            onClick={() => used.peakCpuStep !== null && goTo(used.peakCpuStep)}
          >
            <b>
              {used.peakCpu}% CPU · {memory(used.peakMb)}
            </b>{' '}
            peak
          </button>
        )}
        <span className="conv-head-spacer" />
        <input className="input traj-search" type="search" placeholder="Search steps" aria-label="Search steps" value={query} onChange={(e) => setQuery(e.target.value)} />
        <CopyButton text={t.text} label="Copy for an agent" />
      </div>

      <div className="traj-strip" aria-label="Timeline">
        {LANES.map(({ lane, label }) => (
          <div key={lane} className="traj-lane">
            <span className="traj-lane-name">{label}</span>
            <div className="traj-lane-track">
              {strip
                .filter((b) => b.lane === lane)
                .map((b, i) =>
                  b.step === null ? (
                    <span key={i} className="traj-block traj-block-wait" style={{ left: `${b.left}%`, width: `${b.width}%` }} title={b.label} />
                  ) : (
                    <button
                      key={i}
                      type="button"
                      className={`traj-block traj-block-${lane}${b.error ? ' is-error' : ''}${open === b.step ? ' is-open' : ''}`}
                      style={{ left: `${b.left}%`, width: `${b.width}%` }}
                      title={b.label}
                      aria-label={b.label}
                      onClick={() => goTo(b.step!)}
                    />
                  )
                )}
            </div>
          </div>
        ))}
        {used?.recorded ? (
          <>
            <div className="traj-lane" title={`CPU its processes used, up to ${cpuTop}%. Peak ${used.peakCpu}%.`}>
              <span className="traj-lane-name">CPU</span>
              <svg className="traj-lane-track traj-area traj-area-cpu" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label={`CPU, peak ${used.peakCpu}%`}>
                <path d={areaPath(used, t.totalMs, (p) => p.cpu, cpuTop)} />
              </svg>
            </div>
            <div className="traj-lane" title={`Memory its processes held. Peak ${memory(used.peakMb)}.`}>
              <span className="traj-lane-name">Memory</span>
              <svg className="traj-lane-track traj-area traj-area-mem" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label={`Memory, peak ${memory(used.peakMb)}`}>
                <path d={areaPath(used, t.totalMs, (p) => p.mb, used.peakMb)} />
              </svg>
            </div>
          </>
        ) : (
          used && (
            <div className="traj-lane">
              <span className="traj-lane-name">CPU</span>
              <span className="traj-unrecorded muted">Not recorded: this session ran before Neurath began sampling processes, or on another computer.</span>
            </div>
          )
        )}
      </div>

      <div className="traj-rows" ref={rows}>
        {shown.map(({ s, i }, n) => (
          <Step key={i} step={s} index={i} newTurn={s.kind === 'user' || (n === 0 && !query)} open={open === i} onToggle={() => setOpen(open === i ? null : i)} />
        ))}
        {shown.length === 0 && <p className="traj-empty muted">No step matches “{query}”.</p>}
      </div>
    </div>
  )
}

function Step({ step: s, index, newTurn, open, onToggle }: { step: TrajectoryStep; index: number; newTurn: boolean; open: boolean; onToggle: () => void }) {
  return (
    <div className={`traj-row traj-row-${s.kind}${open ? ' is-open' : ''}${newTurn ? ' is-turn' : ''}`} data-step={index} data-lane={laneOf(s)}>
      <span className="traj-at">{s.kind === 'user' ? `Turn ${s.turn}` : `+${duration(s.start)}`}</span>
      <span className={`traj-kind traj-kind-${s.kind}`}>{KIND[s.kind]}</span>
      <span className="traj-ms">{s.kind === 'assistant' || s.kind === 'tool' ? (s.kind === 'tool' && s.result === undefined ? 'no result' : duration(s.ms)) : ''}</span>
      <button type="button" className="traj-text" onClick={onToggle} aria-expanded={open} title={open ? 'Show on one line' : 'Show all of it'}>
        {s.name && <span className="traj-name">{s.name}</span>}
        <span>{s.text}</span>
        {s.kind === 'tool' && s.result !== undefined && (
          <>
            <span className="traj-arrow">→</span>
            <span className={s.error ? 'traj-error' : 'traj-result'}>{s.result || '(empty)'}</span>
          </>
        )}
        {s.peakCpu !== undefined && (
          <span className={`traj-used${isHeavyStep(s) ? ' is-heavy' : ''}`}>
            {' '}
            · peak {s.peakCpu}% CPU, {memory(s.peakMb ?? 0)}
            {s.programs ? ` (${s.programs})` : ''}
          </span>
        )}
        {s.kind === 'assistant' && s.contextTokens !== undefined && (
          <span className="traj-tokens">
            {' '}
            · wrote {s.outputTokens?.toLocaleString()} tokens, read {s.contextTokens.toLocaleString()}
          </span>
        )}
      </button>
    </div>
  )
}
