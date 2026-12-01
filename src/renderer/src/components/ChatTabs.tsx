import { createContext, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Icon } from '@/components/icons'
import { AgentAvatar } from '@/components/AgentAvatar'
import { ContextMenu } from '@/components/ContextMenu'
import { ChatPicker } from '@/components/FloatingChatParts'
import { NewAgentPicker } from '@/components/NewAgentPicker'
import { ProviderIcon } from '@/components/ui'
import { useAgentName, useInbox } from '@/data/inbox'
import { usePolled } from '@/data/polled'
import { loadChats } from '@/data/chats'
import { CHATS_POLL_MS } from '@/data/poll-plan'
import { useSessions, tildePath } from '@/data/sessions'
import { canReopen, reopenKey, tabId, tabKey, type ChatTab, type ChatTabs } from '@/data/chat-tabs'
import type { MenuItem } from '@/data/menu'
import '@/styles/floating-chat.css'
import '@/styles/chat-tabs.css'

const STATE_WORD = { working: 'working', needs_you: 'needs you', idle: 'idle', done: 'done' } as const

function useTabLook(tab: ChatTab, harnessId?: string | null) {
  const { value: chats } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const { sessions } = useSessions()
  const inbox = useInbox()
  const id = tab === 'harness' ? (harnessId ?? null) : tab.newIn ? null : tab.id
  const chat = id ? chats?.find((c) => c.id === id || c.transcriptId === id) : undefined
  const agent = useAgentName(chat?.id ?? id)
  const row = inbox?.rows.find((r) => r.id === (chat?.id ?? id))
  const session = id && tab !== 'harness' ? sessions.find((s) => s.provider === tab.provider && s.id === id) : undefined
  const name = tab === 'harness' ? 'Harness' : tab.newIn ? 'New chat' : (agent?.name ?? chat?.title ?? session?.title ?? 'Chat')
  const running = !!chat?.running
  const unread = row?.unread ?? 0
  const status = running ? 'working' : row ? STATE_WORD[row.state] : null
  const detail = tab !== 'harness' && tab.newIn ? `Starts in ${tildePath(tab.newIn)}` : [agent?.model, chat?.title !== name ? chat?.title : null].filter(Boolean).join(' · ')
  return { agent, name, running, unread, status, detail, needsYou: row?.state === 'needs_you' }
}

function TabFace({ tab, harnessId }: { tab: ChatTab; harnessId?: string | null }) {
  const look = useTabLook(tab, harnessId)
  return (
    <>
      <span className="chat-tab-face" aria-hidden>
        {tab === 'harness' ? <Icon name="harness" size={13} /> : tab.newIn ? <Icon name="plus" size={12} /> : look.agent ? <AgentAvatar agent={look.agent} size={16} jarvis={look.agent.name === 'Jarvis'} /> : <ProviderIcon provider={tab.provider} size={12} />}
        {look.running ? <span className="chat-tab-status is-running" /> : look.needsYou ? <span className="chat-tab-status is-needs" /> : null}
      </span>
      <span className="chat-tab-name">{look.name}</span>
      {look.unread > 0 && !look.running && <span className="chat-tab-unread" aria-label={`${look.unread} unread`}>{look.unread > 9 ? '9+' : look.unread}</span>}
    </>
  )
}

function tabTitle(n: number, look: ReturnType<typeof useTabLook>, count: number, on: boolean): string {
  const key = n < 8 ? tabKey(n + 1) : n === count - 1 ? tabKey(9) : null
  return [look.name, look.status, look.detail, on ? 'click to switch this tab to another chat' : key ? `${key} switches here` : null].filter(Boolean).join(' · ')
}

type DragState = { from: number | null; over: number | null; set: (d: { from: number | null; over: number | null }) => void }

