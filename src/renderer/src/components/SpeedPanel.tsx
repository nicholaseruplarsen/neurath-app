import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Mono } from '@/components/ui'
import { JournalPanel } from '@/components/JournalPanel'
import { TracesPanel } from '@/components/TracesPanel'
import { LoopSection, Reviews } from '@/components/SpeedReviews'
import { usePersistentState } from '@/data/persist'
import { relativeTime, sessionHash } from '@/data/sessions'
import { BUCKET_NAME, RANGE_LABEL, SPEED_RANGE_KEY, SPEND_LABEL, buckets, count, prefetchSpeed, span, speedChatShown, toggleSpeedChat, useSpeed, type SpeedRange, type SpeedView } from '@/data/speed'
import { SPEED_RANGES, SPEND_KINDS, isSpeedRange, type SpeedLedger, type SpendKind, type Turn } from '../../../shared/speed'
import { plainError } from '@/data/floating-chat'
import { gridKeys, type PickedTask } from '@/data/task-links'
import { AgentAvatar, MyAvatar } from '@/components/AgentAvatar'
import { useAreasScope } from '@/data/areas'
import { useAgentName } from '@/data/inbox'
import { JUDGES } from '../../../shared/judge'
import { nameHue } from '../../../shared/inbox'

const TARGET_MS = 60_000
const TURNS_SHOWN = 12

