import { useContext, useEffect, useRef, type ReactNode } from 'react'
import { HeadTabs, HeadTabsContext } from '@/components/ChatTabs'
import { showsHeadTabs } from '@/data/chat-tabs'
import { Icon } from '@/components/icons'
import { ChatList } from '@/components/ChatList'
import { WorkingChip } from './ChatBits'
import { ChatProfileLine } from './ChatProfileLine'
import { AgentAvatar, ProfileLink } from '@/components/AgentAvatar'
import { useAgentName } from '@/data/inbox'
import { usePersistentState } from '@/data/persist'
import { DetailsToggle } from './ChatDetails'
import { ChatOverview, ChatSubtitle } from './ChatOverview'
import { warmOverview } from '@/data/chat-overview'
import '@/styles/pane-profile.css'
import type { AgentStatus, ChatSummary } from '../../../../shared/agent'

function HeaderAvatar({ id }: { id: string }) {
  const agent = useAgentName(id)
  if (!agent) return null
  return (
    <span className="hxl-chat-avatar no-drag">
      <AgentAvatar agent={agent} size={28} jarvis={agent.name === 'Jarvis'} id={id} />
    </span>
  )
}

export function ChatBar({ fixed, status, head, lead, archived, unarchive, stop, filterToggle, active, hasHistory, listing, setListing, chats, setChats, openChat, newChat, newBlocked, agentName }: {
  fixed: boolean
  status: AgentStatus | undefined
  head: ReactNode
  lead?: ReactNode
  archived: boolean
  unarchive: () => void
  stop: () => void
  filterToggle: ReactNode
  active?: ChatSummary
  hasHistory: boolean
  listing: boolean
  setListing: (on: boolean) => void
  chats: ChatSummary[] | null
  setChats: (c: ChatSummary[]) => void
  openChat: (id: string) => void
  newChat: () => void
  newBlocked: string | null
  agentName: string
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const headTabs = useContext(HeadTabsContext)
  const multi = !fixed && showsHeadTabs(headTabs)
  const chatAgent = useAgentName(active?.id)
  const title = chatAgent?.name ?? active?.title ?? ''
  const [details, setDetails] = usePersistentState('harness.chatDetails.open', false)
  useEffect(() => {
    if (!listing) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element
      if (!listRef.current?.contains(t) && !t.closest('.hxl-chat-name')) setListing(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [listing])
  const running = status?.running && (
    <>
      <WorkingChip status={status} />
      <button type="button" className="btn btn-ghost btn-sm" onClick={stop} title="Interrupt this message; queued messages still run">
        Stop
      </button>
    </>
  )
  const unarchiveButton = archived && (
    <button type="button" className="btn btn-ghost btn-sm" data-action="agent.archiveChat" onClick={unarchive} title="Archived: unarchive it to list it with your chats again. Sending to it unarchives it too.">
      Unarchive
    </button>
  )
  if (fixed)
    return status || head || lead || archived ? (
        <div className="hxl-chat-bar">
          {lead}
          {archived && !lead && <span className="muted small">Archived</span>}
          <span className="conv-head-spacer" />
          {unarchiveButton}
          {running}
          {filterToggle}
          {head}
        </div>
    ) : null
  return (
    <div className="hxl-chat-top">
      <div className={`hxl-chat-bar${status?.role === 'coordinator' ? '' : ' drag'}`}>
        {active && <span className="no-drag" onPointerEnter={() => warmOverview(active.id)}><DetailsToggle open={details} setOpen={setDetails} /></span>}
        {multi && <HeadTabs tabs={headTabs} label="Chats open in the main pane" like={active?.id} />}
        {!multi && active && <HeaderAvatar id={active.id} />}
        {!multi && <span className="hxl-who">
          <span className="hxl-who-top">
            {active ? (
              <ProfileLink id={active.id} name={active.title} className="hxl-chat-name">
                <span className="hxl-chat-title" title={active.title}>{title}</span>
              </ProfileLink>
            ) : (
              <span className="hxl-chat-name">
                <span className="hxl-chat-title">{hasHistory ? 'Chat' : 'New chat'}</span>
              </span>
            )}
            {archived && <span className="hxl-archived muted small">Archived</span>}
            {active?.host && (
              <span className="chat-host-tag" title={`This chat lives on ${active.host}: its turns run there, not on this Mac`} aria-label={`On ${active.host}`}>
                {active.host}
              </span>
            )}
            {active && <ChatSubtitle id={active.id} name={title} />}
          </span>
          {active && <ChatProfileLine id={active.id} />}
        </span>}
        <span className="conv-head-spacer" />
        {unarchiveButton}
        {running}
        {filterToggle}
        <button type="button" className="icon-btn" aria-label="New chat" onClick={newChat} disabled={newBlocked !== null} title={newBlocked ?? `Start a new ${agentName} chat`}>
          <Icon name="plus" size={15} />
        </button>
        {head}
      </div>
      {active && details && <ChatOverview id={active.id} transcript={active.transcriptId} />}
      {listing && status && (
        <div id="harness-chats" ref={listRef}>
          <ChatList
            status={status}
            chats={chats}
            setChats={setChats}
            onOpen={openChat}
            onNew={() => {
              setListing(false)
              newChat()
            }}
            onClose={() => setListing(false)}
          />
        </div>
      )}
    </div>
  )
}
