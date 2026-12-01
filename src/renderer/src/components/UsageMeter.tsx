import { useEffect, useRef, useState } from 'react'
import { backIn, creditsTitle, usd, useApiCredits } from '@/data/api-credits'
import { ContextMenu } from '@/components/ContextMenu'
import { Icon } from '@/components/icons'
import type { ChatUsage, LimitBurn, QuotaBucket } from '../../../shared/agent'
import { usePolled } from '@/data/polled'
import { ago, compactItems, contextRows, setAutoCompact, tokens, until, useChatContext } from '@/data/usage'
import { useNow } from '@/data/venture'
import { useKeepInside } from '@/data/keep-inside'

const pct = (x: number) => `${Math.round(x * 100)}%`
const pctSmall = (x: number) => (x > 0 && x < 0.01 ? '<1%' : pct(x))

export function UsageMeter({ usage, modelName, chat, showShare }: { usage: ChatUsage; modelName: string | null; chat: string | null; showShare?: boolean }) {
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const open = hover || focus || pinned || !!menuAt
  const now = useNow(open ? 5_000 : 30_000)
  const root = useRef<HTMLSpanElement>(null)
  const tip = useRef<HTMLSpanElement>(null)
  useKeepInside(tip, open)
  const provider = usage.provider ?? 'claude-code'
  const claude = provider === 'claude-code'
  const engine = provider === 'codex' ? 'Codex' : provider === 'neon' ? 'Gemini Neon' : 'Claude Code'
  const polled = useChatContext(claude ? chat : null, open)
  const cc = polled.value
  const [saveError, setSaveError] = useState<string | null>(null)
  useEffect(() => {
    if (!pinned) return
    const down = (e: MouseEvent) => root.current?.contains(e.target as Node) || (e.target as HTMLElement).closest?.('.menu') || setPinned(false)
    document.addEventListener('mousedown', down)
    return () => document.removeEventListener('mousedown', down)
  }, [pinned])

  const b = cc?.breakdown ?? null
  const ctx = usage.context
  const win = b?.window ?? ctx?.window ?? null
  const used = ctx?.used ?? b?.total ?? null
  const share = used !== null && win ? Math.min(1, used / win) : null
  const emptyLine = provider === 'neon' ? 'Context not measured: Gemini Neon (agy) doesn’t report token counts' : provider === 'codex' ? 'No context reported yet: Codex hasn’t logged a reply in this chat' : 'No context used yet: nothing has been sent in this chat'
  const ctxLine = used === null ? emptyLine : win ? `Context ${tokens(used)} / ${tokens(win)} (${pct(share!)})` : `Context ${tokens(used)} tokens`
  const liveQuota = useGeminiQuota(provider === 'neon' ? chat : null, open)
  const l = (provider === 'neon' && liveQuota.value && Date.parse(liveQuota.value.seenAt) >= Date.parse(usage.limits?.seenAt ?? '0') ? liveQuota.value : null) ?? usage.limits
  const limitLine = (label: string, w: NonNullable<ChatUsage['limits']>['session']) => w && `${pct(w.utilization)} of ${label} limit${w.resetsAt ? ` · ${until(w.resetsAt, now)}` : ''}`
  const gem = provider === 'neon' ? l?.session ?? null : null
  const gemLine = gem && `Gemini quota ${pct(1 - gem.utilization)} left${gem.resetsAt ? ` · ${until(gem.resetsAt, now)}` : ''}`
  const session = gem ? gemLine : l && limitLine('session', l.session)
  const ring = share ?? gem?.utilization ?? null
  const apiCredits = useApiCredits()
  const credits = claude ? apiCredits : null
  const week = credits ? `Using API credits: ${usd(credits.spentUsd)}. ${backIn(credits.resetAt, now)}` : l && limitLine('weekly', l.week)
  const high = Math.max(share ?? 0, credits ? 0 : l?.session?.utilization ?? 0) >= 0.8
  const rows = b ? contextRows(b) : null
  const r = 7
  const c = 2 * Math.PI * r

  const pick = (size: number | null) => {
    if (!chat) return
    setSaveError(null)
    return setAutoCompact(chat, size).then(
      () => polled.reload(),
      (e: Error) => setSaveError(e.message)
    )
  }
  const compactReason = !chat ? 'Send a first message to start this chat' : !cc ? 'Loading this chat’s settings' : !cc.managed ? 'This session runs outside Neurath, so its auto-compact window can’t be changed here' : null
  const defaultLabel = cc?.defaultWindow ? `Default (${tokens(cc.defaultWindow)})` : 'Claude Code’s own'
  const current = cc?.autoCompactWindow ? tokens(cc.autoCompactWindow) : defaultLabel
  const status = !claude ? (provider === 'codex' ? 'Total and window: Codex’s last reply. No per-category breakdown: Codex doesn’t report one' : null) : cc?.measuring || (open && !b && !cc?.error) ? 'Counting with Claude Code’s /context…' : b ? `Rows: Claude Code’s /context estimate, ${ago(b.at, now)}. Total: the last reply.${cc?.error ? ` Last count failed: ${cc.error}` : ''}` : cc?.error ? `No breakdown: ${cc.error}` : null

  return (
    <>
    <span
      ref={root}
      className="usage"
      tabIndex={0}
      role="button"
      aria-expanded={open}
      aria-label={[modelName, ctxLine, session, week].filter(Boolean).join('. ')}
      data-high={high || undefined}
      data-credits={credits ? '' : undefined}
      data-open={open || undefined}
      data-action="local"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={(e) => setFocus(e.target !== root.current || root.current.matches(':focus-visible'))}
      onBlur={(e) => root.current?.contains(e.relatedTarget as Node) || setFocus(false)}
      onClick={(e) => (e.target as HTMLElement).closest('.usage-tip') || setPinned((p) => !p)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          setPinned(false)
          setHover(false)
          if (document.activeElement !== root.current) root.current?.focus()
          setFocus(false)
        } else if ((e.key === 'Enter' || e.key === ' ') && e.target === root.current) {
          e.preventDefault()
          setPinned((p) => !p)
        }
      }}
    >
      {modelName && <span className="usage-model small">{modelName}</span>}
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="usage-ring">
        <circle cx="9" cy="9" r={r} fill="none" strokeWidth="2.5" className="usage-track" />
        {ring !== null && <circle cx="9" cy="9" r={r} fill="none" strokeWidth="2.5" className="usage-fill" strokeDasharray={`${c * ring} ${c}`} transform="rotate(-90 9 9)" strokeLinecap="round" />}
      </svg>
      {showShare && share !== null && <span className="usage-pct small" aria-hidden="true">{pct(share)}</span>}
      {showShare && share === null && gem && <span className="usage-pct small" aria-hidden="true">{gem.utilization >= 1 ? 'Gemini quota out' : `Gemini ${pct(1 - gem.utilization)} left`}</span>}
      <span ref={tip} className="usage-tip" role="dialog" aria-label="Context and usage">
        {used !== null ? (
          <span className="usage-row" data-high={(share ?? 0) >= 0.8 || undefined}>
            <span className="usage-head">
              <span className="usage-label">Context</span>
              <span className="usage-value">{win ? `${tokens(used)} / ${tokens(win)}` : `${tokens(used)} tokens`}</span>
            </span>
            {rows ? (
              <span className="usage-stack" aria-hidden="true">
                {rows.inContext.map((x) => (
                  <span key={x.id} data-cat={x.id} data-kind={x.kind} style={{ flexGrow: x.tokens }} />
                ))}
              </span>
            ) : (
              share !== null && (
                <span className="usage-bar" aria-hidden="true">
                  <span style={{ transform: `scaleX(${share})` }} />
                </span>
              )
            )}
            <span className="usage-note">
              {share !== null ? `${pct(share)} used` : 'Window not reported yet'}
              {b ? (b.compactAt ? ` · compacts at ${tokens(b.compactAt)}` : ' · auto-compact is off') : ''}
            </span>
          </span>
        ) : (
          <span className="usage-empty">{emptyLine}</span>
        )}
        {b && rows && (
          <span className="usage-cats">
            {rows.inContext.map((x) => (
              <span key={x.id} className="usage-cat" data-kind={x.kind}>
                <span className="usage-dot" data-cat={x.id} data-kind={x.kind} aria-hidden="true" />
                <span className="usage-cat-name" title={x.name}>{x.name}</span>
                <span className="usage-cat-tokens">{tokens(x.tokens)}</span>
                <span className="usage-cat-pct">{pctSmall(x.tokens / b.window)}</span>
              </span>
            ))}
            {rows.deferred.map((x) => (
              <span key={x.id} className="usage-cat" data-kind="deferred" title="Loaded only when Claude asks for them, so not in context until then">
                <span className="usage-dot" data-kind="deferred" aria-hidden="true" />
                <span className="usage-cat-name" title={x.name}>{x.name}</span>
                <span className="usage-cat-tokens">{tokens(x.tokens)}</span>
                <span className="usage-cat-pct">not loaded</span>
              </span>
            ))}
          </span>
        )}
        {used !== null && status && <span className="usage-note">{status}</span>}
        {claude && <span className="usage-compact">
          <span className="usage-label">Auto-compact window</span>
          <button
            type="button"
            className="usage-compact-pick"
            aria-haspopup="menu"
            aria-expanded={!!menuAt}
            disabled={!!compactReason}
            title={compactReason ?? 'Claude Code compacts this chat a little before its context reaches this size, from its next turn'}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setMenuAt(menuAt ? null : { x: r.left, y: r.bottom + 4 })
            }}
          >
            {current}
            <Icon name="chevronDown" size={12} />
          </button>
        </span>}
        {saveError && <span className="usage-note usage-error">{saveError}</span>}
        {gem && l?.buckets?.map((q) => <QuotaRow key={q.id} q={q} now={now} />)}
        {gem && !l?.buckets && <Row label="Gemini quota" value={gem.utilization >= 1 ? 'Used up' : `${pct(1 - gem.utilization)} left`} share={gem.utilization} note={gem.resetsAt ? until(gem.resetsAt, now) : null} />}
        {l?.session && !gem && <Row label="Session limit" value={pct(l.session.utilization)} share={l.session.utilization} note={l.session.resetsAt ? until(l.session.resetsAt, now) : null} burn={claude ? burnLine(l.burn?.session, false, now) : undefined} />}
        {credits ? (
          <Row
            label="Using API credits"
            value={credits.capUsd ? `${usd(credits.spentUsd)} / ${usd(credits.capUsd)}` : usd(credits.spentUsd)}
            share={credits.capUsd ? credits.spentUsd / credits.capUsd : null}
            note={backIn(credits.resetAt, now)}
            title={creditsTitle(credits)}
          />
        ) : (
          l?.week && <Row label="Weekly limit" value={pct(l.week.utilization)} share={l.week.utilization} note={l.week.resetsAt ? until(l.week.resetsAt, now) : null} burn={claude ? burnLine(l.burn?.week, true, now) : undefined} />
        )}
        <span className="usage-foot">
          {provider === 'neon'
            ? l?.error
              ? `Gemini quota unavailable: ${l.error}`
              : l
                ? `Quota as of ${clock(l.seenAt)} (${ago(l.seenAt, now)}), from Google’s Code Assist API (agy’s sign-in). Refreshes after each Gemini turn${open ? ' and every 15 s while this is open' : ''}`
                : 'Gemini quota loading…'
            : l
              ? `Limits as of ${new Date(l.seenAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, from ${claude ? 'Claude Code’s last turn in any chat' : 'Codex’s last reply in this chat'}`
              : `Usage limits show once ${engine} has run a turn`}
        </span>
      </span>
    </span>
    <ContextMenu
      at={menuAt}
      label="Auto-compact window"
      items={compactItems(cc?.autoCompactWindow ?? null, defaultLabel, ctx?.window ?? null, pick)}
      onClose={() => setMenuAt(null)}
    />
    </>
  )
}

