import { useEffect, useState } from 'react'
import { Mono } from '@/components/ui'
import { ReviewSection } from '@/components/Review'
import { updatePersistent } from '@/data/persist'
import { INBOX } from '@/data/drafts'
import { relativeTime } from '@/data/sessions'
import { loopValue, setActOnReview, setAutoReview, setSpeedLoop, span, startReview, type SpeedReview, type SpeedView } from '@/data/speed'
import { ACTS_PER_DAY, LOOP_CONFIRM_RATIO, LOOP_METRICS, LOOP_SAMPLES, type SpeedLoopView, type Suggestion } from '../../../shared/speed'
import { plainError } from '@/data/floating-chat'
import { briefOf, JUDGES, type Handled } from '../../../shared/judge'

export function Reviews({ view, reload }: { view: SpeedView; reload: () => Promise<void> }) {
  const [auto, setAuto] = useState(view.auto)
  const [act, setAct] = useState(view.act)
  useEffect(() => setAuto(view.auto), [view.auto])
  useEffect(() => setAct(view.act), [view.act])
  const looping = view.loop?.on === true
  const toggle = (set: (v: boolean) => void, save: (v: boolean) => Promise<unknown>) => (on: boolean) => {
    set(on)
    save(on).finally(reload)
  }
  return (
    <ReviewSection
      reviews={view.reviews}
      start={startReview}
      reload={reload}
      controls={
        <span className="sp-auto-group">
          <label
            className={`sp-auto small${looping ? ' is-off' : ''}`}
            title={looping ? 'The Speed loop above is on: it reviews and sends one fix at a time instead. Turn it off to review after each request.' : 'Each review is one Opus 5.5 run that reads these measurements and the repo'}
          >
            <input
              type="checkbox"
              checked={auto}
              disabled={looping}
              onChange={(e) => {
                if (!e.target.checked) setAct(false)
                toggle(setAuto, setAutoReview)(e.target.checked)
              }}
            />
            After each Harness request
          </label>
          <label
            className={`sp-auto small${auto ? '' : ' is-off'}`}
            title={
              auto
                ? `When an automatic review finishes, its first suggestion goes to the Harness chat as a request, at most ${ACTS_PER_DAY} a day (${view.actedToday} so far today)`
                : 'Review after each Harness request first'
            }
          >
            <input type="checkbox" checked={act} disabled={!auto || looping} onChange={(e) => toggle(setAct, setActOnReview)(e.target.checked)} />
            and send its first suggestion
          </label>
        </span>
      }
      startTitle="Ask Opus 5.5 to judge these numbers and propose what to change"
      emptyNote="No review yet. Opus 5.5 reads the numbers above and the repo, and proposes the changes that would speed up the next request."
      runningNote="Opus 5.5 is reading the measurements and the repo. It usually takes a minute or two."
      extra={(r) => (
        <>
          {r.effect && <Effect effect={r.effect} />}
          {r.acted && (
            <p className="small sp-effect">
              {r.handled?.[0]?.state === 'done' ? 'Found its first suggestion already on dev' : 'Sent its first suggestion to the Harness chat'} {relativeTime(r.acted.at)}: <strong>{r.acted.title}</strong>
            </p>
          )}
        </>
      )}
      actions={(s, i, r) => <HarnessActions key={`${r.id}:${i}`} s={s} review={r.id} index={i} handled={r.handled?.[i] ?? null} reload={reload} />}
    />
  )
}

