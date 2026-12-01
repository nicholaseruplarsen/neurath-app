import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { ChatPane } from '@/screens/harness/ChatPane'
import { usePersistentState } from '@/data/persist'
import { InboxList } from '@/components/Inbox'
import { AgentAvatar } from '@/components/AgentAvatar'
import { LIST_SELECTED_KEY, markRead, useInbox } from '@/data/inbox'
import { useComposerInset, useMacAsleep, usePhonePush, usePhoneStack, useWindowListSync } from '@/data/phone'
import { useJarvis, type JarvisView } from '@/data/jarvis'
import { takeOpenChatRequest } from '@/data/requests'
import { findChatRef } from '@/data/chat-refs'
import { scrollToTop } from '@/data/phone-touch'

export function PhoneHome() {
  const { value: jarvis, error } = useJarvis()
  const inbox = useInbox()
  const [, setPicked] = usePersistentState<string | null>(LIST_SELECTED_KEY, null)
  const [phoneOpen, setPhoneOpen] = usePersistentState<string | null>('jarvis.phone.open', null)
  const [phonePushed, setPhonePushed] = useState(false)
  const trail = useRef<string[]>([])
  const openNow = useRef(phoneOpen)
  openNow.current = phoneOpen
  const followFrom = (id: string) => {
    if (openNow.current && openNow.current !== id) trail.current.push(openNow.current)
    setPhoneOpen(id)
  }
  const phoneStack = usePhoneStack(!!phoneOpen && !!jarvis,() => setPhoneOpen(trail.current.pop() ?? null))
  useComposerInset(phoneStack.ref, jarvis ? phoneOpen : null)
  useWindowListSync(true)
  const unreadHere = inbox?.rows.find((r) => r.id === phoneOpen)?.unread ?? 0
  useEffect(() => {
    if (phoneOpen && unreadHere > 0) void markRead(phoneOpen).catch(() => undefined)
  }, [phoneOpen, unreadHere])
  useEffect(() => {
    const take = () => {
      const id = takeOpenChatRequest()
      if (id) followFrom(id)
    }
    take()
    window.addEventListener('neurath:open-chat', take)
    return () => window.removeEventListener('neurath:open-chat', take)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!jarvis)
    return (
      <div className="screen screen-harness screen-harness-live">
        <p className="convs-empty muted">{error ? `Can’t open Jarvis: ${error}` : 'Opening Jarvis…'}</p>
      </div>
    )
  const pushChat = (id: string) => {
    trail.current = []
    setPicked(id === jarvis.id ? null : id)
    setPhonePushed(true)
    setPhoneOpen(id)
  }
  const open = phoneOpen ? (inbox?.rows.find((r) => r.id === phoneOpen) ?? null) : null
  const ref = phoneOpen && !open ? findChatRef(inbox, phoneOpen) : null
  const name = open?.kind === 'jarvis' || phoneOpen === jarvis.id ? 'Jarvis' : (open?.name ?? ref?.agent.name ?? 'Chat')
  return (
    <div className="screen screen-jarvis is-phone">
      <div ref={phoneStack.ref} className={`ph-stack${phoneOpen ? ' is-open' : ''}`}>
        <div className="ph-page ph-list" inert={!!phoneOpen}>
          <PhoneMacBar />
          <PhonePushBar />
          <InboxList inbox={inbox} selected="" onSelect={(r) => pushChat(r.kind === 'jarvis' ? jarvis.id : r.id)} side="left" onSide={() => undefined} onWidth={() => undefined} swipe />
        </div>
        {phoneOpen && (
          <div key={phoneOpen} className={`ph-page ph-chat${phonePushed ? ' ph-in-push' : ''}`}>
            <ChatPane
              chat={phoneOpen}
              onOpenTask={(t) => followFrom(t.id)}
              lead={
                <span className="orch-title ib-lead ph-lead">
                  <button type="button" className="icon-btn ph-back" aria-label={trail.current.length ? 'Back to the previous chat' : 'Back to the agents'} onClick={phoneStack.back}>
                    <Icon name="chevronLeft" size={20} />
                  </button>
                  <button type="button" className="ph-title" data-action="local" aria-label={`${name}: scroll to the top`} title="Scroll to the top" onClick={(e) => scrollToTop(e.currentTarget.closest('.hxl-chat')?.querySelector<HTMLElement>('.hxl-transcript') ?? null)}>
                    {open && <AgentAvatar agent={open} size={22} jarvis={open.kind === 'jarvis'} id={open.id} />}
                    {ref && <AgentAvatar agent={ref.agent} size={22} id={ref.id} />}
                    <span className="ph-title-name">{name}</span>
                  </button>
                </span>
              }
              head={null}
              empty={phoneOpen === jarvis.id ? <Intro jarvis={jarvis} /> : undefined}
            />
          </div>
        )}
      </div>
    </div>
  )
}

function Intro({ jarvis }: { jarvis: JarvisView }) {
  return (
    <div className="orch-intro">
      <p>Tell Jarvis anything. It works out which orchestrator owns it, types it into that chat for you (shown there as your message, marked “via Jarvis”), follows it, and tells you how it ended. When nothing exists yet for what you ask, it gets it built: by the orchestrator it belongs to, or as a task of its own. Small questions it answers itself.</p>
      <p className="muted small">{jarvis.targets.length ? `It can route to ${jarvis.targets.map((t) => t.name).join(', ')}.` : 'No orchestrator chat exists yet, so it has nowhere to route to.'} It remembers your preferences and decisions across chats.</p>
    </div>
  )
}

const PUSH_WORDS: Record<string, string> = {
  install: 'For notifications, add Neurath to the Home Screen (Share → Add to Home Screen) and open it from there.',
  denied: 'Notifications are off for Neurath: Settings → Notifications → Neurath.'
}

function PhoneMacBar() {
  const asleep = useMacAsleep()
  if (!asleep) return null
  return (
    <div className="ph-mac" role="status">
      {asleep}
    </div>
  )
}

function PhonePushBar() {
  const { state, error, enable } = usePhonePush()
  if ((state === 'on' || state === 'unsupported') && !error) return null
  return (
    <div className="ph-push" role="status">
      {state === 'off' || state === 'busy' ? (
        <button type="button" className="btn btn-primary ph-push-btn" disabled={state === 'busy'} onClick={enable}>
          {state === 'busy' ? 'Turning on…' : 'Notify this phone'}
        </button>
      ) : (
        <span className="muted">{PUSH_WORDS[state] ?? ''}</span>
      )}
      {error && <span className="ph-push-error">{error}</span>}
    </div>
  )
}