function Tab({ tabs, tab, n, harnessId, onMenu, onSwitch, switching, drag }: { tabs: ChatTabs; tab: ChatTab; n: number; harnessId?: string | null; onMenu: (n: number, at: { x: number; y: number }) => void; onSwitch: (n: number) => void; switching: boolean; drag: DragState }) {
  const look = useTabLook(tab, harnessId)
  const on = n === tabs.state.active
  const count = tabs.state.tabs.length
  return (
    <div
      className={`chat-tab${on ? ' is-on' : ''}${drag.over === n ? ' is-drop' : ''}`}
      draggable
      onDragStart={(e) => {
        drag.set({ from: n, over: null })
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('application/x-neurath-tab', String(n))
      }}
      onDragOver={(e) => {
        if (drag.from === null) return
        e.preventDefault()
        if (drag.over !== n) drag.set({ from: drag.from, over: n })
      }}
      onDrop={(e) => {
        e.preventDefault()
        if (drag.from !== null) tabs.move(drag.from, n)
        drag.set({ from: null, over: null })
      }}
      onDragEnd={() => drag.set({ from: null, over: null })}
      onAuxClick={(e) => {
        if (e.button !== 1) return
        e.preventDefault()
        tabs.close(n)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onMenu(n, { x: e.clientX, y: e.clientY })
      }}
    >
      <button
        type="button"
        role="tab"
        className="chat-tab-pick"
        data-action="ui.chatTab"
        data-picker-toggle={on || undefined}
        id={`${tabs.surface}-tab-${n}`}
        aria-selected={on}
        tabIndex={on ? 0 : -1}
        title={tabTitle(n, look, count, on)}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => (on ? onSwitch(n) : tabs.select(n))}
      >
        <TabFace tab={tab} harnessId={harnessId} />
      </button>
      <button
        type="button"
        className="chat-tab-more"
        data-action="ui.openInPane"
        data-picker-toggle
        tabIndex={-1}
        aria-label={`Switch the ${look.name} tab to another chat`}
        aria-haspopup="listbox"
        aria-expanded={switching}
        title="Switch this tab to another chat"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => onSwitch(n)}
      >
        <Icon name="chevronDown" size={11} />
      </button>
      <button
        type="button"
        className="chat-tab-close"
        data-action="ui.chatTab"
        tabIndex={-1}
        aria-label={`Close the ${look.name} tab`}
        title={on ? `Close this tab (${tabKey('W')}; ${reopenKey()} brings it back)` : `Close this tab (${reopenKey()} brings it back)`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => tabs.close(n)}
      >
        <Icon name="close" size={10} />
      </button>
    </div>
  )
}

export const HeadTabsContext = createContext<ChatTabs | null>(null)