export function SpeedPanel() {
  const [saved, setRange] = usePersistentState<SpeedRange>(SPEED_RANGE_KEY, '7d')
  const range = isSpeedRange(saved) ? saved : '7d'
  const { value: view, error, reload } = useSpeed(range)
  const ready = view !== null
  useEffect(() => {
    if (!ready) return
    const i = SPEED_RANGES.indexOf(range)
    for (const r of SPEED_RANGES.slice(Math.max(0, i - 1), i + 2)) if (r !== range) prefetchSpeed(r)
  }, [ready, range])
  if (view === null)
    return (
      <div className="hx-crs sp">
        <SpeedHead range={range} setRange={setRange} />
        <div className={`hx-agents-empty small${error ? ' hx-agents-error' : ' muted'}`}>
          {error ? `Can’t read the measurements: ${error}` : 'Reading every session on this repo…'}
          {error && (
            <button type="button" className="btn btn-sm" onClick={() => void reload()}>
              Try again
            </button>
          )}
        </div>
        <TracesPanel />
      </div>
    )
  const { ledger } = view
  const t = ledger.totals
  return (
    <div className="hx-crs sp" data-testid="speed-panel">
      <SpeedHead view={view} range={range} setRange={setRange} />
      <div className="sp-stats">
        <Stat
          label="Request to merge"
          value={t.medianToMergeMs === null ? 'None yet' : span(t.medianToMergeMs)}
          note={`median${t.medianToWindowMs !== null ? `, then ${span(t.medianToWindowMs)} to your window’s checkout` : ''}${t.medianToRendererMs != null ? `, ${span(t.medianToRendererMs)} to its renderer` : ''} · target about 1m in all`}
          slow={t.medianToMergeMs !== null && t.medianToMergeMs > 5 * TARGET_MS}
        />
        <Stat
          label="Request to first save"
          value={t.medianToFirstSaveMs == null ? 'None yet' : span(t.medianToFirstSaveMs)}
          note={`median over ${t.saves ?? 0} turns that saved · target about 30s`}
          title="From the request to the end of the turn’s first file edit, which your window shows at once"
          slow={t.medianToFirstSaveMs != null && t.medianToFirstSaveMs > 2 * 30_000}
        />
        <Stat label="Merged PRs" value={String(t.merged)} note={`from ${t.turns} requests`} />
        <Stat label="Tool calls" value={t.merged ? String(Math.round(t.toolCalls / t.merged)) : '–'} note="per merged PR" />
        <Stat
          label="Output tokens"
          value={t.merged ? count(t.tokens.output / t.merged) : '–'}
          note={`per merged PR${t.tokens.output ? ` · ${Math.round((100 * t.tokens.thinking) / t.tokens.output)}% thinking` : ''}`}
          title={`Of all output: thinking ${count(t.tokens.thinking)}, prose ${count(t.tokens.text)}, tool input such as edits and commands ${count(t.tokens.toolInput)}`}
        />
      </div>
      {ledger.githubError && <div className="hx-agents-error small">Merges can’t be matched: GitHub couldn’t be read ({ledger.githubError}).</div>}
      {ledger.accepted.length > 0 && <Trend accepted={ledger.accepted} range={range} since={Date.parse(ledger.since)} />}
      <section className="sp-section">
        <h4 className="sp-h">Where the time goes</h4>
        <SpendBar spend={t.spend} total={t.wallMs} model={t.model} />
        <ul className="sp-legend">
          {SPEND_KINDS.filter((k) => t.spend[k] > 0)
            .sort((a, b) => t.spend[b] - t.spend[a])
            .map((k) => (
              <SpendRow key={k} kind={k} totals={t} />
            ))}
        </ul>
        {t.context && <ContextNote context={t.context} />}
      </section>
      <JournalPanel />
      <TracesPanel />
      {ledger.procs && <MacCost procs={ledger.procs} />}
      {view.loop && <LoopSection loop={view.loop} reload={reload} />}
      <Reviews view={view} reload={reload} />
      <section className="sp-section">
        <h4 className="sp-h">Recent requests</h4>
        {ledger.turns.length === 0 && <p className="muted small">No Claude Code session has worked on this repo in {RANGE_LABEL[range].long}. A longer range shows older requests.</p>}
        <ul className="sp-turns">
          {ledger.turns.slice(0, TURNS_SHOWN).map((turn) => (
            <TurnRow key={turn.key} turn={turn} title={ledger.sessions.find((x) => x.id === turn.sessionId)?.title ?? null} />
          ))}
        </ul>
      </section>
      {ledger.accepted.length > 0 && (
        <section className="sp-section">
          <h4 className="sp-h">Merged PRs</h4>
          <ul className="sp-merged">
            {ledger.accepted.slice(0, TURNS_SHOWN).map((a) => (
              <li
                key={a.number}
                title={`${a.requestedAt ? `Requested ${new Date(a.requestedAt).toLocaleString()}` : 'Request not seen in any session the ledger reads'}, merged ${new Date(a.mergedAt).toLocaleString()}${a.inWindowAt ? `, in your window’s checkout ${new Date(a.inWindowAt).toLocaleString()}` : ', not seen in your window’s checkout'}${a.inRendererAt ? `, running in its renderer ${new Date(a.inRendererAt).toLocaleString()}` : ', not yet seen running in its renderer'}`}
              >
                <Mono>#{a.number}</Mono>
                <a className="sp-ellipsis sp-link" href={a.url} target="_blank" rel="noreferrer">
                  {a.title}
                </a>
                <span className={`sp-time${a.ms !== null && a.ms > 5 * TARGET_MS ? ' is-slow' : ''}`}>
                  {a.ms === null ? 'untimed' : span(a.ms)}
                  {a.toWindowMs !== null && <span className="muted"> +{span(a.toWindowMs)}{a.toRendererMs != null && a.toRendererMs - a.toWindowMs >= 5000 ? ` (${span(a.toRendererMs)} to run)` : ''}</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function SpeedHead({ view, range, setRange }: { view?: SpeedView; range: SpeedRange; setRange: (r: SpeedRange) => void }) {
  const pane = useAreasScope()?.pane ?? 'harness'
  const [error, setError] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  const [task] = usePersistentState<PickedTask | null>(gridKeys(pane).task, null)
  const [selected] = usePersistentState<string | null>(gridKeys(pane).selected, null)
  const shown = speedChatShown(task, selected)
  const chat = () => {
    setError(null)
    setOpening(true)
    toggleSpeedChat(pane)
      .catch((e: Error) => setError(plainError(e)))
      .finally(() => setOpening(false))
  }
  return (
    <div className="hx-agents-head sp-judge">
      <AgentAvatar agent={{ name: JUDGES.speed.name, hue: nameHue(JUDGES.speed.name), model: null }} size={28} />
      <div className="sp-judge-name">
        <div className="hx-panel-title" title={JUDGES.speed.about}>
          {JUDGES.speed.name}
        </div>
        <span className="muted small sp-ellipsis" title={view ? `${view.ledger.sessions.length} Claude Code sessions on this repo since ${new Date(view.ledger.since).toLocaleString()}` : undefined}>
          How fast requests become merged PRs{view && ` · ${view.ledger.sessions.length} session${view.ledger.sessions.length === 1 ? '' : 's'} in ${RANGE_LABEL[range].long}`}
          {view?.stale && ' · updating…'}
        </span>
        {error && <span className="hx-agents-error small">Couldn’t open the chat: {error}</span>}
      </div>
      <RangePicker range={range} setRange={setRange} />
      <button type="button" className={`btn btn-sm${shown ? ' is-on' : ''}`} data-action="ui.speedChat" onClick={chat} disabled={opening} aria-busy={opening || undefined} aria-pressed={shown} title={opening ? `Opening ${JUDGES.speed.name}’s chat…` : shown ? `Close ${JUDGES.speed.name}’s chat below` : `Ask ${JUDGES.speed.name} about these numbers, in its own chat below`}>
        Chat
      </button>
    </div>
  )
}

export function RangePicker({ range, setRange, ahead = prefetchSpeed }: { range: SpeedRange; setRange: (r: SpeedRange) => void; ahead?: (r: SpeedRange) => void }) {
  const refs = useRef<Partial<Record<SpeedRange, HTMLButtonElement | null>>>({})
  const key = (e: KeyboardEvent) => {
    const i = SPEED_RANGES.indexOf(range)
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: SPEED_RANGES.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    const next = SPEED_RANGES[Math.max(0, Math.min(SPEED_RANGES.length - 1, to))]
    setRange(next)
    refs.current[next]?.focus()
  }
  return (
    <div className="seg sp-range" role="radiogroup" aria-label="Time range" onKeyDown={key}>
      {SPEED_RANGES.map((r) => (
        <button
          key={r}
          ref={(el) => void (refs.current[r] = el)}
          type="button"
          role="radio"
          aria-checked={r === range}
          tabIndex={r === range ? 0 : -1}
          className={r === range ? 'is-on' : undefined}
          onClick={() => setRange(r)}
          onPointerEnter={() => ahead(r)}
          title={`Every number on this tab over ${RANGE_LABEL[r].long}`}
        >
          {RANGE_LABEL[r].short}
        </button>
      ))}
    </div>
  )
}

const pct = (n: number, of: number) => `${Math.round((100 * n) / Math.max(1, of))}%`

function SpendRow({ kind, totals: t }: { kind: SpendKind; totals: SpeedLedger['totals'] }) {
  const m = kind === 'model' ? t.model : null
  return (
    <>
      <li>
        <span className="sp-swatch" data-kind={kind} />
        <span>{SPEND_LABEL[kind]}</span>
        <span className="muted">
          {span(t.spend[kind])} · {pct(t.spend[kind], t.wallMs)}
        </span>
      </li>
      {m &&
        (
          [
            ['firstToken', 'Waiting for the first token', m.firstToken, 'Reading the context before anything comes back: longer as the context grows'],
            ['thinking', 'Thinking', m.thinking, 'Thinking tokens, at the measured output rate'],
            ['writing', 'Writing', m.writing, 'Prose and tool input such as edits and commands, at the measured output rate']
          ] as const
        ).map(([phase, label, ms, about]) => (
          <li key={label} className="sp-sub" title={`${about}. Estimated from token counts and log times at ${Math.round(m.tokensPerSecond)} output tokens a second.`}>
            <span className="sp-swatch" data-phase={phase} />
            <span className="muted">{label}</span>
            <span className="muted">
              ~{span(ms)} · {pct(ms, t.wallMs)}
            </span>
          </li>
        ))}
    </>
  )
}

const HOURS_SHOWN = 12

function MacCost({ procs: p }: { procs: NonNullable<SpeedLedger['procs']> }) {
  const r = p.restarts
  const hour = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return (
    <section className="sp-section">
      <h4 className="sp-h">Neurath on the Mac</h4>
      {p.error ? (
        <p className="muted small" title={p.file}>
          CPU and RAM aren’t measured: {p.error}.
        </p>
      ) : (
        <>
          <ul className="sp-merged">
            {p.groups.slice(0, 8).map((g) => (
              <li key={g.key} title={`Mean over the range, as % of one core; largest RSS ${g.peakRssMb} MB${g.runnerRssMb !== undefined ? `, of which its runner ${g.runnerRssMb} MB (the rest is its Claude Code and the tools it ran)` : ''}`}>
                <Mono>{g.cpu}%</Mono>
                <span className="sp-ellipsis">{g.label}</span>
                <span className="sp-time muted">{g.peakRssMb} MB</span>
              </li>
            ))}
          </ul>
          <h4 className="sp-h">By hour</h4>
          <ul className="sp-merged">
            {p.hours.slice(-HOURS_SHOWN).reverse().map((h) => (
              <li key={h.hour} title={`${h.ticks} samples`}>
                <Mono>{hour(h.hour)}</Mono>
                <span className="sp-ellipsis">
                  {Object.entries(h.cpu)
                    .filter(([k]) => k !== 'other')
                    .sort((a, b) => b[1] - a[1])
                    .map(([k, v]) => `${k} ${v}%`)
                    .join(' · ')}
                </span>
                <span className="sp-time muted">{Math.round(Object.entries(h.rssMb).reduce((s, [k, v]) => (k === 'other' ? s : s + v), 0))} MB</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {r && (
        <>
          <p className="small muted sp-note">
            {r.count} backend restarts ({r.mirrored} set off by a mirrored save or a merge)
            {r.medianChatCpuS !== null && `, each costing the chats a median ${r.medianChatCpuS} CPU-seconds in the next 2 minutes`}. {r.batches} live-mirror batches, {r.browserRuns} headless-browser runs.
          </p>
          {r.perHour && r.perHour.length > 0 && (
            <p className="small muted sp-note" title="Backend starts per clock hour (~/.neurath/events.jsonl). The live mirror lets backend changes through at most once every 4 minutes, so 15 an hour at most from saves and merges.">
              Restarts per hour: <Mono>{r.lastHour ?? '?'}</Mono> in the last 60 min · {r.perHour.slice(-HOURS_SHOWN).map((h) => `${hour(h.hour)} ${h.n}`).join(' · ')}
            </p>
          )}
          <ul className="sp-merged">
            {r.recent.map((x, i) => (
              <li key={`${x.at}-${i}`}title={x.cause ? x.cause.files.join('\n') : 'No mirrored backend save just before it'}>
                <Mono>{hour(x.at)}</Mono>
                <span className="sp-ellipsis">{x.cause ? `${x.cause.kind && x.cause.kind !== 'live' ? `${x.cause.kind}: ` : ''}${x.cause.task}${x.cause.host ? ` (${x.cause.host})` : ''}: ${x.cause.files.map((f) => f.split('/').pop()).join(', ')}` : 'Not from a mirrored save or merge'}</span>
                <span className="sp-time muted">
                  {x.runners} runners{x.chatCpuS !== null && ` · +${x.chatCpuS} CPU-s`}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function ContextNote({ context: c }: { context: NonNullable<SpeedLedger['totals']['context']> }) {
  return (
    <p
      className="small muted sp-note"
      title="Estimated. The base is what a session's first call read beyond its request; tool results from their length at about 4 characters a token; the conversation is the rest (requests and the model's own messages). The logs don't split the base into system prompt, tools, memory and skills."
    >
      Each model call read ~{count(c.total / c.calls)} tokens (est.): system prompt, tools, memory and skills {pct(c.base, c.total)}, tool results {pct(c.toolResults, c.total)}, the conversation {pct(c.conversation, c.total)}. {pct(c.cached, c.total)} came from the prompt cache.
    </p>
  )
}



function Trend({ accepted, range, since }: { accepted: SpeedView['ledger']['accepted']; range: SpeedRange; since: number }) {
  const bars = buckets(accepted, range, since)
  const top = Math.max(TARGET_MS, ...bars.map((d) => d.medianMs ?? 0))
  const newest = [...bars].reverse().find((d) => d.medianMs !== null)
  const columns = { '--bars': bars.length } as CSSProperties
  return (
    <section className="sp-section">
      <h4 className="sp-h">Request to merge, median {BUCKET_NAME[range]}</h4>
      <div className="sp-trend">
        <div className="sp-plot" role="list" style={columns}>
          <span className="sp-target" style={{ bottom: `${(100 * TARGET_MS) / top}%` }} title="Target: about 1 minute" />
          {bars.map((d) => {
            const share = (d.medianMs ?? 0) / top
            return (
              <div
                key={d.start}
                className="sp-day"
                role="listitem"
                title={d.medianMs === null ? `${d.title}: nothing merged` : `${d.title}: median ${span(d.medianMs)} over ${d.merged} merged PR${d.merged === 1 ? '' : 's'}`}
                aria-label={d.medianMs === null ? `${d.title}: nothing merged` : `${d.title}: median ${span(d.medianMs)}, ${d.merged} merged`}
              >
                <span className="sp-day-bar" style={{ transform: `scaleY(${share})` }} />
                {d === newest && <span className="sp-day-value" style={{ bottom: `${100 * share}%` }}>{span(d.medianMs!)}</span>}
              </div>
            )
          })}
        </div>
        <div className="sp-names" aria-hidden style={columns}>
          {bars.map((d) => (
            <span key={d.start}>{d.label}</span>
          ))}
        </div>
      </div>
    </section>
  )
}

function Stat({ label, value, note, slow, title }: { label: string; value: string; note: string; slow?: boolean; title?: string }) {
  return (
    <div className="sp-stat" title={title}>
      <span className="sp-stat-label muted small">{label}</span>
      <span className={`sp-stat-value${slow ? ' is-slow' : ''}`}>{value}</span>
      <span className="muted small">{note}</span>
    </div>
  )
}

function SpendBar({ spend, total, thin, model }: { spend: Record<SpendKind, number>; total: number; thin?: boolean; model?: SpeedLedger['totals']['model'] }) {
  const phases = model
    ? ([
        ['firstToken', 'Model, waiting for the first token', model.firstToken],
        ['thinking', 'Model, thinking', model.thinking],
        ['writing', 'Model, writing', model.writing]
      ] as const)
    : null
  return (
    <div className={`sp-bar${thin ? ' is-thin' : ''}`} role="img" aria-label={SPEND_KINDS.filter((k) => spend[k] > 0).map((k) => `${SPEND_LABEL[k]} ${span(spend[k])}`).join(', ')}>
      {SPEND_KINDS.filter((k) => spend[k] > 0).flatMap((k) =>
        k === 'model' && phases
          ? phases.map(([phase, label, ms]) => <span key={phase} data-kind={k} data-phase={phase} style={{ flexGrow: ms / Math.max(1, total) }} title={`${label}: ~${span(ms)} (estimated)`} />)
          : [<span key={k} data-kind={k} style={{ flexGrow: spend[k] / Math.max(1, total) }} title={`${SPEND_LABEL[k]}: ${span(spend[k])}`} />]
      )}
    </div>
  )
}

function TurnRow({ turn, title }: { turn: Turn; title: string | null }) {
  const to = useAgentName(turn.sessionId)?.name ?? title ?? 'a session'
  const from = turn.from ?? 'You'
  const agent = { name: from, hue: nameHue(from), model: null }
  const calls = `${turn.toolCalls} tool call${turn.toolCalls === 1 ? '' : 's'}${turn.toolErrors ? `, ${turn.toolErrors} failed` : ''}`
  return (
    <li className="sp-turn">
      {turn.from ? <AgentAvatar agent={agent} size={20} jarvis={turn.from === 'Jarvis'} /> : <MyAvatar size={20} fallback={<AgentAvatar agent={{ ...agent, name: 'Owner' }} size={20} />} />}
      <div className="sp-turn-body">
        <div className="sp-turn-head small">
          <span className="sp-ellipsis">
            <strong>{from}</strong>
            <span className="muted">
              {' '}
              {to !== from && `→ ${to} · `}
              {relativeTime(turn.startedAt)}
            </span>
          </span>
          <span className={`sp-time${turn.wallMs > 5 * TARGET_MS ? ' is-slow' : ''}`} title={calls}>
            {turn.prs.length > 0 && <span className="muted">{turn.prs.map((p) => `#${p}`).join(' ')} · </span>}
            {turn.firstSaveMs != null && <span className="muted" title="Request to first save">saved {span(turn.firstSaveMs)} · </span>}
            {span(turn.wallMs)}
            {turn.live && <span className="muted"> so far</span>}
          </span>
        </div>
        <a className="sp-ellipsis sp-link" href={sessionHash({ provider: 'claude-code', id: turn.sessionId })} title={`Open this session: ${turn.prompt}`}>
          {turn.prompt || '(no text)'}
        </a>
        <SpendBar spend={turn.spend} total={turn.wallMs} thin />
      </div>
    </li>
  )
}