export function LoopSection({ loop, reload }: { loop: SpeedLoopView; reload: () => Promise<void> }) {
  const [on, setOn] = useState(loop.on)
  useEffect(() => setOn(loop.on), [loop.on])
  const f = loop.open
  const closed = [...loop.history].sort((a, b) => Number(b.state === 'confirmed') - Number(a.state === 'confirmed'))
  const wins = loop.history.filter((x) => x.state === 'confirmed').length
  const need = f ? (f.metric === 'cpu' ? 12 : LOOP_SAMPLES) : LOOP_SAMPLES
  const now = f ? loop.current[f.metric] : undefined
  return (
    <section className="sp-section" data-testid="speed-loop">
      <div className="sp-review-head">
        <h4 className="sp-h">Speed loop{wins ? ` · ${wins} confirmed ${wins === 1 ? 'win' : 'wins'}` : ''}</h4>
        <label className="sp-auto small" title="About hourly while work merges (sooner after 10 merges), one Opus 5.5 run picks the biggest bottleneck nobody works on and sends Harness a brief; then it measures that fix and says whether it worked. One fix at a time.">
          <input
            type="checkbox"
            checked={on}
            onChange={(e) => {
              setOn(e.target.checked)
              setSpeedLoop(e.target.checked).finally(reload)
            }}
          />
          Always on
        </label>
      </div>
      {f ? (
        <>
          <p className="sp-loop-fix">
            Open fix: <strong>{f.title}</strong>{' '}
            <span className="muted">
              · sent {relativeTime(f.sentAt)}, {f.landed ? `merged as #${f.landed.number}` : 'waiting for its PR'}
            </span>
          </p>
          <p className="small sp-effect" title={LOOP_METRICS[f.metric].about}>
            Target: {LOOP_METRICS[f.metric].label} {loopValue(f.metric, f.baseline)} → {f.baseline === null ? 'lower' : `${loopValue(f.metric, f.baseline * LOOP_CONFIRM_RATIO)} or less`}
            {f.afterN > 0 ? (
              <>
                {' '}
                · since the fix <span className={f.after !== null && f.baseline !== null && f.after <= f.baseline * LOOP_CONFIRM_RATIO ? 'sp-faster' : undefined}>{loopValue(f.metric, f.after)}</span> over {f.afterN} of {need}
              </>
            ) : (
              <span className="muted"> · now {now ? loopValue(f.metric, now.value) : 'n/a'}</span>
            )}
          </p>
        </>
      ) : (
        <p className="small muted sp-note">
          {!loop.on
            ? 'Off. Turn it on to have Speed pick, send and measure one fix at a time.'
            : loop.choosing
              ? 'Choosing the next target: Opus 5.5 is reading the measurements and the board.'
              : loop.nextRunAt && Date.parse(loop.nextRunAt) > Date.now()
                ? `Next target chosen in about ${span(Date.parse(loop.nextRunAt) - Date.now())} if something merges, or sooner after 10 merges.`
                : 'Next target chosen once something new merges.'}
        </p>
      )}
      {closed.length === 0 ? (
        !f && <p className="small muted sp-note">No fix measured yet.</p>
      ) : (
        <ul className="sp-merged">
          {closed.map((x) => (
            <li key={`${x.review}:${x.sentAt}`} title={`${LOOP_METRICS[x.metric].about}. Sent ${new Date(x.sentAt).toLocaleString()}${x.note ? `. ${x.note}` : ''}`}>
              <Mono>{x.landed ? `#${x.landed.number}` : '–'}</Mono>
              <span className="sp-ellipsis">{x.title}</span>
              <span className="sp-time">
                {LOOP_METRICS[x.metric].label} {loopValue(x.metric, x.baseline)} → <span className={x.state === 'confirmed' ? 'sp-faster' : undefined}>{loopValue(x.metric, x.after)}</span> <span className={`sp-loop-state${x.state === 'confirmed' ? ' is-confirmed' : ''}`}>{x.state}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Effect({ effect: { before, after } }: { effect: NonNullable<SpeedReview['effect']> }) {
  const med = (m: number | null) => (m === null ? 'none' : span(m))
  const faster = after.medianToMergeMs !== null && before.medianToMergeMs !== null && after.medianToMergeMs < before.medianToMergeMs
  return (
    <p className="small sp-effect" title="Median time from request to merged PR, for PRs merged after this review finished and before it started">
      Since this review: {after.merged} merged
      {after.merged > 0 && (
        <>
          , median <span className={faster ? 'sp-faster' : undefined}>{med(after.medianToMergeMs)}</span>
        </>
      )}{' '}
      <span className="muted">
        (before: {before.merged} merged, median {med(before.medianToMergeMs)})
      </span>
    </p>
  )
}

function HarnessActions({ s, review, index, handled, reload }: { s: Suggestion; review: string; index: number; handled: Handled | null; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [drafted, setDrafted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (handled?.state === 'done')
    return (
      <span className="small sp-handled" title={`Checked against dev ${new Date(handled.at).toLocaleString()}`}>
        Already on dev{handled.evidence ? `: ${handled.evidence}` : ''}
      </span>
    )
  const add = () => {
    updatePersistent<string>(INBOX.text, '', (draft) => (draft ? `${draft.replace(/\n*$/, '')}\n\n${briefOf(s)}` : briefOf(s)))
    setDrafted(true)
  }
  const send = () => {
    setError(null)
    setBusy(true)
    window.neurath
      .call<Handled>('speed.sendSuggestion', review, index)
      .then(
        () => reload(),
        (e: Error) => setError(plainError(e))
      )
      .finally(() => setBusy(false))
  }
  const sent = handled?.state === 'sent'
  const done = sent || drafted
  return (
    <>
      <span className="sp-suggestion-actions">
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={send}
          disabled={done || busy}
          aria-busy={busy || undefined}
          title={done ? 'Already handed to the Harness chat' : `Check this against current dev, then send it to the Harness chat signed by ${JUDGES.speed.name}; one already on dev is marked done instead`}
        >
          {sent ? `Sent by ${JUDGES.speed.name}` : busy ? 'Checking dev…' : 'Send to Harness'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={add} disabled={done || busy} title={done ? 'Already handed to the Harness chat' : 'Put this change in your message box, to edit and send as your own'}>
          {drafted ? 'In the message box' : 'Edit first'}
        </button>
      </span>
      {error && <span className="hx-agents-error small">Couldn’t send: {error}</span>}
    </>
  )
}