export function HeadTabs({ tabs, label, harnessId, onNew, like }: { tabs: ChatTabs; label: string; harnessId?: string | null; onNew?: () => void; like?: string | null }) {
  const [menu, setMenu] = useState<{ n: number; at: { x: number; y: number } } | null>(null)
  const [d, setD] = useState<{ from: number | null; over: number | null }>({ from: null, over: null })
  const [switching, setSwitching] = useState<number | null>(null)
  const [naming, setNaming] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const { tabs: all, active } = tabs.state
  useLayoutEffect(() => {
    list.current?.querySelector<HTMLElement>('.chat-tab.is-on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, all.length])
  const focusTab = (n: number) => requestAnimationFrame(() => list.current?.querySelectorAll<HTMLElement>('.chat-tab-pick')[n]?.focus())
  const switchTab = (n: number) => {
    tabs.setPicking(false)
    if (n !== active) {
      tabs.select(n)
      setSwitching(n)
    } else setSwitching((s) => (s === n ? null : n))
  }
  const cur = tabs.current && tabs.current !== 'harness' ? tabs.current : null
  const items: MenuItem[] = menu
    ? [
        { label: 'Switch to another chat…', key: 's', action: 'local', run: () => switchTab(menu.n) },
        { label: 'Close tab', key: 'c', separator: true, run: () => tabs.close(menu.n) },
        { label: 'Close other tabs', key: 'o', disabled: all.length < 2 ? 'This is the only tab' : undefined, run: () => tabs.closeOthers(menu.n) },
        { label: 'Move left', key: 'l', separator: true, disabled: menu.n === 0 ? 'Already first' : undefined, run: () => tabs.move(menu.n, menu.n - 1) },
        { label: 'Move right', key: 'r', disabled: menu.n === all.length - 1 ? 'Already last' : undefined, run: () => tabs.move(menu.n, menu.n + 1) },
        { label: 'New tab', key: 't', separator: true, hint: tabKey('T'), run: () => tabs.setPicking(true) },
        { label: 'Reopen closed tab', key: 'e', hint: reopenKey(), disabled: canReopen(tabs.state) ? undefined : 'No closed tab to bring back', run: () => tabs.reopen() }
      ]
    : []
  return (
    <div className="head-tabs no-drag" style={{ '--chat-tabs': all.length } as CSSProperties}>
      <div
        className="chat-tabs-list"
        role="tablist"
        aria-label={label}
        ref={list}
        onKeyDown={(e) => {
          const n = e.key === 'ArrowRight' ? active + 1 : e.key === 'ArrowLeft' ? active - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null
          if (n === null || !(e.target as HTMLElement).matches('.chat-tab-pick')) return
          e.preventDefault()
          const to = (n + all.length) % all.length
          tabs.select(to)
          focusTab(to)
        }}
      >
        {all.map((t, n) => (
          <Tab key={tabId(t)} tabs={tabs} tab={t} n={n} harnessId={harnessId} onMenu={(i, at) => setMenu({ n: i, at })} onSwitch={switchTab} switching={switching === n} drag={{ ...d, set: setD }} />
        ))}
      </div>
      <button
        type="button"
        className="icon-btn chat-tabs-new"
        data-action="ui.chatTab"
        data-picker-toggle
        aria-label="New tab"
        aria-expanded={tabs.picking}
        title={`New tab: another agent here, or a new chat (${tabKey('T')}; ${reopenKey()} reopens a closed one)`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => {
          setSwitching(null)
          tabs.setPicking(!tabs.picking)
        }}
      >
        <Icon name="plus" size={12} />
      </button>
      {switching !== null && (
        <ChatPicker
          current={cur}
          onClose={() => setSwitching(null)}
          onPick={(t) => {
            setSwitching(null)
            tabs.replace(t)
          }}
          onNew={() => {
            setSwitching(null)
            setNaming(true)
          }}
        />
      )}
      {naming && <NewAgentPicker like={like ?? cur?.id ?? null} where="in this tab" onClose={() => setNaming(false)} onStarted={(id) => tabs.replace({ provider: 'claude-code', id })} />}
      <ChatTabPicker tabs={tabs} onNew={onNew} like={like} />
      <ContextMenu at={menu?.at ?? null} items={items} onClose={() => setMenu(null)} label="Tab menu" />
    </div>
  )
}

export function ChatTabPicker({ tabs, onNew, like }: { tabs: ChatTabs; onNew?: () => void; like?: string | null }) {
  const [naming, setNaming] = useState(false)
  const cur = tabs.current && tabs.current !== 'harness' ? tabs.current : null
  return (
    <>
      {tabs.picking && (
        <div className="chat-tabs-picker">
          <ChatPicker
            current={cur}
            onClose={() => tabs.setPicking(false)}
            onPick={(t) => tabs.open(t)}
            onNew={() => {
              tabs.setPicking(false)
              if (onNew) onNew()
              else setNaming(true)
            }}
          />
        </div>
      )}
      {naming && <NewAgentPicker like={like ?? cur?.id ?? null} where="in a new tab" onClose={() => setNaming(false)} onStarted={(id) => tabs.open({ provider: 'claude-code', id })} />}
    </>
  )
}
