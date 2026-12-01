import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Icon } from '@/components/icons'
import { RangePicker } from '@/components/SpeedPanel'
import { usePersistentState } from '@/data/persist'
import { useScrollMemory } from '@/data/scroll'
import { relativeTime, sessionHash } from '@/data/sessions'
import { RANGE_LABEL, span } from '@/data/speed'
import { until } from '@/data/usage'
import { BREAKDOWNS, STATS_BREAKDOWN_KEY, STATS_BUCKET, STATS_RANGE_KEY, WEEKDAYS, big, bucketLabel, isBreakdown, percent, prefetchStats, usd, useStats, wordsLike, type Breakdown, type StatsView } from '@/data/usage-stats'
import { SPEED_RANGES, isSpeedRange, type SpeedRange } from '../../../shared/speed'
import type { LimitWindow, SpendRow } from '../../../shared/usage-stats'
import type { BashRow } from '../../../shared/bash-stats'

export function StatsArea() {
  const { ref, onScroll } = useScrollMemory('harness:stats', true)
  return (
    <div className="area-speed-scroll" ref={ref} onScroll={onScroll}>
      <StatsPanel />
    </div>
  )
}

const API_NOTE = 'API-equivalent: what these tokens would cost at Anthropic’s API list prices. You’re on a subscription, so this is an estimate, not a bill.'

export function StatsPanel() {
  const [saved, setRange] = usePersistentState<SpeedRange>(STATS_RANGE_KEY, '7d')
  const range = isSpeedRange(saved) ? saved : '7d'
  const { value, error, reload } = useStats(range)
  const view = value?.view ?? null
  const ready = view !== null
  useEffect(() => {
    if (ready) for (const r of SPEED_RANGES) prefetchStats(r)
  }, [ready])
  if (!view) {
    const r = value?.reading
    const missing = !error && value?.missing
    return (
      <div className="hx-crs sp st">
        <StatsHead range={range} setRange={setRange} />
        <div className={`hx-agents-empty small${error ? ' hx-agents-error' : ' muted'}`}>
          {error
            ? `Can’t read the session logs: ${error}`
            : missing
              ? 'The backend your window runs doesn’t have Stats yet. It arrives once this tab’s backend change reaches dev and the backend restarts; this checks again every 15 s.'
              : r && r.total
                ? `Reading every session log for the first time: ${r.done} of ${r.total}. Later visits open at once.`
                : 'Reading every Claude Code session on this Mac…'}
          {(error || missing) && <Retry reload={reload} />}
        </div>
      </div>
    )
  }
  const c = view.cost
  const t = view.tokens
  return (
    <div className="hx-crs sp st" data-testid="stats-panel">
      <StatsHead view={view} range={range} setRange={setRange} />
      <div className="sp-stats">
        <Stat label="API-equivalent" value={usd(c.usd)} note={`est. at list prices${c.subagentUsd ? ` · ${usd(c.subagentUsd)} by subagents` : ''}`} title={API_NOTE} />
        <Stat label="Burn" value={`${usd(c.perHour)}/h`} note={`${usd(c.perDay)} a day · ~${usd(c.month)} a month at this pace`} title={`${API_NOTE} The month is the day rate × 30, over ${RANGE_LABEL[range].long}.`} />
        <Stat label="Output tokens" value={big(t.output)} note={`${t.output ? percent(t.thinking / t.output) : '0%'} thinking · ${big(t.calls)} model calls`} />
        <Stat
          label="Cache hit rate"
          value={view.hitRate === null ? '–' : percent(view.hitRate)}
          note={`${big(t.cacheRead)} read from cache of ${big(t.cacheRead + t.cacheWrite + t.input)}`}
          title={`Of everything the model read: cache reads ${big(t.cacheRead)}, cache writes ${big(t.cacheWrite)}, fresh input ${big(t.input)}`}
        />
      </div>
      {c.unpricedTokens > 0 && <p className="small muted sp-note st-pad">{big(c.unpricedTokens)} tokens are of models with no list price here, and left out of the money.</p>}
      <SpendChart view={view} range={range} />
      <MoneyKinds view={view} />
      <Limits view={view} />
      <Breakdowns view={view} />
      <PerMerged view={view} />
      <RealSpend view={view} />
      <Activity view={view} />
      <Heat heat={view.activity.heat} />
      <Longest view={view} />
      <Leaders view={view} />
      <BashCommands view={view} />
    </div>
  )
}

