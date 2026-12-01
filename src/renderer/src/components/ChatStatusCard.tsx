import { memo, Profiler, useEffect, useRef, useState, type ComponentProps } from 'react'
import { journalRender } from '@/data/journal'
import { chatDragProps } from '@/data/chat-groups'
import { Icon } from '@/components/icons'
import { BoatMark, ClaudeMark, CodexMark } from '@/components/ui'
import { ChatTitle } from '@/components/ChatTitle'
import { Ticking } from '@/components/Ticking'
import { AgentAvatar, AgentTag } from '@/components/AgentAvatar'
import { useAgentName } from '@/data/inbox'
import { CARD_BUSY_POLL_MS, CARD_QUIET_POLL_MS, chatName, clock, shortDuration, useChatStatus, useNow, workedMs, type ChatStatus } from '@/data/chat-status'
import { CARD_ICONS_KEY, CARD_OPEN_KEY, relativeTime, type CardIcons } from '@/data/sessions'
import { memory, useSessionLoad, type CardLoad } from '@/data/resources'
import { callHeat, cpuHeat, heat, memHeat, turnHeat } from '@/data/heat'
import { useCardAgents, type GraphNode } from '@/data/graph'
import { isActive, nodeLine, shownState } from '@/data/graph-layout'
import { ROLL_SETTLE_MS, useListShift } from '@/data/slide'
import { tintClass } from '@/data/tints'
import { usePersistentState } from '@/data/persist'
import { chatOpenProps } from '@/data/chat-open'
import { CONTEXT_ITEMS_EVENT, type CardOwner, type ContextItem } from '@/data/closed-cards'
import type { Provider } from '../../../shared/sessions'

export const ChatStatusCard = memo((props: ComponentProps<typeof ChatStatusCardBody>) => (
  <Profiler id="cards" onRender={journalRender}>
    <ChatStatusCardBody {...props} />
  </Profiler>
), (a, b) =>
  (Object.keys({ ...a, ...b }) as (keyof typeof a)[]).every((k) => (typeof a[k] === 'function' || typeof b[k] === 'function' ? typeof a[k] === typeof b[k] : a[k] === b[k]))
)

