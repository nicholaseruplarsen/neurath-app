import { Row } from '@/screens/Session'
import { ChatPicker } from '@/components/FloatingChatParts'
import { NewAgentPicker } from '@/components/NewAgentPicker'
import '@/styles/floating-chat.css'
import { ToolRun } from '@/components/ToolRun'
import { PlanCard } from '@/components/PlanCard'
import { SessionPlan } from '@/components/TodoPlanCard'
import { Icon } from '@/components/icons'
import { ChatTitle } from '@/components/ChatTitle'
import { ClaudeMark } from '@/components/ui'
import { BackgroundCalls, RunningCallsProvider, WorkingSpark } from '@/components/RunningCalls'
import { layTranscript } from '@/data/plan'
import { foldsIntoRun } from '@/data/thread-messages'
import { segments, toolState, type Execution } from '@/data/tool-runs'
import { lastPromptIndex, rowKey } from '@/data/transcript'
import { chatStatus, useSessionPanel } from '@/data/chat-status'
import { useScrollMemory } from '@/data/scroll'
import { usePolledPick } from '@/data/polled'
import { loadChats } from '@/data/chats'
import { managedChat, openFloatingChat } from '@/data/floating-chat'
import { ChatPane } from '@/screens/harness/ChatPane'
import { BoatMark } from '@/components/ui'
import { useContext, useRef, useState, type ReactNode, type UIEvent } from 'react'
import { HeadTabs, HeadTabsContext } from '@/components/ChatTabs'
import { showsHeadTabs } from '@/data/chat-tabs'
import { useDrawnWindow } from '@/data/drawn'
import { DrawnList } from '@/components/DrawnList'
import { chatDragProps } from '@/data/chat-groups'
import { AgentAvatar } from '@/components/AgentAvatar'
import { useAgentName, useInbox } from '@/data/inbox'
import { ContextMenu } from '@/components/ContextMenu'
import { agentMenu } from '@/data/agent-menu'
import { archiveChat } from '@/data/archive-chat'
import { openProfile } from '@/data/agent-profile'
import type { MenuItem } from '@/data/menu'
import type { ItemPlace, Provider, SessionTranscript, ToolItem } from '../../../shared/sessions'

import { CHATS_POLL_MS } from '@/data/poll-plan'

type Collapse = { collapsed: boolean; toggle: () => void }

function CollapseToggle({ collapsed, toggle }: Collapse) {
  return (
    <button
      type="button"
      className={`icon-btn hxl-panel-collapse${collapsed ? ' is-collapsed' : ''}`}
      aria-expanded={!collapsed}
      aria-label={collapsed ? 'Lower the chat to its earlier height' : 'Raise the chat to fill the pane'}
      title={collapsed ? 'Lower the chat back to its remembered height, showing the sessions above' : 'Slide the chat up to the toolbar, hiding the sessions above'}
      data-action="local"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={toggle}
    >
      <Icon name="chevronDown" size={13} />
    </button>
  )
}

