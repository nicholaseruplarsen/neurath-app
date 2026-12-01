import { DictationNotice } from '@/components/Dictation'
import { modelLabel, resolveModel } from '../../../../shared/inbox'
import { useChatSwitch } from '@/data/chat-switch'
import { useDictation } from '@/data/dictation'
import { createLiveStore, LiveStoreContext, useLiveFeed, useLiveHandOff, useLiveShape } from '@/data/live-reply'
import { journalChatDrawn, journalChatShown, journalRender } from '@/data/journal'
import { useOutgoing } from '@/data/chat-outgoing'
import { useChatSend } from '@/data/chat-send'
import { archiveChat } from '@/data/archive-chat'
import { useMessageActs } from '@/data/message-acts'
import { ChatBar } from './ChatBar'
import { ComposerBar, StagedChips } from './ComposerBar'
import { ChatTopPanel } from './ChatTopPanel'
import { Mend } from '@/components/Mend'
import { useTasks } from '@/data/tasks'
import { TaskLinksContext, openTaskInPane, taskCall, toggleChatInPane, type Pane, type PickedTask, type TaskLinks } from '@/data/task-links'
import { Profiler, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type UIEvent } from 'react'
import { Icon } from '@/components/icons'
import { Mono } from '@/components/ui'
import { BackgroundCalls, RunningCallsProvider, WorkingSpark } from '@/components/RunningCalls'
import { glideToRow, rememberedRow, useScrollMemory } from '@/data/scroll'
import { planSig, segmentKey, useDrawnWindow } from '@/data/drawn'
import { usePersistentState } from '@/data/persist'
import { INBOX, adoptInbox, draftKeys } from '@/data/drafts'
import { useHoldChat } from '@/data/held-chats'
import { peekFocusRequest, takeFocusRequest } from '@/data/requests'
import { useChatRequests } from '@/data/chat-requests'
import { useFileDrop } from '@/data/file-drop'
import { newChatBlocked, useChats } from '@/data/chats'
import { CONTEXT_ITEMS_EVENT, type ContextItem } from '@/data/closed-cards'
import { ToolRun } from '@/components/ToolRun'
import { NextStepBox, PlanCard } from '@/components/PlanCard'
import { layTranscript, type Laid } from '@/data/plan'
import { outboxLabel } from '@/data/outbox'
import { foldsIntoRun } from '@/data/thread-messages'
import { runningAtTail, segments, toolState, type Segment } from '@/data/tool-runs'
import { LoadEarlier, NotLoaded, Row } from '@/screens/Session'
import { FindBar } from '@/components/FindBar'
import { SessionPlan } from '@/components/TodoPlanCard'
import { useFindShortcut } from '@/data/find'
import { FailedSummary, MessageFoot, QueuedItem } from '@/components/ChatQueue'
import { QuoteSelection } from '@/components/QuoteSelection'
import { clockTime } from '@/data/sessions'
import { quietState } from '@/data/quiet'
import { useTickWhen } from '@/data/chat-status'
import type { AgentView, ClaudeOptions } from '../../../../shared/agent'
import type { TicketView } from '../../../../shared/tickets'
import type { ItemPlace, SessionItem, ShownItem, ToolItem } from '../../../../shared/sessions'
import { useCommands } from '@/data/slash-menu'
import { ReplyChip } from '@/components/ReplyQuote'
import { setWindowTitle } from '@/data/window-title'
import { usePhoneLayout } from '@/data/phone'
import { DraftHas, MessageBox, RedrawnOnlyWhenSigChanges, SendingMessage } from './Composer'
import { DrawnSeg, HideKeyboardButton, LiveTextRow } from './ChatRows'
import { DrawnList } from '@/components/DrawnList'
import { chatRows, useFreshRows, useKeptRows, type ChatRow } from '@/data/chat-rows'
import { useStaging } from '@/data/staging'
import { useJumpToLatest } from '@/data/jump-to-latest'
import { currentCentre, useChatOptions } from '@/data/agent-view'
import { useChatWindow } from '@/data/chat-window'
import { OfflineNotice, PreviousChats, QuietNotice } from './ChatBits'
import { mineRows, useChatFilter } from '@/data/chat-filter'
import { ChatFilterToggle } from '@/components/ChatFilterToggle'
import { usePaneProfile } from '@/data/pane-profile'
import { queuedWait, waitedSince } from '@/data/queued-label'
import { AgentProfile } from '@/screens/AgentProfile'

