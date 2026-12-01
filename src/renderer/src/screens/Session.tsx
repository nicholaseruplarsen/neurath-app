import { requestOpenChat } from '@/data/requests'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from 'react'
import { useSenderGroupTint } from '@/data/bubbles'
import { useDrawnWindow } from '@/data/drawn'
import { DrawnList } from '@/components/DrawnList'
import { envelope, envelopeVerb, useEnvelopeSender, withoutInjected, type Envelope } from '@/data/envelopes'
import { closeClipped, matchingPart } from '../../../shared/envelope'
import { AgentAvatar, MyAvatar, ProfileLink } from '@/components/AgentAvatar'
import { replyQuote, splitReply, useQuoteTarget, type QuoteDetail } from '@/data/quote'
import { QuoteBlock } from '@/components/ReplyQuote'
import { updatePersistent, usePersistentState } from '@/data/persist'
import { INBOX } from '@/data/drafts'
import { QuoteSelection } from '@/components/QuoteSelection'
import { useReveal } from '@/data/reveal'
import { FindBar } from '@/components/FindBar'
import { useFindShortcut } from '@/data/find'
import { takeFindOnOpen } from '@/data/find-on-open'
import { GoalEvent } from '@/components/GoalEvent'
import { CopyButton, MessageActionsButton, MessageContent, ShareButton, SmoothMessage } from '@/components/MessageContent'
import { usePhoneLayout } from '@/data/phone'
import { RawMessage } from '@/components/RawMessage'
import { MessageStatsLine } from '@/components/MessageStats'
import { SentTimeline } from '@/components/SendHops'
import { CallCostLine } from '@/components/CallCost'
import { storedRawFormat } from '@/data/raw-format'
import { closeFences } from '@/data/markdown'
import { ToolActivity, type Execution } from '@/components/ToolActivity'
import { AttachmentImages, AttachmentList, type AttachmentSource } from '@/components/Attachments'
import { RecalledSessions } from '@/components/Recalled'
import { TerminalContextBlocks } from '@/components/TerminalContext'
import { splitTerminalContext } from '@/data/terminal-context'
import { ReactionChips } from '@/components/ReactionChips'
import { rememberedRow, useScrollMemory } from '@/data/scroll'
import { Icon } from '@/components/icons'
import { Chip, Mono } from '@/components/ui'
import { Trajectory } from '@/components/Trajectory'
import { sessionViewKey, type SessionView } from '@/data/trajectory'
import { ContinueComposer } from '@/components/ContinueComposer'
import { ChatPane } from '@/screens/harness/ChatPane'
import { continueChat, continueForks } from '@/data/continue'
import { foldsIntoRun, threadReply, wakeLabel, wakeMessage } from '@/data/thread-messages'
import { ToolRun } from '@/components/ToolRun'
import { RefusedStart, TaskCall } from '@/components/TaskCalls'
import { ViaJarvis } from '@/components/JarvisCalls'
import { Jump, SentMessage } from '@/components/AgentSends'
import { openSender, sendOfItem, sendTool } from '@/data/sends'
import { linkOrchestrators, openJarvisCall, useJarvisLinks } from '@/data/jarvis'
import { callImages, linkTasks, refusalReason, retriedTask, taskCall, useTaskLinks } from '@/data/task-links'
import { NextStepBox, PlanCard } from '@/components/PlanCard'
import { SessionPlan } from '@/components/TodoPlanCard'
import { layTranscript } from '@/data/plan'
import { segments, toolState } from '@/data/tool-runs'
import { useAgentTranscript } from '@/data/graph'
import { useAgentName } from '@/data/inbox'
import { SHOWN_ITEMS, lastPromptIndex, rowKey } from '@/data/transcript'
import { clockTime, recentlyUpdated, providerLabel, relativeTime, sessionHash, useTranscript, type Provider } from '@/data/sessions'
import type { ItemPlace, SessionItem, ToolItem } from '../../../shared/sessions'
import type { ChatSummary } from '../../../shared/agent'
import { modelLabel } from '../../../shared/inbox'