export function SessionPanel({ provider, id, title, box, cwd, onClose, onOpenChat, openError, closeTitle, dragPane, menuExtra, collapse, onSwitch, onSplit }: { onSwitch?: (id: string) => void; onSplit?: (id: string) => void; collapse?: Collapse; menuExtra?: MenuItem[]; provider: Provider; id: string; title: string; box?: string; cwd?: string; onClose: () => void; onOpenChat: () => void; openError: string | null; closeTitle?: string; dragPane?: string }) {
  const {
    value: { chats, managed },
    error: chatsError,
    reload
  } = usePolledPick(
    'agent.chats',
    loadChats,
    CHATS_POLL_MS,
    (all) => {
      const m = managedChat({ provider, id }, all)
      return { chats: all ? true : null, managed: m ? { id: m.id, title: m.title, archived: m.archived, running: m.running, host: m.host } : undefined }
    },
    `${provider}:${id}`
  )
  const rename = managed ? (name: string) => window.neurath.agent.renameChat(managed.id, name).then(reload) : undefined
  const blocked = !chats ? (chatsError ? `Can’t reach Neurath’s chats to rename this one: ${chatsError}` : 'Reading the chat…') : 'Started outside Neurath, so its name comes from its log. Open in chat takes it over; then it can be renamed.'
  const where = box ? (
    <span className="csc-boat" title={`Runs on the boat box ${box}`} aria-label="On a boat box">
      <BoatMark size={13} />
    </span>
  ) : managed?.host ? (
    <span className="chat-host-tag" title={`This chat lives on ${managed.host}: its turns run there, not on this Mac`} aria-label={`On ${managed.host}`}>
      {managed.host}
    </span>
  ) : undefined
  const drag = chatDragProps({ provider, id, title: managed?.title ?? title, cwd }, dragPane)
  const head = (running: boolean) => <PanelHead agent={managed?.id ?? id} drag={drag} closeTitle={closeTitle} title={managed?.title ?? title} rename={rename} renameBlocked={blocked} running={running} onClose={onClose} onOpenChat={onOpenChat} openError={openError} where={where} chat={managed?.id} menuExtra={menuExtra} collapse={collapse} onSwitch={onSwitch} onSplit={onSplit} />
  if (!chats && !chatsError) return <section className="hxl-panel" aria-label={`Chat: ${title}`}>{head(false)}<div className="hxl-panel-empty small muted">Reading the chat…</div></section>
  const composer = box && chats ? <BoxComposer id={id} cwd={cwd ?? ''} box={box} onSent={() => void reload()} /> : undefined
  if (!managed) return <SessionReader provider={provider} id={id} title={title} head={head} composer={composer} blocked={chats ? 'Started outside Neurath · Open in chat takes it over to message it' : `Can’t reach Neurath’s chats to message this one: ${chatsError}`} />
  const reopen = managed.archived ? () => window.neurath.call('agent.archiveChat', managed.id, false).then(reload) : undefined
  return (
    <section className="hxl-panel" aria-label={`Chat: ${title}`}>
      {head(managed.running)}
      <div className="hxl-panel-chat">
        <ChatPane key={managed.id} chat={managed.id} head={null} reopen={reopen} onArchived={onClose} />
      </div>
    </section>
  )
}

