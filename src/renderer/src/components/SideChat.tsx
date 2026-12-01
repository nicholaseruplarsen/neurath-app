import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { showsHeadTabs, useChatTabs, useTabKeys } from '@/data/chat-tabs'
import { ChatTabPicker, HeadTabsContext } from '@/components/ChatTabs'
import { SessionPanel } from '@/components/SessionPanel'
import { PaneResizer, SplitResizer } from '@/components/PaneResizer'
import { usePolled } from '@/data/polled'
import { loadChats } from '@/data/chats'
import { CHATS_POLL_MS } from '@/data/poll-plan'
import { useAgentName, useInbox } from '@/data/inbox'
import { useSessionIdsStarting, useSessionNamed } from '@/data/sessions'
import { ipcMessage, openInCentre } from '@/data/task-links'
import { useClosable } from '@/data/close-stack'
import '@/styles/orch-pill.css'

const FULL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function resolveChatId(id: string, known: string[]): string | null {
  if (FULL_ID.test(id)) return id
  const hits = known.filter((k) => k.startsWith(id))
  return hits.length === 1 ? hits[0] : null
}

export function DockedChat({ id, onClose, closeTitle, onSwitch, onSplit }: { id: string; onClose: () => void; closeTitle?: string; onSwitch?: (id: string) => void; onSplit?: (id: string) => void }) {
  const { value: chats } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const inbox = useInbox()
  const sessions = useSessionIdsStarting(id)
  const known = [...new Set([...(chats ?? []).map((c) => c.id), ...(inbox?.rows ?? []).map((r) => r.id), ...(sessions ?? [])])]
  const full = resolveChatId(id, known)
  if (full) return <ResolvedChat key={full} id={full} onClose={onClose} closeTitle={closeTitle} onSwitch={onSwitch} onSplit={onSplit} />
  const reading = !FULL_ID.test(id) && (!chats || !inbox || !sessions)
  return (
    <section className="hxl-panel" aria-label="Chat not found">
      <div className="hxl-panel-empty small muted">
        {reading ? 'Finding the chat…' : `No chat matches “${id}”. `}
        {!reading && (
          <button type="button" className="btn-ghost" onClick={onClose} title={closeTitle}>
            Close and pick another
          </button>
        )}
      </div>
    </section>
  )
}

function ResolvedChat({ id, onClose, closeTitle, onSwitch, onSplit }: { id: string; onClose: () => void; closeTitle?: string; onSwitch?: (id: string) => void; onSplit?: (id: string) => void }) {
  const agent = useAgentName(id)
  const session = useSessionNamed('claude-code', id)
  const { value: chats } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const [error, setError] = useState<string | null>(null)
  const title = agent?.name ?? chats?.find((c) => c.id === id)?.title ?? session?.title ?? 'Chat'
  const cwd = session?.cwd ?? ''
  return (
    <SessionPanel
      key={id}
      provider="claude-code"
      id={id}
      title={title}
      box={session?.box}
      cwd={cwd}
      onClose={onClose}
      closeTitle={closeTitle}
      onOpenChat={() => {
        setError(null)
        openInCentre(id, cwd).catch((e: unknown) => setError(ipcMessage(e)))
      }}
      openError={error}
      onSwitch={onSwitch}
      onSplit={onSplit}
    />
  )
}

type Below = { chat: string | null; set: (id: string | null) => void; share: number; setShare: (s: number) => void }

export function SideChatSplit({ here, chat, name, onClose, onSwitch, closeTitle, width, setWidth, below, className = '', children }: { here: boolean; chat: string | null; name: string; onClose: () => void; onSwitch?: (id: string) => void; closeTitle?: string; width: number | null; setWidth: (w: number | null) => void; below?: Below; className?: string; children: ReactNode }) {
  useClosable(Boolean(here && chat), 'pane', `${name} side chat`, onClose)
  const lower = chat && below?.chat ? below : null
  const side = useRef<HTMLElement>(null)
  const tabs = useChatTabs(`side:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, onSwitch && chat ? { provider: 'claude-code', id: chat } : null, (t) => t !== 'harness' && !t.newIn && onSwitch?.(t.id), onClose, 'replace')
  useTabKeys(onSwitch ? side : null, tabs)
  return (
    <div className={`${className} screen-orch-split${chat ? ' has-orch' : ''}`.trim()} style={{ height: '100%', ...(width ? ({ '--orch-side-w': `${width}px` } as CSSProperties) : {}) }}>
      {children}
      {chat && (
        <aside className="screen-orch-side" aria-label={`Chat beside ${name}`} ref={side}>
          <PaneResizer setWidth={setWidth} label="Resize the chat" min={360} keep={520} />
          {onSwitch && !showsHeadTabs(tabs) && <ChatTabPicker tabs={tabs} like={chat} />}
          <HeadTabsContext.Provider value={onSwitch ? tabs : null}>
            <DockedChat key={chat} id={chat} onClose={onClose} closeTitle={closeTitle} onSwitch={onSwitch} onSplit={below ? (id) => below.set(id) : undefined} />
          </HeadTabsContext.Provider>
          {lower?.chat && <SplitResizer share={lower.share} setShare={lower.setShare} label="Resize the lower chat" />}
          {lower?.chat && (
            <div className="screen-orch-below" style={{ flexBasis: `${lower.share * 100}%` }}>
              <DockedChat key={lower.chat} id={lower.chat} onClose={() => lower.set(null)} closeTitle="Close the lower chat" onSwitch={(id) => lower.set(id)} />
            </div>
          )}
        </aside>
      )}
    </div>
  )
}