export function Session({ provider, id, agent, inPlace = false }: { provider: Provider; id: string; agent?: string; inPlace?: boolean }) {
  const [limit, setLimit] = usePersistentState(`session.limit:${provider}:${id}${agent ? `:${agent}` : ''}`, SHOWN_ITEMS)
  const session = useTranscript(provider, id, agent ? 1 : limit)
  const sub = useAgentTranscript(provider, id, agent ?? '', limit)
  const { transcript, loaded } = agent ? sub : session
  const parent = agent ? session.transcript?.summary : undefined
  const [view, setView] = usePersistentState<SessionView>(sessionViewKey(provider, id), 'chat')
  const trajectory = view === 'trajectory' && !agent
  const harness = useHarnessChat(provider, agent || trajectory ? '' : id, !inPlace)
  const app = providerLabel(provider)
  const { ref, onScroll: rememberScroll, pinned } = useScrollMemory(`session:${provider}:${id}`, Boolean(transcript), true, true)
  const [finding, setFinding] = useState(false)
  useFindShortcut(useCallback(() => setFinding(true), []))
  const [findFirst, setFindFirst] = useState<string | null>(null)
  useEffect(() => {
    const q = takeFindOnOpen(provider, id)
    setFindFirst(q)
    if (q) setFinding(true)
  }, [provider, id])
  const quoteToHarness = async ({ text, index, clipped, cold, from }: QuoteDetail) => {
    const full = clipped && index !== undefined ? await window.neurath.sessions.item(provider, id, index, cold).catch(() => null) : null
    updatePersistent<string>(INBOX.quoteFrom, '', from ?? '')
    updatePersistent<string>(INBOX.quote, '', full?.kind === 'message' ? replyQuote(full.text) : text)
  }
  useQuoteTarget(ref, quoteToHarness)
  const shownItems = transcript?.items ?? []
  const lastPrompt = lastPromptIndex(shownItems)
  const shownRows = shownItems.map((item, i) => ({ item, key: String(item.index), execution: (transcript && recentlyUpdated(transcript.summary) && i > lastPrompt ? 'unknown' : 'idle') as Execution }))
  const { laid, nextStep } = layTranscript(shownRows, (r) => r.item, (r) => rowKey(r.item, `${provider}:${id}:${r.item.index}`))
  const segs = segments(laid, (e) => e.kind === 'row' && foldsIntoRun(e.row.item))
  const scrollKey = `session:${provider}:${id}`
  const startAt = useMemo(() => rememberedRow(scrollKey), [scrollKey])
  const drawn = useDrawnWindow(transcript && !trajectory ? `${provider}:${id}:${agent ?? ''}` : null, startAt, pinned)
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    rememberScroll(e)
    drawn.onScroll()
  }

  if (!loaded) return <div className="screen screen-session"><p className="convs-empty muted">Reading session…</p></div>
  if (!transcript)
    return (
      <div className="screen screen-session">
        <p className="convs-empty muted">
          {agent ? (
            <>
              No subagent <Mono>{agent}</Mono> in {app} session <Mono>{id}</Mono> on this machine.
            </>
          ) : (
            <>
              No {app} session with id <Mono>{id}</Mono> on this machine.
            </>
          )}
        </p>
      </div>
    )

  const { summary, items, omitted } = transcript
  const total = items.length + omitted

  return (
    <div className="screen screen-conversation screen-session">
      <div className="conv">
        <header className="conv-head drag">
          <a className="crumb no-drag" href="#/conversations">
            Conversations
          </a>
          <span className="crumb-sep">/</span>
          {agent && (
            <>
              <a className="crumb no-drag crumb-parent" href={sessionHash({ provider, id })}>
                {parent?.title ?? 'Session'}
              </a>
              <span className="crumb-sep">/</span>
            </>
          )}
          <span className="crumb-current">{summary.title}</span>
          {!agent && (
            <span className="view-tabs no-drag" role="tablist" aria-label="View">
              <button type="button" role="tab" aria-selected={!trajectory} className={`view-tab${trajectory ? '' : ' is-active'}`} onClick={() => setView('chat')}>
                Chat
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={trajectory}
                className={`view-tab${trajectory ? ' is-active' : ''}`}
                onClick={() => setView('trajectory')}
                disabled={provider !== 'claude-code'}
                title={provider === 'claude-code' ? 'Every model and tool call in order, with how long each took' : 'A trajectory is read from a Claude Code log; Codex logs don’t time their model calls'}
              >
                Trajectory
              </button>
            </span>
          )}
          <span className="conv-head-spacer" />
          <span title={`When ${app} last wrote this session’s log. Neurath only reads the log, so it can’t tell whether the session is running right now.`}>
            <Chip tone={recentlyUpdated(summary) ? 'info' : 'neutral'} dot={recentlyUpdated(summary)}>
              Updated {relativeTime(summary.updatedAt)}
            </Chip>
          </span>
        </header>

        {trajectory && <Trajectory provider={provider} id={id} />}
        {harness.here && harness.chat && !trajectory ? (
          <ChatPane key={harness.chat.id} chat={harness.chat.id} head={null} />
        ) : (
        <>
        {finding && !agent && !trajectory && <FindBar key={findFirst ?? ''} initialQuery={findFirst ?? undefined} source={{ provider, id }} scroller={ref} firstIndex={omitted} showFrom={(index) => setLimit(Math.max(limit, total - index + 20, index < omitted ? SHOWN_ITEMS + 1 : 0))} showAround={drawn.showAround} onClose={() => setFinding(false)} />}
        <div
          className="transcript"
          hidden={trajectory}
          ref={ref}
          data-quote
          onScroll={onScroll}
        >
          {omitted > 0 && drawn.atTop && <LoadEarlier omitted={omitted} onLoad={() => setLimit(limit + SHOWN_ITEMS)} />}
          <DrawnList list={drawn.list} segs={segs} render={(seg) => {
            const row = ({ item, execution }: (typeof shownRows)[number]) => (
              <div key={item.index} data-index={item.index} className="t-row">
                <Row memoryKey={rowKey(item, `${provider}:${id}:${item.index}`)} item={item} provider={provider} cwd={summary.cwd ?? undefined} execution={execution} session={{ provider, id }} />
              </div>
            )
            if (seg.kind === 'one') {
              if (seg.row.kind === 'row') return row(seg.row.row)
              const { plan } = seg.row
              const working = recentlyUpdated(summary) && seg.row === [...laid].reverse().find((e) => e.kind !== 'row')
              return <PlanCard key={`plan:${plan.key}`} plan={plan} memoryKey={plan.key} working={working} indexOf={(r) => r.item.index} renderRow={row} />
            }
            const run = seg.rows.flatMap((e) => (e.kind === 'row' ? [e.row] : []))
            const tools = run.map((r) => r.item as ToolItem & ItemPlace)
            return (
              <ToolRun
                key={`run:${tools[0].index}`}
                items={tools}
                states={run.map((r) => toolState(r.item as ToolItem, r.execution))}
                indices={tools.map((t) => t.index)}
                memoryKey={`${provider}:${id}:${tools[0].index}`}
                session={{ provider, id }}
              >
                {run.map(row)}
              </ToolRun>
            )
          }} />
          <SessionPlan items={items} />
          {nextStep && (
            <NextStepBox
              next={nextStep}
              onReply={!harness.chat && !agent && !summary.cloud && summary.cwd ? (label) => continueChat(summary, label) : undefined}
              forks={continueForks(summary)}
            />
          )}
          {items.length === 0 && <p className="muted">This session has no messages yet.</p>}
          <QuoteSelection container={ref} onQuote={quoteToHarness} label="Quote in Harness" />
        </div>
        <footer className="composer" hidden={trajectory}>
          {harness.chat ? (
            <div className="composer-lock">
              <Icon name="chat" size={14} />
              <span>
                {inPlace ? 'A Harness chat: open it in the Harness to write to it.' : harness.chat.archived ? 'This Harness chat is archived.' : harness.error ? `This is a Harness chat, but it can’t be opened: ${harness.error}` : 'Opening this chat in the Harness…'}
              </span>
              {!inPlace && (harness.chat.archived || harness.error) && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={harness.open}>
                  {harness.chat.archived ? 'Unarchive and continue' : 'Try again'}
                </button>
              )}
            </div>
          ) : !agent && !summary.cloud ? (
            <ContinueComposer session={summary} />
          ) : (
            <div className="composer-lock">
              <Icon name="lock" size={14} />
              <span>
                {agent
                  ? 'A subagent answers only to the chat that started it; message that chat instead.'
                  : summary.cloud
                    ? 'This session runs in the cloud. Neurath shows a copy, refreshed every minute, and never sends into it.'
                    : "Read-only. Neurath reads this session's log and never writes to it, resumes it or sends into it."}
              </span>
              {!agent && summary.cloud?.url && (
                <a className="btn btn-secondary btn-sm" href={summary.cloud.url} target="_blank" rel="noreferrer">
                  Open in Claude
                </a>
              )}
            </div>
          )}
        </footer>
        </>
        )}
      </div>
    </div>
  )
}
const cleanError =(e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

function useHarnessChat(provider: Provider, id: string, redirect = true) {
  const [chat, setChat] = useState<ChatSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [here, setHere] = useState(false)
  const open = useCallback(async () => {
    try {
      if (chat?.archived) {
        await window.neurath.agent.archiveChat(chat.id, false)
        setChat({ ...chat, archived: false })
      }
      await window.neurath.agent.openChat(chat?.id ?? id)
      requestOpenChat(chat?.id ?? id)
      window.location.replace('#/harness')
    } catch (e) {
      setError(cleanError(e as Error))
    }
  }, [chat, id])
  useEffect(() => {
    if (!window.neurath?.agent) return
    let alive = true
    setHere(false)
    window.neurath.agent.chats().then((chats) => {
      const found = chats.find((c) => (c.provider ?? 'claude-code') === provider && (c.transcriptId ?? c.id) === id)
      if (!alive || !found) return
      setChat(found)
      setHere(!!found.archived && redirect)
      if (found.archived || !redirect) return
      requestOpenChat(found.id)
      window.location.replace('#/harness')
    }, () => {})
    return () => {
      alive = false
    }
  }, [provider, id, redirect])
  return { chat, error, open, here }
}

export function LoadEarlier({ omitted, onLoad }: { omitted: number; onLoad: () => void }) {
  return (
    <div className="t-event t-load-earlier">
      <span className="t-event-line" />
      <button type="button" className="btn btn-ghost btn-sm" onClick={onLoad}>
        Load {Math.min(omitted, SHOWN_ITEMS)} earlier item{Math.min(omitted, SHOWN_ITEMS) === 1 ? '' : 's'} · {omitted.toLocaleString()} not shown
      </button>
      <span className="t-event-line" />
    </div>
  )
}

export function NotLoaded({ count, onLoad }: { count: number; onLoad: () => void }) {
  const next = Math.min(count, SHOWN_ITEMS)
  return (
    <div className="t-event t-load-earlier">
      <span className="t-event-line" />
      <button type="button" className="btn btn-ghost btn-sm" onClick={onLoad}>
        Load the next {next} item{next === 1 ? '' : 's'} · {count.toLocaleString()} not loaded before the latest
      </button>
      <span className="t-event-line" />
    </div>
  )
}

function EnvelopeLabel({ env, via, chat }: { env: Envelope; chat?: string; via?: { name: string; from?: { chat: string; call: string } } }) {
  const sender = useEnvelopeSender(env)
  const agent = sender?.agent
  const labelRef = useRef<HTMLDivElement>(null)
  const tint = useSenderGroupTint(sender?.id, chat)
  useLayoutEffect(() => {
    const msg = labelRef.current?.parentElement
    if (!msg || tint === null) return
    msg.style.setProperty('--group-tint', tint)
    msg.setAttribute('data-group-tint', '')
    return () => {
      msg.style.removeProperty('--group-tint')
      msg.removeAttribute('data-group-tint')
    }
  }, [tint])
  const about = env.about?.split(' · ').reverse().join(' · ')
  const name = agent?.name ?? env.from ?? 'its sender'
  const back = sender?.id ?? env.chat
  const link = via?.from
    ? { go: () => openJarvisCall(via.from!.chat, via.from!.call), title: `Open ${via.name}’s chat where it sent this` }
    : back
      ? { go: () => openSender(back, env.body), title: `Open ${name}’s chat where it sent this` }
      : null
  const who = (
    <>
      {about && <span className="t-env-about" title={about}>{about}</span>}
      <b className="t-env-name">{agent?.name ?? env.from}</b>
      {agent?.model && <span className="ag-model">({agent.model})</span>}
      {agent && <AgentAvatar agent={agent} size={20} jarvis={agent.name === 'Jarvis'} id={sender?.id} />}
    </>
  )
  return (
    <div ref={labelRef} className="t-msg-label small t-env-label" title={`${envelopeVerb(env)} ${agent?.name ?? env.from ?? 'an agent'}: an agent’s message, not one you typed`}>
      {link ? (
        <Jump go={link.go} title={link.title}>
          {who}
        </Jump>
      ) : (
        who
      )}
    </div>
  )
}

interface RowProps {
  item: SessionItem & Partial<ItemPlace>
  provider: Provider
  cwd?: string
  memoryKey?: string
  execution?: Execution
  session?: AttachmentSource
  agent?: string | null
  actions?: ReactNode
  actionsKey?: string
}

function sameRow(a: RowProps, b: RowProps): boolean {
  return (
    a.provider === b.provider &&
    a.cwd === b.cwd &&
    a.memoryKey === b.memoryKey &&
    a.execution === b.execution &&
    a.agent === b.agent &&
    a.session?.provider === b.session?.provider &&
    a.session?.id === b.session?.id &&
    (a.actionsKey !== undefined || b.actionsKey !== undefined ? a.actionsKey === b.actionsKey : a.actions === b.actions) &&
    sameItem(a.item, b.item)
  )
}

function sameItem(a: object, b: object): boolean {
  if (a === b) return true
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  for (const k of ka) {
    const x = (a as Record<string, unknown>)[k]
    const y = (b as Record<string, unknown>)[k]
    if (x === y) continue
    if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null || JSON.stringify(x) !== JSON.stringify(y)) return false
  }
  return true
}