function PanelHead({ agent, chat, menuExtra = [], drag, closeTitle = 'Close this chat and show every card', title, rename, renameBlocked, running, onClose, onOpenChat, openBlocked, openError, where, collapse, onSwitch, onSplit }: { onSwitch?: (id: string) => void; onSplit?: (id: string) => void; collapse?: Collapse; chat?: string; menuExtra?: MenuItem[]; agent: string; drag: ReturnType<typeof chatDragProps>; closeTitle?: string; title: string; rename?: (title: string) => Promise<unknown>; renameBlocked: string; running: boolean; onClose: () => void; onOpenChat?: () => void; openBlocked?: string; openError: string | null; where?: ReactNode }) {
  const named = useAgentName(agent)
  const headTabs = useContext(HeadTabsContext)
  const multi = showsHeadTabs(headTabs)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [picking, setPicking] = useState<false | 'switch' | 'split'>(false)
  const [naming, setNaming] = useState<false | 'switch' | 'split'>(false)
  const inbox = useInbox()
  const row = chat ? inbox?.rows.find((r) => r.id === chat) : undefined
  const archive = (id: string): MenuItem => ({ label: 'Archive', key: 'a', separator: true, hint: row?.kind === 'task' ? 'Closes its task' : undefined, run: () => archiveChat(id).then(onClose) })
  const items: MenuItem[] = row
    ? [...agentMenu(row, { open: '', onIcon: () => openProfile(row.id), iconBlocked: 'Change it from its profile or the Agents list', view: [], groups: [] })
        .filter((i) => i.label !== 'View')
        .map((i) => (i.label === 'Archive' ? archive(row.id) : i)), ...menuExtra.map((m, n) => (n === 0 ? { ...m, separator: true } : m))]
    : [
        ...(chat ? [archive(chat)] : [{ label: 'Archive', disabled: 'Started outside Neurath: Open in chat takes it over first' }]),
        ...menuExtra
      ]
  return (
    <>
      <header
        className="hxl-panel-head"
        {...drag}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setMenu({ x: e.clientX, y: e.clientY })
        }} title="Drag into a chat area to open it in a split">
        {multi && <HeadTabs tabs={headTabs} label="Chats open in this pane" like={chat ?? agent} />}
        {!named && !multi && (
          <span className={`csc-mark${running ? ' is-spinning' : ''}`} aria-hidden>
            <ClaudeMark size={12} />
          </span>
        )}
        {named && !onSwitch && !multi && (
          <span className="ag-tag hxl-panel-agent" title={named.model ? `${named.name} (${named.model})` : named.name}>
            <AgentAvatar agent={named} size={16} jarvis={named.name === 'Jarvis'} id={agent} />
            <span className="ag-name">{named.name}</span>
          </span>
        )}
        {named && onSwitch && !multi && (
          <button type="button" className="ag-tag hxl-panel-agent float-pick" data-action="ui.openInPane" aria-haspopup="listbox" aria-expanded={picking === 'switch'} title="Switch this pane to another chat" onClick={() => setPicking((p) => (p === 'switch' ? false : 'switch'))}>
            <AgentAvatar agent={named} size={16} jarvis={named.name === 'Jarvis'} id={agent} />
            <span className="ag-name">{named.name}</span>
            <Icon name="chevronDown" size={11} />
          </button>
        )}
        {!multi && <ChatTitle className={`hxl-panel-title${named ? ' muted' : ''}`} title={title} rename={rename} blocked={renameBlocked} button />}
        {where}
        <button type="button" className="btn-ghost hxl-panel-open" data-action="ui.popOut" aria-label="Open in window" title={chat ? 'Open this chat in its own window, outside Neurath' : 'Started outside Neurath: open it in the chat (⤢) first to take it over'} disabled={!chat} onClick={() => chat && openFloatingChat({ provider: 'claude-code', id: chat })}>
          <span className="hxl-panel-open-label">Open in window</span> <Icon name="external" size={12} />
        </button>
        <button type="button" className="icon-btn hxl-panel-popout" aria-label="Open in chat" title={onOpenChat ? 'Open in chat: this chat in the Harness chat, in the middle' : openBlocked} disabled={!onOpenChat} onClick={onOpenChat}>
          <Icon name="expand" size={13} />
        </button>
        {onSplit && (
          <button type="button" className="icon-btn hxl-panel-split" data-action="ui.openBelow" aria-label="Split: open a second chat below" aria-haspopup="listbox" aria-expanded={picking === 'split'} title="Split" onClick={() => setPicking((p) => (p === 'split' ? false : 'split'))}>
            <span style={{ display: 'inline-flex', transform: 'rotate(90deg)' }}><Icon name="split" size={13} /></span>
          </button>
        )}
        {collapse && <CollapseToggle {...collapse} />}
        <button type="button" className="icon-btn hxl-panel-close" aria-label="Close" onClick={onClose} title={closeTitle}>
          <Icon name="close" size={13} />
        </button>
      </header>
      {picking && (picking === 'split' ? onSplit : onSwitch) && (
        <ChatPicker
          current={{ provider: 'claude-code', id: chat ?? agent }}
          onClose={() => setPicking(false)}
          onPick={(t) => {
            setPicking(false)
            ;(picking === 'split' ? onSplit : onSwitch)?.(t.id)
          }}
          onNew={() => {
            setNaming(picking)
            setPicking(false)
          }}
        />
      )}
      {naming && (
        <NewAgentPicker
          like={chat ?? agent}
          where={naming === 'split' ? 'below this chat' : 'in this pane'}
          onClose={() => setNaming(false)}
          onStarted={(id) => (naming === 'split' ? onSplit : onSwitch)?.(id)}
        />
      )}
      <ContextMenu at={menu} items={items} onClose={() => setMenu(null)} label="Chat menu" />
      {openError && <p className="hxl-panel-error small" role="alert">{openError}</p>}
    </>
  )
}

function SessionReader({ provider, id, title, head, blocked, composer }: { provider: Provider; id: string; title: string; head: (running: boolean) => ReactNode; blocked: string; composer?: ReactNode }) {
  const { transcript, error } = useSessionPanel(provider, id)
  return <TranscriptReader provider={provider} id={id} title={title} head={head} blocked={blocked} composer={composer} transcript={transcript} error={error} running={transcript ? chatStatus(transcript, Date.now()).running : false} />
}

