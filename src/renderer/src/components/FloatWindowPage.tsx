import { useEffect, useState } from 'react'
import { ChatCard } from '@/components/FloatingChat'
import { useFloatTabs } from '@/data/float-tabs'
import { useAgentName } from '@/data/inbox'
import { updatePersistent, usePersistentState } from '@/data/persist'
import { moveTo, useWindowDrag, useWindowLook } from '@/data/float-window'
import { usePolled } from '@/data/polled'
import { loadChats } from '@/data/chats'
import type { PickedTask } from '@/data/task-links'
import { FLOAT_PINS_KEY, pinFloat, pinStateKey, repinFloat } from '@/data/float-pins'
import { ContextMenu } from '@/components/ContextMenu'
import type { MenuItem } from '@/data/menu'
import { FLOAT_INITIAL, FLOAT_KEY, type FloatState, type FloatTarget } from '@/data/floating-chat'
import { useTabKeys } from '@/data/chat-tabs'

import { CHATS_POLL_MS } from '@/data/poll-plan'

export function FloatWindowPage({ id }: { id: string }) {
  useWindowLook()
  const dragProps = useWindowDrag()
  const [pins] = usePersistentState<string[]>(FLOAT_PINS_KEY, [])
  const [, setState] = usePersistentState<FloatState>(pinStateKey(id), FLOAT_INITIAL)
  const [task, setTask] = useState<PickedTask | null>(null)
  const { value: chats } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  function close() {
    setState((s) => ({ ...s, open: false }))
    void window.neurath.float?.close(id)
  }
  const { tabs, target: shown, harness, harnessId } = useFloatTabs(id, close)
  useTabKeys('window', tabs)
  const showing = shown?.newIn ? null : (shown?.id ?? null)
  const agent = useAgentName(showing)
  useEffect(() => {
    document.title = shown?.newIn ? 'New chat' : (agent?.name ?? chats?.find((c) => c.id === showing)?.title ?? 'Floating chat')
  }, [agent?.name, chats, showing, shown?.newIn])
  useEffect(() => setTask(null), [showing])
  const slot = Math.max(1, pins.indexOf(id) + 1)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const above = document.querySelectorAll<HTMLElement>('[role="menu"], [role="alertdialog"], .slash-list, .float-picker-list')
      if ([...above].some((el) => el.checkVisibility())) return
      close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }) // eslint-disable-line react-hooks/exhaustive-deps -- re-binds each render so close sees the latest state
  const toMain = (change: Partial<FloatState>) => {
    updatePersistent<FloatState>(FLOAT_KEY, FLOAT_INITIAL, (s) => ({ ...s, open: true, minimized: false, pinned: false, task: null, ...change }))
    void window.neurath.float?.focusMain()
  }
  const own: FloatTarget = { provider: chats?.find((c) => c.id === id)?.provider ?? 'claude-code', id }
  const target = shown ?? own
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const name = agent?.name ?? chats?.find((c) => c.id === showing)?.title ?? 'this chat'
  const unfloat = () => {
    toMain(harness ? { harness: true } : { target, harness: false })
    pinFloat(id, false)
  }
  const switchTo = (t: FloatTarget) => {
    if (chats?.some((c) => c.id === t.id) && !pins.includes(t.id)) repinFloat(id, t.id)
    else toMain({ target: t, harness: false })
  }
  const items: MenuItem[] = [
    { label: 'Unfloat (back into the app)', key: 'u', run: unfloat },
    { label: 'Open the full chat', key: 'o', disabled: shown?.newIn ? 'Send a first message to start it' : undefined, run: () => toMain(harness ? { harness: true } : { target, harness: false }) },
    { label: 'New tab', key: 't', separator: true, hint: '⌘T', run: () => tabs.setPicking(true) },
    { label: tabs.state.tabs.length > 1 ? 'Close tab' : `Close ${name}`, key: 'c', run: () => (tabs.state.tabs.length > 1 ? tabs.close(tabs.state.active) : close()) }
  ]
  return (
    <div
      className={`float-chat is-os${moveTo ? ' is-js-drag' : ''}`}
      data-action="ui.pinFloatingChat"
      onContextMenu={(e) => {
        if (!(e.target as HTMLElement).closest('.float-head')) return
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY })
      }}
    >
      <ContextMenu at={menu} items={items} onClose={() => setMenu(null)} label={`${name} floating chat menu`} />
      <ChatCard
        target={shown}
        pin={{ id, slot }}
        harness={harness}
        tabs={tabs}
        harnessId={harnessId}
        task={task}
        onTask={setTask}
        size={null}
        onResizeDown={() => undefined}
        onResizeKey={() => undefined}
        onResetSize={() => undefined}
        dragProps={dragProps}
        onTarget={switchTo}
        onHarness={() => toMain({ harness: true })}
        onMinimize={() => void window.neurath.float?.minimize()}
        onClose={close}
      />
    </div>
  )
}