function ChatStatusCardBody({ provider, id, title, box, host, rename, renameBlocked, updatedAt, selected, onSelect, owner, onClose, sub }: { sub?: boolean; provider: Provider; id: string; title: string; box?: string; host?: string; rename?: (title: string) => Promise<unknown>; renameBlocked?: string; updatedAt: string; selected: boolean; onSelect: () => void; owner: CardOwner | null; onClose: (stop: boolean) => Promise<void> }) {
  const { status, error } = useChatStatus(provider, id)
  const now = Date.now()
  const agents = useCardAgents(provider, id, status?.running ? CARD_BUSY_POLL_MS : CARD_QUIET_POLL_MS, 2)
  const working = agents.filter((n) => isActive(shownState(n, now))).length
  const steps = status?.steps ?? null
  const at = steps ? steps.findIndex((s) => s.status === 'in_progress') : -1
  const done = steps ? steps.filter((s) => s.status === 'completed').length : 0
  const finished = !!status?.done && !status.running
  const calls = useRef<HTMLUListElement>(null)
  useListShift(calls, status?.recent.map((c) => c.key) ?? [])
  const [openCards, setOpenCards] = usePersistentState<Record<string, boolean>>(CARD_OPEN_KEY, {})
  const folded = !openCards[id]
  const [icons] = usePersistentState<CardIcons>(CARD_ICONS_KEY, 'big')
  const agent = useAgentName(id)
  const [confirming, setConfirming] = useState(false)
  const [closing, setClosing] = useState(false)
  const close = (stop: boolean) => {
    setConfirming(false)
    setClosing(true)
    onClose(stop).finally(() => setClosing(false))
  }
  const closeTip =
    owner === null
      ? 'Reading Neurath’s chats…'
      : owner === 'running'
        ? 'Stop and close: stops its turn in progress, then closes the chat'
        : owner === 'neurath'
          ? 'Close: removes this card and archives the chat; a coordinator’s task is closed on its board too'
          : `Hide this card. Neurath didn’t start this session, so it isn’t ${status?.running ? 'stopped' : 'closed or archived'}`
  const menu: ContextItem =
    owner === 'running'
      ? { label: 'Stop and close', run: () => close(true) }
      : owner === 'outside'
        ? { label: 'Hide card', run: () => close(false) }
        : { label: 'Close', run: () => close(false), disabled: owner === null ? closeTip : undefined }
  const cardRef = useRef<HTMLElement>(null)
  const menuRef = useRef(menu)
  menuRef.current = closing ? { ...menu, disabled: 'Closing…' } : menu
  useEffect(() => {
    const el = cardRef.current
    if (!el) return
    const add = (e: Event) => (e as CustomEvent<{ items: ContextItem[] }>).detail.items.push(menuRef.current)
    el.addEventListener(CONTEXT_ITEMS_EVENT, add)
    return () => el.removeEventListener(CONTEXT_ITEMS_EVENT, add)
  }, [])
  return (
    <section
      ref={cardRef}
      data-flip={id}
      className={`csc${selected ? ' is-selected' : ''}${status?.running ? ' is-running' : ''}${finished ? ' is-done' : ''}${agents.length ? ' has-agents' : ''}${folded ? ' is-folded' : ''}${confirming ? ' is-confirming' : ''}${sub ? ' is-sub' : ''}${icons === 'big' ? ' has-big-icon' : ''}`}
      aria-label={title}
      {...chatDragProps({ provider, id, title })}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      title={`${selected ? 'Hide this chat below' : 'Show this chat below, keeping the others in view'} · drag it into a chat area to open it in a split`}
      onClick={(e) => e.detail < 2 && onSelect()}
      {...(provider === 'claude-code' && !selected ? chatOpenProps(id) : {})}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        onSelect()
      }}
    >
      <header className="csc-head">
        {icons === 'big' && (
          <span className="csc-mark" aria-hidden>
            {agent ? <AgentAvatar agent={agent} size={sub ? 18 : 24} jarvis={agent.name === 'Jarvis'} /> : provider === 'codex' ? <CodexMark size={12} /> : <ClaudeMark size={12} />}
          </span>
        )}
        <span className="csc-titles">
          <ChatTitle className="csc-name" title={title} rename={rename} blocked={renameBlocked} shown={chatName} />
          <span className="csc-times">
            <AgentTag id={id} />
            {status?.running && <span className="csc-live-dot" title="Working now" aria-label="Working now" />}
            {status?.running && workedMs(status.worked, true, now) !== null ? (
              <CardClock worked={status.worked} />
            ) : (
              <Ticking className="csc-when" text={(now) => relativeTime(updatedAt, now)} />
            )}
          </span>
        </span>
        {box && (
          <span className="csc-boat" title={`Runs on the boat box ${box}`} aria-label="On a boat box">
            <BoatMark size={13} />
          </span>
        )}
        {confirming ? (
          <button
            type="button"
            className="csc-close-confirm"
            autoFocus
            title="Stops its turn in progress, then closes the chat"
            onClick={(e) => {
              e.stopPropagation()
              close(true)
            }}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Escape') setConfirming(false)
            }}
            onBlur={() => setConfirming(false)}
          >
            Stop and close
          </button>
        ) : (
          <button
            type="button"
            className="csc-close"
            aria-label={owner === 'outside' ? 'Hide card' : owner === 'running' ? 'Stop and close' : 'Close'}
            title={closing ? 'Closing…' : closeTip}
            disabled={owner === null || closing}
            onClick={(e) => {
              e.stopPropagation()
              if (owner === 'running') setConfirming(true)
              else close(false)
            }}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <Icon name="close" size={12} />
          </button>
        )}
      </header>
      <div className="csc-meta">
        <span className={`csc-activity ${status ? tintClass(status.activityIcon, { done: finished || (!status.running && /^merged\b/i.test(status.activity)) }) : ''}`} title={status?.activity}>
          {status && <Icon name={status.activityIcon} size={13} />}
          <Roll text={status ? status.activity : error ? `Can’t read this chat: ${error}` : 'Reading…'} live={!!status?.running} />
        </span>
        <button
          type="button"
          className="csc-fold"
          aria-expanded={!folded}
          aria-label={folded ? 'Show call history' : 'Hide call history'}
          title={folded ? 'Show call history' : 'Hide call history'}
          onClick={(e) => {
            e.stopPropagation()
            setOpenCards((m) => {
              const { [id]: _, ...rest } = m
              return folded ? { ...rest, [id]: true } : rest
            })
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <Icon name="chevronDown" size={12} />
        </button>
        {steps && <span className="csc-step">{at >= 0 ? `Step ${at + 1} of ${steps.length}` : `${done} of ${steps.length} done`}</span>}
      </div>
      {steps && (
        <div className="csc-bar" aria-hidden>
          {steps.map((s, i) => (
            <span key={i} className={`csc-seg is-${s.status}`} />
          ))}
        </div>
      )}
      <div className="csc-body">
        {status && status.recent.length > 0 && (
          <ul className="csc-calls" ref={calls}>
            {status.recent.map((c) => (
              <li key={c.key} data-key={c.key} className={c.pending ? 'is-pending' : ''}>
                <span className={`csc-call ${tintClass(c.icon, { failed: c.failed })}`} title={c.label}>
                  <Icon name={c.icon} size={13} />
                  <Shine className="csc-call-label" text={c.label} on={c.pending} />
                  <span className="csc-call-ms" style={c.ms !== null ? heat(callHeat(c.ms)) : undefined}>
                    {c.pending ? '…' : c.ms !== null ? shortDuration(c.ms) : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {agents.length > 0 && (
          <div className="csc-agents">
            <div className="csc-agents-head small muted">
              {agents.length} agent{agents.length === 1 ? '' : 's'}
              {working > 0 && <span className="csc-agents-working"> · {working} working</span>}
            </div>
            <ul>
              {agents.slice(0, 2).map((n) => (
                <CardAgent key={n.id} node={n} />
              ))}
            </ul>
            {agents.length > 2 && <div className="small muted">and {agents.length - 2} more</div>}
          </div>
        )}
        {status?.recap && <p className="csc-recap small muted">{status.recap}</p>}
      </div>
      <CardLoadLine id={id} host={host} running={!!status?.running} />
    </section>
  )
}

const colorOf = (v: number) => {
  const c = heat(v).color
  return typeof c === 'string' ? c : ''
}

function paintLoad(el: HTMLElement | null, load: CardLoad | null): void {
  if (!el || !load) return
  const part = (name: string) => el.querySelector<HTMLElement>(`[data-part="${name}"]`)
  const cpu = part('cpu')
  const mem = part('mem')
  const gauge = part('gauge')
  if (cpu) {
    cpu.textContent = `${Math.round(load.cpu)}% CPU`
    cpu.style.color = colorOf(cpuHeat(load.cpu))
  }
  if (mem) {
    mem.textContent = memory(load.mb)
    mem.style.color = colorOf(memHeat(load.mb))
  }
  if (gauge) gauge.style.color = colorOf(Math.max(cpuHeat(load.cpu), memHeat(load.mb)))
}

function CardLoadLine({ id, host, running }: { id: string; host?: string; running: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const { read, error, load } = useSessionLoad(id, (l) => paintLoad(ref.current, l))
  if (!read) return null
  return (
    <div className="csc-load" ref={ref} title={load?.heaviest ? `Busiest process: ${load.heaviest}` : undefined}>
      <span className="csc-load-gauge" data-part="gauge">
        <Icon name="gauge" size={13} />
      </span>
      {load ? (
        <>
          <span className="csc-load-use">
            <span data-part="cpu" /> · <span data-part="mem" />
          </span>
          <span className="csc-load-programs">{load.programs || `${load.procs} process${load.procs === 1 ? '' : 'es'}`}</span>
        </>
      ) : (
        <span className="csc-load-programs" title={host ? `Its turns run on ${host}, so its processes aren’t on this Mac (on this Mac when ${host} is down)` : undefined}>
          {error ? `Can’t read processes: ${error}` : host ? (running ? `Running on ${host}` : `Runs on ${host}`) : 'No process running'}
        </span>
      )}
    </div>
  )
}

function CardClock({ worked }: { worked: ChatStatus['worked'] }) {
  return (
    <Ticking
      className="csc-when csc-clock"
      title="Time spent working, over all its turns"
      text={(now) => clock(workedMs(worked, true, now) ?? 0)}
      style={(now) => (worked?.lastStart ? heat(turnHeat(now - Date.parse(worked.lastStart))) : undefined)}
    />
  )
}

function CardAgent({ node: n }: { node: GraphNode }) {
  const now = useNow(isActive(shownState(n, Date.now())))
  return (
    <li className={isActive(shownState(n, now)) ? 'is-active' : ''}>
      <span className="csc-agent-dot" aria-hidden />
      <span className="csc-agent-title" title={n.title}>
        {n.agentType && <span className="muted">{n.agentType} </span>}
        {n.title}
      </span>
      <span className="csc-agent-line muted" title={nodeLine(n, now)}>{nodeLine(n, now)}</span>
    </li>
  )
}

function Shine({ text, on, className }: { text: string; on: boolean; className?: string }) {
  return (
    <span className={`shine${on ? ' is-on' : ''}${className ? ` ${className}` : ''}`}>
      <span className="shine-text">{text}</span>
      {on && (
        <span className="shine-band" aria-hidden>
          <span className="shine-text">{text}</span>
        </span>
      )}
    </span>
  )
}

function Roll({ text, live }: { text: string; live: boolean }) {
  const [shown, setShown] = useState({ now: text, was: null as string | null, n: 0, moving: false })
  if (shown.now !== text) setShown({ now: text, was: shown.now, n: shown.n + 1, moving: true })
  const settle = (n: number) => setShown((s) => (s.n === n && s.moving ? { ...s, was: null, moving: false } : s))
  useEffect(() => {
    if (!shown.moving) return
    const t = setTimeout(() => settle(shown.n), ROLL_SETTLE_MS)
    return () => clearTimeout(t)
  }, [shown.n, shown.moving])
  return (
    <span className="roll">
      {shown.moving && shown.was !== null && (
        <span key={`was${shown.n}`} className="roll-out" aria-hidden>
          {shown.was}
        </span>
      )}
      <span
        key={`now${shown.n}`}
        className={`roll-now${shown.moving ? ' is-new' : ''}`}
        onAnimationEnd={(e) => e.target === e.currentTarget && settle(shown.n)}
      >
        <Shine text={shown.now} on={live} />
      </span>
    </span>
  )
}