function BoxComposer({ id, cwd, box, onSent }: { id: string; cwd: string; box: string; onSent: () => void }) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const tried = useRef<{ text: string; nonce: string } | null>(null)
  const send = async () => {
    if (!text.trim() || sending) return
    const sent = text
    const nonce = tried.current?.text === sent ? tried.current.nonce : crypto.randomUUID()
    tried.current = { text: sent, nonce }
    setText('')
    setSending(true)
    setError(null)
    try {
      const chat = await window.neurath.call<string>('agent.claim', id, cwd, false, 'claude-code')
      await window.neurath.call('agent.send', sent, [], nonce, chat)
      tried.current = null
      onSent()
    } catch (e) {
      setText((t) => (t.trim() ? `${sent.replace(/\n*$/, '')}\n\n${t}` : sent))
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setSending(false)
    }
  }
  return (
    <div className="hxl-composer hxl-panel-composer">
      {error && <p className="hxl-panel-error small" role="alert">Not sent: {error}</p>}
      <textarea
        className="input-bare"
        rows={1}
        aria-label="Message this chat"
        placeholder={sending ? 'Sending…' : `Message this chat · runs on the boat box ${box}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          void send()
        }}
      />
      <div className="hxl-composer-bar">
        <button type="button" className="hxl-send" aria-label="Send" onClick={() => void send()} disabled={!text.trim() || sending} title={sending ? 'Sending…' : text.trim() ? 'Send (Enter)' : 'Type a message first'}>
          <Icon name="arrowUp" size={15} />
        </button>
      </div>
    </div>
  )
}

function TranscriptReader({ provider, id, title, head, blocked, composer, transcript, error, running }: { provider: Provider; id: string; title: string; head: (running: boolean) => ReactNode; blocked: string; composer?: ReactNode; transcript: SessionTranscript | null; error: string | null; running: boolean }) {
  const { ref, onScroll: rememberScroll, pinned } = useScrollMemory(`session-panel:${provider}:${id}`, transcript !== null, true)
  const items = transcript?.items ?? []
  const lastPrompt = lastPromptIndex(items)
  const rows = items.map((item, i) => ({ item, key: String(item.index), execution: (running && i > lastPrompt ? 'unknown' : 'idle') as Execution }))
  const { laid } = layTranscript(rows, (r) => r.item, (r) => rowKey(r.item, `${provider}:${id}:${r.item.index}`))
  const segs = segments(laid, (e) => e.kind === 'row' && foldsIntoRun(e.row.item))
  const drawn = useDrawnWindow(transcript ? `${provider}:${id}` : null, null, pinned)
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    rememberScroll(e)
    drawn.onScroll()
  }
  const row = ({ item, execution }: (typeof rows)[number]) => (
    <div key={item.index} data-index={item.index} className="t-row">
      <Row memoryKey={rowKey(item, `${provider}:${id}:${item.index}`)} item={item} provider={provider} cwd={transcript?.summary.cwd ?? undefined} execution={execution} session={{ provider, id }} />
    </div>
  )
  return (
    <RunningCallsProvider provider={provider} id={id} on={running}>
    <section className="hxl-panel" aria-label={`Chat: ${title}`}>
      {head(running)}
      {!transcript ? (
        <div className="hxl-panel-empty small muted">{error ? `Can’t read this chat: ${error}` : 'Reading the chat…'}</div>
      ) : (
        <div className="hxl-panel-body transcript" ref={ref} onScroll={onScroll}>
          {transcript.omitted > 0 && <p className="hxl-panel-more small muted">{transcript.omitted} earlier item{transcript.omitted === 1 ? '' : 's'} not shown here; Open in chat shows all of it</p>}
          {items.length === 0 && <p className="small muted">This chat has no messages yet.</p>}
          <DrawnList list={drawn.list} segs={segs} render={(seg) => {
            if (seg.kind === 'one') {
              if (seg.row.kind === 'row') return row(seg.row.row)
              const { plan } = seg.row
              const working = running && seg.row === [...laid].reverse().find((e) => e.kind !== 'row')
              return <PlanCard key={`plan:${plan.key}`} plan={plan} memoryKey={plan.key} working={working} indexOf={(r) => r.item.index} renderRow={row} />
            }
            const run = seg.rows.flatMap((e) => (e.kind === 'row' ? [e.row] : []))
            const tools = run.map((r) => r.item as ToolItem & ItemPlace)
            return (
              <ToolRun key={`run:${tools[0].index}`} items={tools} states={run.map((r) => toolState(r.item as ToolItem, r.execution))} indices={tools.map((t) => t.index)} memoryKey={`${provider}:${id}:${tools[0].index}`}>
                {run.map(row)}
              </ToolRun>
            )
          }} />
          <SessionPlan items={items} running={running} />
          {running && <WorkingSpark size={18} label="This chat is working" />}
          <BackgroundCalls />
        </div>
      )}
      {composer ?? (
        <div className="hxl-composer hxl-panel-composer" aria-disabled>
          <textarea className="input-bare" rows={1} disabled aria-label="Message this chat" placeholder={blocked} title={blocked} />
        </div>
      )}
    </section>
    </RunningCallsProvider>
  )
}