export function ChatPane(props: Parameters<typeof ChatPaneBody>[0]) {
  return (
    <Mend region={`chat:${props.pane ?? 'harness'}`}>
      <ChatPaneBody {...props} />
    </Mend>
  )
}

function ChatPaneBody({ head, chat: fixed, onResize, reopen, board, pane = 'harness', empty, lead, onOpenTask, onArchived }: { onArchived?: () => void; onOpenTask?: (t: PickedTask) => void; head: ReactNode; lead?: ReactNode; chat?: string; onResize?: (e: ReactPointerEvent) => void; reopen?: () => Promise<unknown>; board?: boolean; pane?: Pane; empty?: ReactNode }) {
  const { view, setStatus, reload, offline, clearView, reach, loadNext, loadEarlier } = useChatWindow(fixed)
  const [findingWith, setFindingWith] = useState<string | false>(false)
  const finding = findingWith !== false
  const setFinding = (on: boolean) => setFindingWith(on ? '' : false)
  const [exported, setExported] = useState<string | null>(null)
  const status = view?.status
  const provider = status?.provider ?? 'claude-code'
  const transcriptId = status?.transcriptId ?? status?.sessionId
  const chat = status ? (status.sessionId ?? 'new') : null
  const [codexOptions, setCodexOptions] = useChatOptions<{ models: { id: string; name: string }[]; model: string }>(provider === 'codex' && chat ? chat : null, 'agent.codexOptions')
  const [claudeOptions, setClaudeOptions] = useChatOptions<ClaudeOptions>(provider !== 'codex' && chat && chat !== 'new' ? chat : null, 'agent.claudeOptions')
  const agentName = provider === 'codex' ? 'Codex' : /^gemini-/.test(claudeOptions?.model ?? '') ? 'Gemini Neon' : /^gpt-/.test(claudeOptions?.model ?? '') ? 'Codex' : 'Claude Code'
  useHoldChat(fixed ?? chat)
  const keys = draftKeys(chat ?? 'loading')
  const dictation = useDictation(keys.text)
  const phone = usePhoneLayout()
  const staging = useStaging(keys.attachments)
  const [inbox] = usePersistentState(INBOX.text, '')
  const [inboxQuote] = usePersistentState(INBOX.quote, '')
  useLayoutEffect(() => {
    if (chat && !fixed) adoptInbox(chat)
  }, [chat, inbox, inboxQuote])
  const [error, setError] = useState<string | null>(null)
  const [listing, setListing] = useState(false)
  const [listed, setChats, reloadChats] = useChats(
    `${status?.sessionId}:${view?.omitted ?? 0}:${view?.items.length ?? 0}:${status?.queued.length}:${status?.failed.length}:${status?.running}`,
    listing || !!status?.busyIn,
    listing ? undefined : (c) => [c.id, c.title, c.archived, !fixed && status?.sessionId ? '' : c.active, c.empty, c.provider]
  )
  const shownId = status?.sessionId
  const chats = useMemo(() => (fixed || !listed ? listed : listed.map((c) => (c.active === (c.id === shownId) ? c : { ...c, active: c.id === shownId }))), [listed, shownId, fixed])
  const activeChat = chats?.find((c) => (fixed ? c.id === fixed : c.active))
  const archived = !!activeChat?.archived
  const shownChatId = fixed ?? activeChat?.id ?? null
  const unarchive = () => (shownChatId ? window.neurath.agent.archiveChat(shownChatId, false).then(reloadChats) : Promise.resolve())
  const bringBack = reopen ?? (archived ? unarchive : undefined)
  const paneRef = useRef<HTMLElement>(null)
  const [paneProfile, setPaneProfile] = usePaneProfile(paneRef)
  useFindShortcut(
    useCallback((q?: string) => {
      const bar = paneRef.current?.querySelector<HTMLInputElement>('.find-bar input')
      bar?.focus()
      bar?.select()
      setFindingWith((was) => q ?? (was === false ? '' : was))
    }, []),
    paneRef
  )
  const archivedRef = useRef<string | null>(null)
  archivedRef.current = archived ? shownChatId : null
  useEffect(() => {
    const el = paneRef.current
    if (!el) return
    const add = (e: Event) => {
      const id = archivedRef.current
      if (id) (e as CustomEvent<{ items: ContextItem[] }>).detail.items.push({ label: 'Unarchive', key: 'u', run: () => window.neurath.agent.archiveChat(id, false).then(reloadChats) })
    }
    el.addEventListener(CONTEXT_ITEMS_EVENT, add)
    return () => el.removeEventListener(CONTEXT_ITEMS_EVENT, add)
  }, [])
  useEffect(() => {
    if (fixed) return
    setWindowTitle('Harness', activeChat?.title)
  }, [activeChat?.title])
  const { ref, onScroll: rememberScroll, pinned } = useScrollMemory(`${fixed ? 'float' : 'harness'}:${status?.sessionId ?? 'new'}`, Boolean(view), true, true)
  const items = view?.items ?? []
  const shownSession = view ? (status?.sessionId ?? 'new') : null
  useLayoutEffect(() => {
    const el = ref.current
    if (!shownSession || !el) return
    journalChatShown(shownSession, items.length, el.scrollHeight - el.scrollTop - el.clientHeight < 80)
    return journalChatDrawn(shownSession)
  }, [shownSession])
  const openTaskRef = useRef(onOpenTask)
  openTaskRef.current = onOpenTask
  const coordinatorTasks = useTasks(status?.role === 'coordinator' ? (status.sessionId ?? null) : null).value
  const taskLinks = useMemo<TaskLinks | null>(
    () => (coordinatorTasks?.length ? { tasks: coordinatorTasks, open: (t) => (openTaskRef.current ? openTaskRef.current({ id: t.id, title: t.title, cwd: t.cwd }) : openTaskInPane(t, !!fixed && !board, pane)) } : null),
    [coordinatorTasks, fixed, board, pane]
  )
  const hasHistory = items.length > 0 || (view?.omitted ?? 0) > 0
  const liveStore = useMemo(createLiveStore, [])
  useLiveFeed(liveStore, status?.running === true, reload, () => fixed ?? currentCentre(), fixed)
  const lastOf = (role: 'user' | 'assistant') => [...items].reverse().find((i) => i.kind === 'message' && i.role === role)
  const lastReply = lastOf('assistant')
  const lastReplyText = lastReply?.kind === 'message' ? lastReply.text.trim() : null
  const caughtUp = (t: string) => t.trim() === lastReplyText
  const streamedInto = (t: string) => !!t.trim() && !!lastReplyText?.startsWith(t.trim())
  useLiveHandOff(liveStore, status?.running === true, view?.items, streamedInto)
  const { reply: liveReply, text: live } = useLiveShape(liveStore, caughtUp)
  const lastTime = [...items].reverse().find((i) => i.time)?.time
  const writtenRecently = !!lastTime && Date.now() - Date.parse(lastTime) < 10 * 60_000
  const scrollKey = `${fixed ? 'float' : 'harness'}:${status?.sessionId ?? 'new'}`
  const startAt = useMemo(() => rememberedRow(scrollKey), [scrollKey])
  const drawn = useDrawnWindow(shownSession, startAt, pinned)
  const allRows = useKeptRows(status?.sessionId ?? null, chatRows(items, status?.sessionId ?? null, liveReply, live, status?.running === true))
  const mineOnly = mineRows(allRows)
  const indicesOf = (rs: ChatRow[]) => new Set(rs.flatMap((r) => (r.item.index === undefined ? [] : [r.item.index])))
  const filterChat = fixed ?? status?.sessionId ?? null
  const filter = useChatFilter(filterChat, ref, drawn, pinned, (m) => indicesOf(m === 'mine' ? mineOnly : allRows))
  const rows = filter.mode === 'mine' ? mineOnly : allRows
  const { laid, nextStep: shownNext } = layTranscript(rows, (r) => r.item, (r) => r.memoryKey ?? r.key)
  const nextStep = filter.mode === 'mine' ? layTranscript(allRows, (r) => r.item, (r) => r.memoryKey ?? r.key).nextStep : shownNext
  const segs = segments(laid, (e) => e.kind === 'row' && foldsIntoRun(e.row.item) && !(taskLinks && taskCall(e.row.item, taskLinks.tasks)))
  const filterToggle = <ChatFilterToggle chat={filterChat} mode={filter.mode} onChange={filter.setMode} disabled={filterChat ? null : 'Send a first message to start this chat'} />
  const fresh = useFreshRows(view ? allRows : null, status?.sessionId ?? null, () => liveStore.get()?.text ?? null)
  const latest = useJumpToLatest(ref, pinned, `${allRows.length}:${live ? 1 : 0}:${status?.queued.length ?? 0}:${status?.failed.length ?? 0}`)
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    rememberScroll(e)
    latest.onScroll()
    drawn.onScroll()
  }
  const stalled = useTickWhen(!!status?.running, (now) => !!quietState(status, now)?.notice)
  const archiveRef = useRef<() => Promise<void>>(async () => undefined)
  const out = useOutgoing({ chat, view, rows: allRows as { key: string; item: ShownItem }[], scroller: ref, pinned, bringBack, setStatus, setError })
  const { sending, commandRunning, queuedLabel, seenAt, outgoingHere, outgoingQueued, outgoingLabel, outgoingOutbox, outboxShown, takesOver, loggedAlready, landed, submitting, withSentImages } = out
  const compose = useChatSend({ chat, keys, staging, dictationBusy: dictation.busy, out, view, reload, setStatus, setError, scroller: ref, archive: () => archiveRef.current() })
  const { composer, sendable, send, reply, quote, recall, editFailed, replyTo, replyFrom, quoteSent } = compose
  const asking = nextStep && status && !status.running && !status.queued.length && !status.failed.length && !sending && !outgoingHere ? nextStep : null
  const footFor = (m: SessionItem & Partial<ItemPlace>) => {
    const { latestAsk, rewind, fork, retracted, actionsKey, getText } = footState(m)
    const actions = (
      <>
        {retracted && <span className="msg-retracted small">Retracted · {agentName} was told to ignore it</span>}
        <MessageFoot time={m.time} agent={agentName} latest={latestAsk} getText={getText} rewind={rewind} fork={fork} />
      </>
    )
    return { actions, actionsKey }
  }
  const attachmentsEmpty = !staging.staged.length && !staging.pending.length
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.files]
    if (!files.length) return
    staging.add(files)
    const pasted = e.clipboardData.getData('text/plain')
    const names = new Set(files.map((f) => f.name))
    if (!pasted || pasted.split(/\r?\n/).every((line) => !line || names.has(line.split('/').pop() ?? line))) e.preventDefault()
  }
  const { dragging, drop } = useFileDrop(chat !== null, staging.add)
  const models = useCommands(provider !== 'codex')?.models ?? []
  const nameOf = (id: string | null | undefined) => (id ? (models.find((m) => m.id === resolveModel(id.replace(/\[1m\]$/, '')))?.name ?? modelLabel(id)) : null)
  const lastModel = nameOf(view?.usage.model)
  const nextModel = nameOf(claudeOptions?.model || claudeOptions?.fallback) ?? lastModel
  const modelReason = !chat || chat === 'new' ? 'Send a first message to start this chat' : !claudeOptions ? 'Loading this chat’s model' : !claudeOptions.managed ? 'This session runs outside Neurath, so its model can’t be changed here' : !models.length ? 'Loading Claude Code’s models' : null
  const stop = () =>
    window.neurath.call<AgentView['status']>('agent.stop', fixed ?? currentCentre()).then(
      (s) => {
        setError(null)
        setStatus(s)
      },
      (e: Error) => setError(e.message)
    )
  const { newChat, openChat, failed } = useChatSwitch({ fixed, status, provider, clearView, setStatus, reloadChats, setError, setListing, onSwitch: () => (setExported(null), setFinding(false)) })
  archiveRef.current = async () => {
    const id = fixed ?? status?.sessionId
    if (!id) return
    if (!fixed) {
      const next = chats?.find((c) => !c.archived && c.id !== id)
      await (next ? openChat(next.id) : newChat())
    }
    await archiveChat(id)
    reloadChats()
    onArchived?.()
  }
  const { retraction, footState } = useMessageActs({ view, agentName, fixed, setStatus, intoDraft: compose.intoDraft, reload, openChat })
  const newBlocked = newChatBlocked(status, activeChat)
  useChatRequests({ fixed, status, chats, newBlocked, newChat, openChat, setError })
  const [, setFocusAsked] = useState(0)
  useEffect(() => {
    const on = () => setFocusAsked((n) => n + 1)
    window.addEventListener('neurath:focus-row', on)
    return () => window.removeEventListener('neurath:focus-row', on)
  }, [])
  useEffect(() => {
    const want = peekFocusRequest(status?.sessionId ?? undefined)
    if (!want || !view || ref.current?.querySelector(`[data-index="${want.index}"]`)) return
    if (want.index >= view.omitted && filter.reveal(want.index)) return
    if (want.index >= view.omitted && drawn.showAround(want.index)) return
    reach(want.index, want.total)
  })
  useEffect(() => {
    const row = (i: number) => ref.current?.querySelector<HTMLElement>(`[data-index="${i}"]`) ?? null
    const index = takeFocusRequest(status?.sessionId ?? undefined, (i) => !!row(i))
    const el = index === null ? null : row(index)
    const box = ref.current
    if (!el || !box) return
    pinned.current = false
    glideToRow(box, index!, () => {
      const now = row(index!) ?? el
      now.classList.remove('is-focused')
      void now.offsetWidth
      now.classList.add('is-focused')
    })
  })
  const openTicket = useCallback((t: TicketView) => {
    if (t.chat) toggleChatInPane({ id: t.chat, title: t.chatTitle ?? t.title, cwd: t.cwd ?? '' }, pane)
  }, [pane])
  const busyChat = status?.busyIn ? chats?.find((c) => c.id === status.busyIn) : undefined
  const lastPlan = [...laid].reverse().find((e) => e.kind !== 'row')
  const tailRunning = runningAtTail(laid, (e) => (e.kind === 'row' && e.row.item.kind === 'tool' ? toolState(e.row.item as ToolItem, e.row.execution ?? 'idle') : null))
  const planWorking = (e: unknown) => (status?.running === true || writtenRecently) && e === lastPlan
  const paneSig = `${provider}|${status?.cwd}|${status?.sessionId}|${transcriptId}|${agentName}`
  const rowSig = (r: ChatRow) => {
    const i = r.item.index
    const foot = !r.live && r.item.kind === 'message' && r.item.role === 'user' ? footState(r.item).actionsKey : ''
    return `${i !== undefined && retraction.notes.has(i) ? 'n' : ''}${i !== undefined && retraction.retracted.has(i) ? 'r' : ''}:${landed.get(r.key) ?? ''}:${landed.has(r.key) ? 'l' : fresh.has(r.key) ? 'f' : ''}:${foot}`
  }
  const segSig = (seg: Segment<Laid<ChatRow>>) => {
    const own = seg.kind === 'one' ? (seg.row.kind === 'row' ? [seg.row.row] : seg.row.plan.steps.flatMap((s) => s.rows)) : seg.rows.flatMap((e) => (e.kind === 'row' ? [e.row] : []))
    return `${paneSig}#${seg.kind === 'one' && seg.row.kind === 'plan' ? `${planWorking(seg.row)}${planSig(seg)}` : ''}#${own.map(rowSig).join(';')}`
  }
  const renderSeg = (seg: Segment<Laid<ChatRow>>) => {
    const row = (r: ChatRow) =>
      r.item.kind === 'event' && r.item.gap ? (
        <div key={r.key} className="hxl-row">
          <NotLoaded count={r.item.gap.to - r.item.gap.from} onLoad={loadNext} />
        </div>
      ) : r.item.index !== undefined && retraction.notes.has(r.item.index) ? (
        <div key={r.key} data-index={r.item.index} className="hxl-row">
          <div className="t-event hxl-retract-note">
            <span className="t-event-line" />
            <span>You retracted a message{r.item.time ? ` · ${clockTime(r.item.time)}` : ''} · {agentName} was told to ignore it; what it already did stays done</span>
            <span className="t-event-line" />
          </div>
        </div>
      ) : (
        <div key={r.key} data-retracted={r.item.index !== undefined && retraction.retracted.has(r.item.index) ? true : undefined} data-index={r.item.index} data-was={landed.get(r.key)} className={`${r.live ? 'hxl-live' : 'hxl-row'}${landed.has(r.key) ? ' is-landed' : fresh.has(r.key) ? ' is-new' : ''}`} aria-live={r.live ? 'polite' : undefined}>
          {r.key === 'live-text' ? (
            <LiveTextRow provider={provider} cwd={status?.cwd} execution={r.execution} session={status?.sessionId ? { provider, id: transcriptId! } : undefined} agent={status?.sessionId} />
          ) : (
            <Row
              memoryKey={r.memoryKey}
              item={r.item}
              provider={provider}
              cwd={status?.cwd}
              execution={r.execution}
              session={status?.sessionId ? { provider, id: transcriptId! } : undefined}
              agent={status?.sessionId}
              {...(!r.live && r.item.kind === 'message' && r.item.role === 'user' ? footFor(r.item) : {})}
            />
          )}
        </div>
      )
    if (seg.kind === 'one') {
      if (seg.row.kind === 'row') return row(seg.row.row)
      const { plan } = seg.row
      return <PlanCard plan={plan} memoryKey={plan.key} working={planWorking(seg.row)} indexOf={(r) => r.item.index} renderRow={row} />
    }
    const run = seg.rows.flatMap((e) => (e.kind === 'row' ? [e.row] : []))
    const first = run[0]
    return (
      <ToolRun
        items={run.map((r) => r.item as ToolItem)}
        states={run.map((r) => toolState(r.item as ToolItem, r.execution ?? 'idle'))}
        indices={run.map((r) => r.item.index).filter((i): i is number => i !== undefined)}
        memoryKey={first.memoryKey ?? first.key}
        session={status?.sessionId ? { provider, id: transcriptId! } : undefined}
      >
        {run.map(row)}
      </ToolRun>
    )
  }

  const latestActs = useRef({ send, recall, onPaste, add: staging.add })
  latestActs.current = { send, recall, onPaste, add: staging.add }
  const composerActs = useMemo(
    () => ({
      send: () => latestActs.current.send(),
      recall: () => latestActs.current.recall(),
      onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => latestActs.current.onPaste(e),
      add: (files: File[]) => latestActs.current.add(files)
    }),
    []
  )
  const composerSig = JSON.stringify([
    pane, keys.text, chat, provider, agentName, !!status, status?.running, status?.busyIn, status?.queued.length, !!reopen, archived, replyTo, replyFrom, quoteSent,
    staging.staged.map((a) => a.key), staging.pending, staging.checking, phone, view ? view.usage : null, codexOptions, claudeOptions, models.map((m) => m.id), modelReason, nextModel, lastModel, submitting, dictation.phase
  ])
  const state = !status ? 'loading' : status.running ? 'working' : 'idle'
  return (
    <LiveStoreContext.Provider value={liveStore}>
    <TaskLinksContext.Provider value={taskLinks}>
    <RunningCallsProvider provider={provider} id={transcriptId} on={!!status?.running && status.processAlive !== false}>
    <section ref={paneRef} className="hxl-chat" data-find-pane data-chat={chat && chat !== 'new' ? chat : undefined} data-filter-chat={filterChat ?? undefined} data-filter={filter.mode} data-state={state} data-dragging={dragging || undefined} {...drop}>
      {dragging && (
        <div className="hxl-drop" aria-hidden>
          <Icon name="paperclip" size={18} /> Drop files to attach them
        </div>
      )}
      {onResize && <div className="hxl-resize" role="separator" aria-orientation="vertical" aria-label="Resize the chat" onPointerDown={onResize} />}
      {(!fixed || board) && activeChat && (
        <ChatTopPanel chat={activeChat.id} own={status?.role === 'coordinator' ? status.sessionId : null} pane={pane} onOpenTicket={openTicket} />
      )}
      <Profiler id={`chatbar:${pane}`} onRender={journalRender}>
      <ChatBar
        fixed={!!fixed}
        status={status}
        head={head}
        lead={lead}
        archived={archived}
        unarchive={() => void unarchive().catch((e: Error) => setError(e.message))}
        stop={stop}
        filterToggle={filterToggle}
        active={activeChat}
        hasHistory={hasHistory}
        listing={listing}
        setListing={setListing}
        chats={chats}
        setChats={setChats}
        openChat={openChat}
        newChat={() => void newChat()}
        newBlocked={newBlocked}
        agentName={agentName}
      />
      </Profiler>
      {status?.busyIn && (
        <div className="hxl-note small" role="status">
          {busyChat?.provider === 'codex' ? 'Codex' : 'Claude Code'} is working on a message in {busyChat ? `“${busyChat.title}”` : 'another chat'}; messages here run once it finishes.
        </div>
      )}

      {offline && <OfflineNotice offline={offline} />}
      {finding && status?.sessionId && view && hasHistory && (
        <FindBar
          key={findingWith || ''}
          initialQuery={findingWith || undefined}
          source={{ provider, id: transcriptId! }}
          scroller={ref}
          firstIndex={view.omitted}
          showFrom={(index) => reach(index, undefined, 20)}
          showAround={(i) => filter.reveal(i) || drawn.showAround(i)}
          onClose={() => setFinding(false)}
        />
      )}
      {exported && (
        <div className="hxl-note small" role="status">
          {exported}
        </div>
      )}
      <Profiler id={`transcript:${pane}`} onRender={journalRender}>
      <div className="hxl-transcript-wrap">
      <QuoteSelection container={ref} onQuote={quote} />
      <div
        className="transcript hxl-transcript"
        ref={ref}
        data-quote
        onScroll={onScroll}
      >
        {view && items.length === 0 && !status?.queued.length && !status?.running && !status?.failed.length && !outgoingHere && (
          <div className="hxl-chat-empty">
            {fixed ? (empty ?? <p className="muted small">No messages yet.</p>) : <>
            <p>Ask the session to change this app. It works in its own worktree, opens a PR, merges it when CI is green, and this window picks it up from main.</p>
            <p className="muted small">
              It keeps working when the app reloads or closes. Permission mode: <Mono>{status?.permissionMode}</Mono>.
            </p>
            <PreviousChats chats={chats} onOpen={(id) => void openChat(id)} onAll={() => setListing(true)} />
            </>}
          </div>
        )}
        {view && filter.mode === 'mine' && items.length > 0 && rows.length === 0 && (
          <div className="hxl-chat-empty">
            <p className="muted small">None of your own messages {view.omitted > 0 ? 'in the part loaded so far' : 'in this chat'}; agents and Neurath wrote everything here.</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => filter.setMode('all')}>Show all</button>
          </div>
        )}
        {view && view.omitted > 0 && drawn.atTop && <LoadEarlier omitted={view.omitted} onLoad={loadEarlier} />}
        <DrawnList list={drawn.list} segs={segs} render={(seg) => <DrawnSeg key={segmentKey(seg)} seg={seg} sig={segSig(seg)} render={renderSeg} />} />
        {asking && <NextStepBox next={asking} onReply={reply} blocked={submitting === chat ? 'Sending…' : null} />}
        {sending && <SendingMessage message={sending} label="Sent" chat={chat} />}
        {commandRunning && <SendingMessage message={commandRunning} label="Delivered" />}
        {status &&!status.running && !status.queued.length && !outgoingHere && status.lastRun?.outcome === 'stopped' && !status.failed.some((f) => f.id === status.lastRun?.id) && (
          <div className="t-event hxl-stopped">
            <span className="t-event-line" />
            <span>You stopped this reply · {clockTime(status.lastRun.at)} · what it did before stopping is above</span>
            <span className="t-event-line" />
          </div>
        )}
        {!!status?.failed.length && (
          <DraftHas key={`failed:${status.sessionId}`} draftKey={keys.text}>
            {(hasDraft) => <FailedSummary failed={status.failed} canEdit={!hasDraft && attachmentsEmpty} onEdit={editFailed} onStatus={setStatus} />}
          </DraftHas>
        )}
        {status?.queued.map((q, i) => {
          if (loggedAlready(q)) return null
          const label = q.handed ? (stalled ? 'Handed over · goes in when its current command ends' : 'Queued for its next step') : stalled && status.running ? 'Queued · goes in when this reply ends' : queuedLabel(i)
          const wait = q.handed || (stalled && status.running) ? undefined : queuedWait(q, i, status, activeChat?.named ? activeChat.title : null, activeChat?.host, waitedSince(q, seenAt(q.id)))
          if (q === outgoingQueued) outgoingLabel.current = label
          return <QueuedItem
            key={q.id} chat={chat}
            message={withSentImages(q)}
            label={label}
            wait={wait}
            editable={!q.handed}
            stalled={stalled}
            interrupt={q.handed && status.running ? stop : undefined}
            sendNow={
              status.running
                ? { blocked: null }
                : status.busyIn
                  ? { blocked: `${busyChat?.provider === 'codex' ? 'Codex' : 'Claude Code'} is working on a message in another chat; this one runs as soon as that finishes` }
                  : undefined
            }
            appear={!takesOver(q)}
            onStatus={setStatus}
          />
        })}
        {outgoingHere && <SendingMessage message={outgoingHere} chat={chat} nonce={outgoingHere.nonce} label={outgoingOutbox ? outboxLabel(outgoingOutbox) : outgoingLabel.current} />}
        {outboxShown.map((x) => (
          <SendingMessage key={x.nonce} chat={chat} nonce={x.nonce} message={{ text: x.text, attachments: [] }} label={outboxLabel(x)} />
        ))}
        <SessionPlan items={items} running={status?.running} />
        {(status?.running || view) && (
          <div className={status?.running && !tailRunning ? undefined : 'hxl-spark-held'} style={{ minHeight: 22 }} aria-hidden={!status?.running || tailRunning}>
            <WorkingSpark size={22} label={status?.running ? 'Claude is working on this reply' : ''} />
          </div>
        )}
        <BackgroundCalls />
      </div>
      {(latest.away || !drawn.tail) && (
        <button type="button" className="btn btn-secondary btn-sm hxl-jump" onClick={() => {
          drawn.toLatest()
          latest.jump(!drawn.tail)
        }}>
          <Icon name="chevronDown" size={13} /> {latest.fresh ? 'New activity below' : 'Jump to latest'}
        </button>
      )}
      {phone && <HideKeyboardButton box={composer} />}
      </div>
      </Profiler>

      {status?.running && status.processAlive === false && (
        <div className="hxl-quiet small" role="status">
          {agentName}’s process has exited; Neurath is recording how the turn ended.
        </div>
      )}
      {status?.running && <QuietNotice status={status} provider={provider} id={transcriptId} ctx={{ agent: agentName, tools: liveReply?.tools }} />}
      {(error || (status?.error && !status.failed.length)) && (
        <div className="hxl-chat-error small" role="alert">
          {error ?? status?.error}
        </div>
      )}
      <DictationNotice dictation={dictation} />
      <RedrawnOnlyWhenSigChanges sig={composerSig}>
      <Profiler id={`composer:${pane}`} onRender={journalRender}>
      <div className="hxl-composer">
        <Mend region={`composer:${pane}`}>
        <MessageBox
          draftKey={keys.text}
          box={composer}
          chat={chat}
          slashCommands={provider !== 'codex'}
          busy={dictation.busy}
          send={composerActs.send}
          recall={composerActs.recall}
          onEscape={() => {
            if (!replyTo && (!status?.running || composer.current?.value)) return false
            if (replyTo) compose.clearQuote()
            else void stop()
            return true
          }}
          label={`Message ${agentName}`}
          placeholder={!status ? 'Loading the chat…' : reopen ? 'Task closed · sending reopens its chat…' : archived ? 'Archived · sending unarchives it…' : status.running || status.busyIn ? 'Queue another message…' : `Message ${agentName}…`}
          disabled={!status}
          onPaste={composerActs.onPaste}
        >
        <ReplyChip quote={replyTo} from={replyFrom} sent={quoteSent && !replyTo} onRemove={() => { compose.clearQuote(); composer.current?.focus() }} />
        <StagedChips staging={staging} />
        </MessageBox>
        </Mend>
        <ComposerBar
          chat={chat}
          status={status}
          view={view}
          provider={provider}
          phone={phone}
          codexOptions={codexOptions}
          setCodexOptions={setCodexOptions}
          claudeOptions={claudeOptions}
          setClaudeOptions={setClaudeOptions}
          models={models}
          nameOf={nameOf}
          modelReason={modelReason}
          nextModel={nextModel}
          lastModel={lastModel}
          failed={failed}
          dictation={dictation}
          submitting={submitting}
          checking={staging.checking}
          draftKey={keys.text}
          sendable={sendable}
          send={composerActs.send}
          add={composerActs.add} stop={stop}
        />
      </div>
      </Profiler>
      </RedrawnOnlyWhenSigChanges>
      {paneProfile && (
        <div className="hxl-pane-profile">
          <AgentProfile key={paneProfile} id={paneProfile} onClose={() => setPaneProfile(null)} />
        </div>
      )}
    </section>
    </RunningCallsProvider>
    </TaskLinksContext.Provider>
    </LiveStoreContext.Provider>
  )
}