export const Row = memo(function Row({ item, provider, cwd, memoryKey, execution = 'idle', session, agent, actions }: RowProps) {
  const phone = usePhoneLayout()
  const [full, setFull] = useState<SessionItem | null>(null)
  const fetched = useRef<SessionItem | null>(null)
  const [rawShown, setRawShown] = useState(false)
  const rawPre = useRef<HTMLPreElement | null>(null)
  const [fullError, setFullError] = useState<string | null>(null)
  const loadFull = async (): Promise<SessionItem> => {
    if (fetched.current) return fetched.current
    if (!item.clipped || item.index === undefined) return item
    if (!session) throw new Error('This item can’t be loaded in full here')
    const got = await window.neurath.sessions.item(session.provider, session.id, item.index, item.cold)
    if (!got) throw new Error('This item is no longer in the session log')
    fetched.current = got
    return got
  }
  const showFull = () =>
    loadFull().then(
      (got) => {
        setFull(got)
        setFullError(null)
      },
      (e: Error) => setFullError(e.message)
    )
  const reveal = useReveal(item.index)
  const taskLinks = useTaskLinks()
  const jarvisLinks = useJarvisLinks()
  const me = useAgentName(agent ?? session?.id)
  useEffect(() => {
    if (!reveal || !item.clipped || full) return
    const shown = item.kind === 'message' || item.kind === 'event' ? item.text.length : reveal.field === 'args' ? item.args.length : item.output.length
    if (reveal.end > shown) showFull()
  }, [reveal?.seq])
  const isReply = threadReply(item) !== null
  useEffect(() => {
    if (isReply && item.clipped && !full) showFull()
  }, [isReply])
  const isSend = item.kind === 'tool' && sendTool(item.name) !== null
  useEffect(() => {
    if (isSend && item.clipped && !full) showFull()
  }, [isSend])
  if (item.kind === 'event') {
    const line = (
      <div className="t-event">
        <span className="t-event-line" />
        <span className="t-event-text" title={item.text}>{item.text}</span>
        {item.time && <span className="t-event-time">· {clockTime(item.time)}</span>}
        <span className="t-event-line" />
      </div>
    )
    return item.goal || item.how ? <GoalEvent line={line} goal={item.goal} how={item.how} cwd={cwd} /> : line
  }
  const reply = threadReply(full ?? item)
  if (reply !== null)
    return (
      <div className="t-msg t-msg-claude t-msg-thread" data-from="Thread reply" data-sender={me?.name ?? providerLabel(provider)}>
        <div className="t-msg-label small">Sent to the project thread</div>
        <div className="t-msg-body">
          <MessageContent text={reply} cwd={cwd} />
        </div>
        <div className="t-msg-foot">
          <CopyButton icon getText={() => Promise.resolve(reply)} />
          <span className="t-time">{clockTime(item.time)}</span>
        </div>
      </div>
    )
  if (item.kind === 'tool') {
    const activity = (
      <ToolActivity
        item={{ ...((full as ToolItem | null) ?? item), cwd: item.cwd ?? cwd }}
        clipped={full ? undefined : item.clipped}
        loadFull={item.clipped ? () => loadFull().then((t) => t as ToolItem) : undefined}
        showFull={item.clipped ? () => showFull() : undefined}
        execution={execution}
        memoryKey={memoryKey}
        reveal={reveal && (reveal.field === 'output' || reveal.field === 'args') ? reveal : null}
        cost={!phone && session && item.index !== undefined ? <CallCostLine provider={session.provider} chat={session.id} indices={[item.index]} host=".t-tool-row" live={item.status === 'pending'} /> : undefined}
      />
    )
    const shown = (full as ToolItem | null) ?? item
    const send = sendOfItem(shown)
    if (send?.tool === 'start_task' && shown.status === 'error')
      return (
        <RefusedStart
          title={send.title}
          reason={refusalReason(shown.output)}
          retried={taskLinks ? retriedTask(taskLinks.tasks, send.title, shown.time) : null}
          memoryKey={memoryKey ?? `${item.time}:${item.name}`}
          revealSeq={reveal?.seq}
          call={activity}
        />
      )
    if (send)
      return (
        <SentMessage
          item={shown}
          send={send}
          from={agent ?? session?.id ?? null}
          images={callImages(shown)}
          cwd={cwd}
          memoryKey={memoryKey ?? `${item.time}:${item.name}`}
          revealSeq={reveal?.seq}
          call={activity}
        />
      )
    const call = taskLinks ? taskCall(item, taskLinks.tasks) : null; if (call) return <TaskCall kind={call.kind} task={call.task} images={callImages(shown)} memoryKey={memoryKey ?? `${item.time}:${item.name}`} revealSeq={reveal?.seq} call={activity} />
    return shown.images?.length ? <>{activity}<AttachmentImages attachments={shown.images} source={session} /></> : activity
  }
  const sent = full?.kind === 'message' ? (item.role === 'user' ? matchingPart(full.text, item.text) : full.text) : item.clipped ? closeFences(item.role === 'user' ? closeClipped(item.text) : item.text) : item.text
  const termCtx = item.role === 'user' ? splitTerminalContext(sent) : null
  const raw = termCtx ? termCtx.text : sent
  const wake = item.role === 'user' ? wakeMessage(raw) : null
  const env = item.role === 'user' && !wake ? envelope(raw) : null
  const who = item.role === 'user' ? ((wake && wake.from !== 'human') || env ? 'relay' : 'owner') : provider === 'codex' ? 'codex' : 'claude'
  const wrote = item.kind === 'message' && item.role === 'assistant' ? (item.command ? `${item.command} output` : modelLabel(item.model)) : null
  const speaker = item.role === 'assistant' && me ? (wrote ? { ...me, model: wrote } : me) : null
  const linked = wake ? wake.body : env ? env.body : item.role === 'assistant' && taskLinks ? linkTasks(raw, taskLinks.tasks) : raw
  const text = item.role === 'assistant' && jarvisLinks ? linkOrchestrators(linked, jarvisLinks) : linked
  const files = item.attachments?.filter((a) => a.kind !== 'image') ?? []
  const replied = item.role === 'user' && !wake && !env && !rawShown ? splitReply(text) : null
  const senderName = wake ? { human: 'Owner', agent: 'another session', system: 'the project' }[wake.from] : env ? (env.from ?? 'Neurath') : item.role === 'user' ? 'Owner' : (speaker?.name ?? providerLabel(provider))
  return (
    <div className={`t-msg t-msg-${who}${env ? ' t-msg-incoming' : ''}`} data-from={item.role === 'user' ? 'User' : providerLabel(provider)} data-sender={senderName} data-markdown={wake ? wake.body : env ? env.body : raw} data-clipped={item.clipped && !full ? 'true' : undefined} data-cold={item.cold ? 'true' : undefined} data-provider={session?.provider} data-chat={session?.id} data-origin={env ? (env.chat ?? undefined) : item.role === 'assistant' ? session?.id : undefined} data-at={item.time ?? undefined}>
      {wake && <div className="t-msg-label small">{wakeLabel(wake.from)}</div>}
      {who === 'owner' && (
        <div className="t-msg-label small t-env-label">
          <b className="t-env-name">Owner</b>
          <MyAvatar size={20} />
        </div>
      )}
      {speaker && (
        <div className="t-msg-label small t-env-label">
          {(agent ?? session?.id) ? (
            <ProfileLink id={(agent ?? session?.id)!} name={speaker.name} className="t-speaker-link">
              <AgentAvatar agent={speaker} size={20} jarvis={speaker.name === 'Jarvis'} />
              <b className="t-env-name ag-name">{speaker.name}</b>
              {speaker.model && <span className="ag-model">({speaker.model})</span>}
            </ProfileLink>
          ) : (
            <>
              <AgentAvatar agent={speaker} size={20} jarvis={speaker.name === 'Jarvis'} />
              <b className="t-env-name">{speaker.name}</b>
              {speaker.model && <span className="ag-model">({speaker.model})</span>}
            </>
          )}
        </div>
      )}
      {env && <EnvelopeLabel env={env} chat={agent ?? session?.id} via={item.kind === 'message' && item.via ? { name: item.via, from: item.viaFrom } : undefined} />}
      {!env && item.kind === 'message' && item.via && <ViaJarvis via={item.via} from={item.viaFrom} />}
      {item.attachments && <AttachmentImages attachments={item.attachments} source={session} />}
      {(text || item.clipped || files.length > 0) && <div className="t-msg-body">
        {rawShown ? <RawMessage markdown={who === 'owner' ? withoutInjected(raw) : raw} reply={item.role === 'assistant'} chat={agent ?? session?.id} getText={() => loadFull().then((m) => (m.kind === 'message' ? m.text : item.text))} preRef={rawPre} /> : replied ? (
          <>
            <QuoteBlock quote={replied.quote} cwd={cwd} />
            {replied.body && <MessageContent text={replied.body} cwd={cwd} />}
          </>
        ) : text && (execution === 'running' && item.index === undefined ? <SmoothMessage text={text} cwd={cwd} /> : <MessageContent text={text} cwd={cwd} />)}
        {item.clipped && !full && (
          <div className="t-clipped">
            <span>
              Showing the first {item.text.length.toLocaleString()} of {item.clipped.chars.toLocaleString()} characters. Copy and export include all of it.
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={showFull}>
              Show full message
            </button>
            {fullError && <span className="t-clipped-error">{fullError}</span>}
          </div>
        )}
        <AttachmentList attachments={files} source={session} />
      </div>}
      {session?.id && item.index !== undefined && !item.cold && <ReactionChips target={{ chat: session.id, index: item.index, notify: env ? (env.chat ?? undefined) : item.role === 'assistant' ? session.id : undefined, at: item.time ?? undefined }} />}
      <div className="t-msg-foot">
        {termCtx?.blocks.length ? <TerminalContextBlocks blocks={termCtx.blocks} /> : null}
        {item.recalled?.length ? <RecalledSessions recalled={item.recalled} chat={agent ?? session?.id} message={item.id} /> : null}
        {item.index !== undefined && (
          <button type="button" className={`btn btn-ghost btn-sm t-raw-toggle${rawShown ? ' is-on' : ''}`} aria-pressed={rawShown} title={rawShown ? 'Show the message formatted' : 'Show the message’s source: its Markdown, or as the receiving agent read it'} onClick={() => setRawShown(!rawShown)}>
            Raw
          </button>
        )}
        {who === 'owner' && (agent ?? session?.id) && item.kind === 'message' && <SentTimeline chat={(agent ?? session?.id)!} text={item.text} time={item.time} />}
        {actions ?? (
          <>
            <CopyButton
              icon
              getText={() =>
                rawShown && storedRawFormat() === 'sent' && rawPre.current
                  ? Promise.resolve(rawPre.current.textContent ?? '')
                  : loadFull().then((m) => (m.kind === 'message' ? m.text : item.text))
              }
            />
            {phone && <ShareButton getText={() => loadFull().then((m) => (m.kind === 'message' ? m.text : item.text))} />}
            <span className="t-time">{clockTime(item.time)}</span>
          </>
        )}
        {phone && <MessageActionsButton />}
        {!phone && session && item.index !== undefined && !item.cold && item.kind === 'message' && <MessageStatsLine provider={session.provider} chat={session.id} index={item.index} time={item.time} length={item.clipped?.chars ?? item.text.length} />}
      </div>
    </div>
  )
}, sameRow)