function Retry({ reload }: { reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState<number | null>(null)
  const retry = () => {
    setBusy(true)
    reload().finally(() => {
      setBusy(false)
      setTried(Date.now())
    })
  }
  return (
    <span className="st-retry">
      <button type="button" className="btn btn-sm" onClick={retry} disabled={busy} aria-busy={busy || undefined} title={busy ? 'Asking the backend…' : 'Ask the backend again now'}>
        {busy ? 'Trying…' : 'Try again'}
      </button>
      {tried !== null && !busy && <span className="muted small">Tried {new Date(tried).toLocaleTimeString()}, same answer</span>}
    </span>
  )
}

function StatsHead({ view, range, setRange }: { view?: StatsView; range: SpeedRange; setRange: (r: SpeedRange) => void }) {
  return (
    <div className="hx-agents-head sp-judge">
      <span className="st-mark" aria-hidden>
        <Icon name="sparkle" size={14} />
      </span>
      <div className="sp-judge-name">
        <div className="hx-panel-title">Stats</div>
        <span className="muted small sp-ellipsis" title={view ? `Every Claude Code session on this Mac since ${new Date(view.since).toLocaleString()}, subagents included` : undefined}>
          Tokens, money and activity{view && ` · ${view.sessions} session${view.sessions === 1 ? '' : 's'}, ${view.agents} agents in ${RANGE_LABEL[range].long}`}
          {view?.stale && ' · updating…'}
        </span>
      </div>
      <RangePicker range={range} setRange={setRange} ahead={prefetchStats} />
    </div>
  )
}

function Stat({ label, value, note, title, warn }: { label: string; value: string; note: string; title?: string; warn?: boolean }) {
  return (
    <div className="sp-stat" title={title}>
      <span className="sp-stat-label muted small">{label}</span>
      <span className={`sp-stat-value${warn ? ' is-slow' : ''}`}>{value}</span>
      <span className="muted small">{note}</span>
    </div>
  )
}

function SpendChart({ view, range }: { view: StatsView; range: SpeedRange }) {
  const bars = view.buckets
  const top = Math.max(0.01, ...bars.map((b) => b.usd))
  const columns = { '--bars': bars.length } as CSSProperties
  const labels = bars.map((b, i) => bucketLabel(b.start, range, i, bars.length))
  const newest = [...bars].reverse().find((b) => b.usd > 0)
  return (
    <section className="sp-section">
      <h4 className="sp-h" title={API_NOTE}>
        API-equivalent spend {STATS_BUCKET[range]}
      </h4>
      <div className="sp-trend">
        <div className="sp-plot" role="list" style={columns}>
          {bars.map((b, i) => (
            <div
              key={b.start}
              className="sp-day"
              role="listitem"
              aria-label={`${labels[i].title}: ${usd(b.usd)}`}
              title={`${labels[i].title}: ${usd(b.usd)} · ${big(b.output)} output · ${big(b.cacheRead)} cache reads · ${big(b.cacheWrite)} cache writes · ${big(b.input)} input · ${b.turns} requests${b.hitRate !== null ? ` · ${percent(b.hitRate)} from cache` : ''}`}
            >
              <span className="sp-day-bar st-bar" style={{ transform: `scaleY(${b.usd / top})` }} />
              {b === newest && (
                <span className="sp-day-value" style={{ bottom: `${(100 * b.usd) / top}%` }}>
                  {usd(b.usd)}
                </span>
              )}
            </div>
          ))}
        </div>
        <div className="st-hits" style={columns} aria-label="Cache hit rate per bar">
          {bars.map((b, i) => (
            <span key={b.start} title={`${labels[i].title}: ${b.hitRate === null ? 'no model calls' : `${percent(b.hitRate)} of what the model read came from the cache`}`} style={{ opacity: b.hitRate === null ? 0.12 : 0.25 + 0.75 * Math.max(0, (b.hitRate - 0.5) / 0.5) }} />
          ))}
        </div>
        <div className="sp-names" aria-hidden style={columns}>
          {labels.map((l, i) => (
            <span key={bars[i].start}>{l.label}</span>
          ))}
        </div>
      </div>
      <p className="small muted sp-note">The strip under the bars is the cache hit rate: brighter is more read from the cache ({view.hitRate === null ? 'none yet' : `${percent(view.hitRate)} over the range`}).</p>
    </section>
  )
}

function MoneyKinds({ view }: { view: StatsView }) {
  const k = view.cost.byKind
  const total = Math.max(1e-9, k.input + k.cacheWrite + k.cacheRead + k.output)
  const t = view.tokens
  const rows = [
    ['output', 'Output', k.output, `${big(t.output)} tokens, ${big(t.thinking)} of them thinking`],
    ['cacheRead', 'Cache reads', k.cacheRead, `${big(t.cacheRead)} tokens`],
    ['cacheWrite', 'Cache writes', k.cacheWrite, `${big(t.cacheWrite)} tokens, at 1.25× input for 5 minutes or 2× for an hour`],
    ['input', 'Fresh input', k.input, `${big(t.input)} tokens`]
  ] as const
  return (
    <section className="sp-section">
      <h4 className="sp-h">What the tokens cost</h4>
      <div className="sp-bar" role="img" aria-label={rows.map(([, l, v]) => `${l} ${usd(v)}`).join(', ')}>
        {rows.filter(([, , v]) => v > 0).map(([id, l, v]) => (
          <span key={id} data-tok={id} style={{ flexGrow: v / total }} title={`${l}: ${usd(v)}`} />
        ))}
      </div>
      <ul className="sp-legend">
        {rows.map(([id, l, v, about]) => (
          <li key={id} title={about}>
            <span className="sp-swatch" data-tok={id} />
            <span>
              {l} <span className="muted">· {about.split(',')[0]}</span>
            </span>
            <span className="muted">
              {usd(v)} · {percent(v / total)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Limits({ view }: { view: StatsView }) {
  const l = view.limits
  const now = Date.now()
  return (
    <section className="sp-section">
      <h4 className="sp-h">Usage limits</h4>
      {!l || (!l.session && !l.week) ? (
        <p className="small muted">No limits reported yet: Claude Code sends them during a turn run from Neurath.</p>
      ) : (
        <>
          {l.session && <LimitRow label="Session (5 hours)" w={l.session} now={now} />}
          {l.week && <LimitRow label="Week" w={l.week} now={now} />}
          {l.seenAt && <p className="small muted sp-note">As Claude Code last reported, {relativeTime(l.seenAt)}. The pace is the share used over the share of the window gone.</p>}
        </>
      )}
    </section>
  )
}

function LimitRow({ label, w, now }: { label: string; w: LimitWindow; now: number }) {
  const over = w.projected !== null && w.projected > 1
  return (
    <div className="st-limit">
      <div className="st-limit-head small">
        <span>{label}</span>
        <span className="muted">
          {percent(w.used)} used{w.resetsAt ? ` · ${until(w.resetsAt, now).replace(/^Resets/, 'resets')}` : ''}
        </span>
      </div>
      <div className="st-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(w.used * 100)} aria-label={`${label}: ${percent(w.used)} used`}>
        {w.projected !== null && <span className="st-meter-pace" style={{ transform: `scaleX(${Math.min(1, w.projected)})` }} />}
        <span className={`st-meter-used${over ? ' is-over' : ''}`} style={{ transform: `scaleX(${Math.min(1, w.used)})` }} />
      </div>
      {w.projected !== null && (
        <span className={`small${over ? ' st-warn' : ' muted'}`}>
          At this pace {over ? 'it runs out before the reset' : `about ${percent(w.projected)} by the reset`} · {(w.perHour! * 100).toFixed(1)} points an hour
        </span>
      )}
    </div>
  )
}

function Breakdowns({ view }: { view: StatsView }) {
  const [saved, setBy] = usePersistentState<Breakdown>(STATS_BREAKDOWN_KEY, 'agent')
  const by = isBreakdown(saved) ? saved : 'agent'
  const refs = useRef<Partial<Record<Breakdown, HTMLButtonElement | null>>>({})
  const c = view.cost
  const rows: SpendRow[] = { agent: c.byAgent, group: c.byGroup, model: c.byModel, task: c.byTask, chat: c.chats }[by]
  const top = Math.max(1e-9, ...rows.map((r) => r.usd))
  const key = (e: KeyboardEvent) => {
    const i = BREAKDOWNS.findIndex((b) => b.id === by)
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: BREAKDOWNS.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    const next = BREAKDOWNS[Math.max(0, Math.min(BREAKDOWNS.length - 1, to))].id
    setBy(next)
    refs.current[next]?.focus()
  }
  return (
    <section className="sp-section">
      <div className="st-section-head">
        <h4 className="sp-h" title={API_NOTE}>
          Spend by
        </h4>
        <div className="seg sp-range" role="radiogroup" aria-label="Spend by" onKeyDown={key}>
          {BREAKDOWNS.map((b) => (
            <button key={b.id} ref={(el) => void (refs.current[b.id] = el)} type="button" role="radio" aria-checked={b.id === by} tabIndex={b.id === by ? 0 : -1} className={b.id === by ? 'is-on' : undefined} onClick={() => setBy(b.id)} title={b.about}>
              {b.label}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="small muted">{by === 'task' ? 'No task worktree worked in this range.' : 'Nothing in this range. A longer range shows more.'}</p>
      ) : (
        <ul className="st-rows">
          {rows.map((r) => (
            <li key={r.key} title={`${r.name}: ${usd(r.usd)} · ${big(r.output)} output tokens · ${r.turns} requests${r.sessions > 1 ? ` · ${r.sessions} sessions` : ''}${r.model ? ` · mostly ${r.model}` : ''}`}>
              {r.sessionId ? (
                <a className="sp-ellipsis sp-link" href={sessionHash({ provider: 'claude-code', id: r.sessionId })}>
                  {r.name}
                </a>
              ) : (
                <span className="sp-ellipsis">{r.name}</span>
              )}
              <span className="st-row-bar" aria-hidden>
                <span style={{ transform: `scaleX(${r.usd / top})` }} />
              </span>
              <span className="sp-time">{usd(r.usd)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function PerMerged({ view }: { view: StatsView }) {
  const p = view.cost.perMerged
  if (!p) return null
  return (
    <section className="sp-section">
      <h4 className="sp-h">Per merged PR</h4>
      {p.merged === 0 ? (
        <p className="small muted">No PR merged into dev in this range; Neurath’s own sessions spent {usd(p.usd)} (est.).</p>
      ) : (
        <div className="st-pair">
          <Stat label="Cost per merged PR" value={usd(p.usd / p.merged)} note={`${p.merged} merged · Neurath’s sessions ${usd(p.usd)} (est.)`} title={`${API_NOTE} Every session working on Neurath, over the PRs merged into dev in the range.`} />
          <Stat
            label="Tokens per changed line"
            value={p.lines ? big(p.output / p.lines) : '–'}
            note={p.lines === null ? 'counting dev’s lines…' : `output tokens over ${big(p.lines)} lines added or removed on dev`}
          />
        </div>
      )}
    </section>
  )
}

function RealSpend({ view }: { view: StatsView }) {
  const r = view.real
  const hourly = r.rented?.reduce((a, m) => a + m.perHour, 0) ?? 0
  return (
    <section className="sp-section">
      <h4 className="sp-h">Real spend</h4>
      <ul className="st-rows is-plain">
        <li title="coord’s own spend against its caps, as the Venture data box last reported">
          <span>coord</span>
          <span className="muted sp-ellipsis">
            {r.coord ? `${usd(r.coord.daySpent)} of ${usd(r.coord.dayCap)} today · ${usd(r.coord.monthSpent)} of ${usd(r.coord.monthCap)} this month${r.coord.at ? ` · ${relativeTime(r.coord.at)}` : ''}` : 'not read: the Venture probe hasn’t answered with it'}
          </span>
        </li>
        <li title="Rented machines running now, from the Compute board">
          <span>Rented GPUs</span>
          <span className="muted sp-ellipsis">
            {r.rented === null
              ? `not read: ${r.rentedError ?? 'the Compute board can’t be reached'}`
              : r.rented.length === 0
                ? 'none running'
                : `${usd(hourly)}/h now (${r.rented.map((m) => `${m.gpu} ${usd(m.perHour)}/h`).join(', ')}) · ~${usd(hourly * 24 * 30)} a month if left on`}
          </span>
        </li>
        <li title="Neurath doesn’t read R2’s bill">
          <span>R2</span>
          <span className="muted">not read by Neurath</span>
        </li>
      </ul>
    </section>
  )
}

function Activity({ view }: { view: StatsView }) {
  const a = view.activity
  const top = Math.max(1, ...a.byTool.map((x) => x.count))
  return (
    <section className="sp-section st-flush">
      <div className="sp-stats">
        <Stat label="Requests" value={big(a.turns)} note={`${view.sessions} sessions · ${a.compactions} compaction${a.compactions === 1 ? '' : 's'}`} />
        <Stat label="Tool calls" value={big(a.toolCalls)} note={a.turns ? `${(a.toolCalls / a.turns).toFixed(1)} per request` : 'none'} />
        <Stat label="At once" value={String(a.peakAtOnce)} note={`sessions at most · ${a.avgAtOnce.toFixed(1)} on average while any ran`} />
        <Stat label="Words written" value={big(a.words)} note={wordsLike(a.words) ?? 'prose the agents wrote'} />
      </div>
      {a.byTool.length > 0 && (
        <div className="st-pad">
          <h4 className="sp-h">Tool calls by tool</h4>
          <ul className="st-rows">
            {a.byTool.map((x) => (
              <li key={x.name} title={`${x.name}: ${x.count} calls`}>
                <span className="sp-ellipsis">{x.name}</span>
                <span className="st-row-bar is-tool" aria-hidden>
                  <span style={{ transform: `scaleX(${x.count / top})` }} />
                </span>
                <span className="sp-time">{big(x.count)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function Heat({ heat }: { heat: number[][] }) {
  const top = Math.max(1, ...heat.flat())
  return (
    <section className="sp-section">
      <h4 className="sp-h">Busiest hours</h4>
      <div className="st-heat" role="table" aria-label="Output tokens by weekday and hour">
        {heat.map((row, d) => (
          <div key={d} className="st-heat-row" role="row">
            <span className="st-heat-day small muted" role="rowheader">
              {WEEKDAYS[d]}
            </span>
            {row.map((n, h) => (
              <span key={h} role="cell" className="st-heat-cell" style={{ opacity: n ? 0.15 + 0.85 * Math.sqrt(n / top) : 0.05 }} title={`${WEEKDAYS[d]} ${String(h).padStart(2, '0')}:00: ${big(n)} output tokens`} />
            ))}
          </div>
        ))}
        <div className="st-heat-row st-heat-hours small muted" aria-hidden>
          <span />
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h}>{h % 6 === 0 ? String(h).padStart(2, '0') : ''}</span>
          ))}
        </div>
      </div>
    </section>
  )
}

function Longest({ view }: { view: StatsView }) {
  const l = view.activity.longest
  if (!l.length) return null
  return (
    <section className="sp-section">
      <h4 className="sp-h" title="From the request to the turn’s last record; a turn ends once its log has been quiet for 30 minutes">
        Longest requests
      </h4>
      <ul className="st-rows is-turns">
        {l.map((t) => (
          <li key={`${t.sessionId}:${t.startedAt}`} title={`${t.agent} · ${new Date(t.startedAt).toLocaleString()} · ${span(t.ms)} · ${usd(t.usd)} (est.)\n${t.prompt}`}>
            <a className="sp-ellipsis sp-link" href={sessionHash({ provider: 'claude-code', id: t.sessionId })}>
              <strong>{t.agent}</strong> <span className="muted">{t.prompt || '(no text)'}</span>
            </a>
            <span className="sp-time">{span(t.ms)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Leaders({ view }: { view: StatsView }) {
  const rows = view.leaders
  if (!rows.length) return null
  return (
    <section className="sp-section">
      <h4 className="sp-h">Leaderboard</h4>
      <div className="st-table" role="table" aria-label="Agents by output tokens">
        <div className="st-tr st-th small muted" role="row">
          <span role="columnheader">#</span>
          <span role="columnheader">Agent</span>
          <span role="columnheader">Output</span>
          <span role="columnheader">Requests</span>
          <span role="columnheader">Tools</span>
          <span role="columnheader">Words</span>
          <span role="columnheader" title={API_NOTE}>
            API-eq.
          </span>
        </div>
        {rows.map((r, i) => (
          <div key={r.name} className="st-tr small" role="row">
            <span className="muted">{i + 1}</span>
            <span className="sp-ellipsis" title={r.name}>
              {r.name}
            </span>
            <span>{big(r.output)}</span>
            <span>{big(r.turns)}</span>
            <span>{big(r.toolCalls)}</span>
            <span>{big(r.words)}</span>
            <span>{usd(r.usd)}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

function BashTable({ rows, label, total }: { rows: BashRow[]; label: string; total: number }) {
  return (
    <div className="st-table" role="table" aria-label={label}>
      <div className="st-tr st-th is-bash small muted" role="row">
        <span role="columnheader">#</span>
        <span role="columnheader">{label}</span>
        <span role="columnheader">Calls</span>
        <span role="columnheader" title="Calls whose result came back as an error (non-zero exit, timeout, denied)">
          Failed
        </span>
        <span role="columnheader" title={`Share of all ${big(total)} Bash calls`}>
          Share
        </span>
      </div>
      {rows.map((r, i) => (
        <div key={r.cmd} className="st-tr is-bash small" role="row">
          <span className="muted">{i + 1}</span>
          <code className="sp-ellipsis" title={r.cmd}>
            {r.cmd || '(empty)'}
          </code>
          <span>{big(r.calls)}</span>
          <span className={r.failures ? undefined : 'muted'}>{big(r.failures)}</span>
          <span>{percent(r.share)}</span>
        </div>
      ))}
    </div>
  )
}

function BashCommands({ view }: { view: StatsView }) {
  const b = view.bash
  if (!b) return null
  return (
    <section className="sp-section" data-testid="stats-bash">
      <h4 className="sp-h" title="Every Bash call in Claude Code transcripts on the Mac and devbox, counted by UTC day. Prefix: a leading `cd X &&` dropped, then the first 2 words (3 for npm run and git -C).">
        Top Bash commands
      </h4>
      {b.calls ? (
        <>
          <p className="small muted st-pad">
            {big(b.calls)} Bash calls ({big(b.devbox)} on devbox), {big(b.failures)} failed
          </p>
          <BashTable rows={b.prefixes} label="Prefix" total={b.calls} />
          {b.exact.length > 0 && (
            <>
              <h4 className="sp-h">Most repeated exact commands</h4>
              <BashTable rows={b.exact} label="Command" total={b.calls} />
            </>
          )}
        </>
      ) : (
        <p className="small muted st-pad">No Bash calls in this range.</p>
      )}
    </section>
  )
}