function Row({ label, value, share, note, title, burn }: { label: string; value: string; share: number | null; note: string | null; title?: string; burn?: string }) {
  return (
    <span className="usage-row" data-high={(share ?? 0) >= 0.8 || undefined} title={title}>
      <span className="usage-head">
        <span className="usage-label">{label}</span>
        <span className="usage-value">{value}</span>
      </span>
      {share !== null && (
        <span className="usage-bar" aria-hidden="true">
          <span style={{ transform: `scaleX(${Math.min(1, Math.max(0, share))})` }} />
        </span>
      )}
      {note && <span className="usage-note">{note}</span>}
      {burn && <span className="usage-note usage-burn">{burn}</span>}
    </span>
  )
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const day = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })

function useGeminiQuota(chat: string | null, open: boolean) {
  return usePolled<ChatUsage['limits']>(
    `agent.geminiQuota:${chat}`,
    () => (chat && open ? window.neurath.call<ChatUsage['limits']>('agent.geminiQuota', chat) : Promise.resolve(null)),
    () => (chat && open ? 15_000 : 3_600_000),
    false
  )
}

function bucketName(q: QuotaBucket): string {
  if (q.gemini) return 'Gemini models'
  const families = [...new Set(q.models.map((m) => m.split(' ')[0]))]
  return `${families.join(' & ')} models`
}

