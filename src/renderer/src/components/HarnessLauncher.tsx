import { useEffect } from 'react'
import { UnreadBadge } from '@/components/Inbox'
import { LAUNCH_EVENT } from '@/data/launch-reserve'
import { OrchPill } from '@/components/OrchPill'
import { PinPills } from '@/components/FloatPins'
import { toggleHarnessChat } from '@/data/harness-key'
import { useScreenOrch } from '@/data/screen-orch'
import { useRouteOrch } from '@/data/route-orch'
import { usePolled } from '@/data/polled'
import { loadChats } from '@/data/chats'
import { useCoordinators } from '@/data/tasks'
import { harnessTarget } from '@/data/floating-chat'
import { CHATS_POLL_MS } from '@/data/poll-plan'

export function HarnessLauncher({ pins }: { pins: string[] }) {
  const coordinators = useCoordinators()
  const { value: chats } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const target = harnessTarget(coordinators ?? null, chats)
  const chat = target ? chats?.find((c) => c.id === target.id) : undefined
  const mod = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'
  useRouteOrch()
  const orch = useScreenOrch()
  useEffect(() => {
    window.dispatchEvent(new Event(LAUNCH_EVENT))
    return () => void requestAnimationFrame(() => window.dispatchEvent(new Event(LAUNCH_EVENT)))
  }, [])
  return (
    <div className="float-launches">
    <PinPills pins={pins} />
    <OrchPill running={!!orch && !!chats?.find((c) => c.id === orch.id)?.running} />
    <button
      type="button"
      className="float-launch"
      aria-label="Open the Harness chat"
      title={target ? `Message the Harness chat from here: it routes to tasks as usual (${mod}J)` : coordinators ? 'There is no Harness coordinator yet: start one from the Harness screen' : 'Reading your chats…'}
      disabled={!target}
      onClick={toggleHarnessChat}
    >
      <span className={`float-dot${chat?.running ? ' is-running' : ''}`} aria-hidden />
      <span>Harness</span>
      <UnreadBadge />
      <kbd className="float-launch-key">{mod}J</kbd>
    </button>
    </div>
  )
}