function QuotaRow({ q, now }: { q: QuotaBucket; now: number }) {
  const resets = q.resetsAt ? (Date.parse(q.resetsAt) > now ? `${until(q.resetsAt, now)} (${day(q.resetsAt)})` : 'Reset time passed; refreshing') : 'No reset time reported'
  const h = q.history
  const spark = h.length > 1 && (() => {
    const t0 = Date.parse(h[0].at)
    const span = Math.max(1, Date.parse(h[h.length - 1].at) - t0)
    return h.map((r) => `${(((Date.parse(r.at) - t0) / span) * 100).toFixed(1)},${(16 - r.remaining * 16).toFixed(1)}`).join(' ')
  })()
  return (
    <span className="usage-row usage-quota" data-high={q.remaining <= 0.2 || undefined} title={`Shared by: ${q.models.join(', ')}`}>
      <span className="usage-head">
        <span className="usage-label">
          {bucketName(q)}
          {q.limiting && <span className="usage-limiting"> · limits this chat</span>}
        </span>
        <span className="usage-value">{q.remaining <= 0 ? 'Used up' : `${pct(q.remaining)} left`}</span>
      </span>
      <span className="usage-bar" aria-hidden="true">
        <span style={{ transform: `scaleX(${Math.min(1, Math.max(0, 1 - q.remaining))})` }} />
      </span>
      <span className="usage-note">{resets}</span>
      {q.lastReset && <span className="usage-note">Reset seen {day(q.lastReset.at)}: {pct(q.lastReset.from)} → {pct(q.lastReset.to)} left</span>}
      {spark && (
        <span className="usage-spark" title={`Remaining over ${h.length} readings since ${day(h[0].at)}`}>
          <svg viewBox="0 0 100 16" preserveAspectRatio="none" aria-hidden="true">
            <polyline points={spark} fill="none" vectorEffect="non-scaling-stroke" />
          </svg>
          <span className="usage-note">since {day(h[0].at)}</span>
        </span>
      )}
    </span>
  )
}

const pts = (x: number) => `${x < 0.1 && x > 0 ? '<0.1' : x < 10 ? +x.toFixed(1) : Math.round(x)} pts`

function burnLine(b: LimitBurn | null | undefined, daily: boolean, now: number): string {
  if (b === undefined) return 'Burn rate: shows once the backend records limit readings'
  if (!b || !b.projected) return `Burn rate: not enough readings yet${b?.since ? ` (since ${ago(b.since, now)})` : ''}`
  const parts = [b.perHour !== null ? `${pts(b.perHour)}/hr` : 'under 15 min of data/hr', daily ? (b.perDay !== null ? `${pts(b.perDay)}/day` : 'under 6 h of data/day') : null].filter(Boolean)
  const end = b.runsOutAt ? `runs out ${until(b.runsOutAt, now).replace('Resets in', 'in')}` : 'lasts to reset at this pace'
  return `Burn ${parts.join(' · ')} · ${end}`
}
