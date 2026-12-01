import { requestOpenChat } from '@/data/requests'
import { openingChat, openSession } from '@/data/chat-open'
import { returnFocus, useCentreIsHarness } from '@/data/harness-key'
import { DictationButton, DictationNotice } from '@/components/Dictation'
import { DockButton } from '@/components/OrchPill'
import { useOrchKey } from '@/data/screen-orch'
import { useDictation } from '@/data/dictation'
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Icon } from '@/components/icons'
import { OnTopToggle } from '@/components/OnTopToggle'
import { AttachmentList, PendingChip } from '@/components/Attachments'
import { ChatPane } from '@/screens/harness/ChatPane'
import { clipboardImages, onlyFileNames, pastedFiles, useImageDraft } from '@/data/channel-images'
import { useAgentName } from '@/data/inbox'
import { ChatPicker, FloatMessages, NewChatFolders } from '@/components/FloatingChatParts'
import { usePersistentState } from '@/data/persist'
import { FLOAT_PINS_KEY, pinShortcut, pinStateKey, useOsPinWindow, usePinKeys } from '@/data/float-pins'
import { PinButton, PinPills } from '@/components/FloatPins'
import { ChatAvatar, FloatTaskChat, MinimizedPill, type DragProps } from '@/components/FloatingChatBits'
import { useClosable } from '@/data/close-stack'
import { FloatResizers } from '@/components/FloatResizers'
import { EDGE_X, EDGE_Y, type ResizeEdge } from '@/data/float-edges'
import { usePolled } from '@/data/polled'
import { loadChats } from '@/data/chats'
import type { PickedTask } from '@/data/task-links'
import { tildePath, useSessions } from '@/data/sessions'
import {
  FLOAT_INITIAL,
  FLOAT_KEY,
  clampAt,
  clampSize,
  defaultAt,
  forksOnSend,
  takesOverOnSend,
  managedChat,
  newChatIn,
  recentFolders,
  onOpenFloatingChat,
  openFloatingChat,
  plainError,
  collapseMs,
  FLOAT_HEIGHT,
  FLOAT_WIDTH,
  sendBlocked,
  sendTo,
  transcriptIdFor,
  type FloatState,
  type FloatTarget
} from '@/data/floating-chat'

import { CHATS_POLL_MS } from '@/data/poll-plan'
import { tabKey, useTabKeys, type ChatTabs } from '@/data/chat-tabs'
import { useFloatTabs } from '@/data/float-tabs'
import { HarnessLauncher } from '@/components/HarnessLauncher'
import { ChatTabPicker, HeadTabs } from '@/components/ChatTabs'
import { showsHeadTabs } from '@/data/chat-tabs'

function useOnHarness(): boolean {
  const read = () => /^#\/?(harness)?$/.test(window.location.hash.split('?')[0])
  const [on, setOn] = useState(read)
  useEffect(() => {
    const onHash = () => setOn(read())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  return on
}

export function FloatingChat() {
  const [state, setState] = usePersistentState<FloatState>(FLOAT_KEY, FLOAT_INITIAL)
  const update = (change: Partial<FloatState>) => setState((s) => ({ ...s, ...change }))
  const onHarness = useOnHarness()
  useOrchKey(true)
  useClosable(state.open, 'floating', 'floating chat', () => update({ open: false, pinned: false }))
  useEffect(
    () =>
      onOpenFloatingChat((target) =>
        setState((s) =>
          target === 'close'
            ? { ...s, open: false, pinned: false }
            : target === 'harness'
            ? { ...s, open: true, minimized: false, harness: true, pinned: true, task: null }
            : target
              ? { ...s, open: true, minimized: false, harness: false, pinned: false, target, task: null }
              : s.open && !s.minimized && s.harness && !s.task
                ? { ...s, open: false, pinned: false }
                : { ...s, open: true, minimized: false, harness: true, pinned: false, task: null }
        )
      ),
    [setState]
  )
  const centreIsHarness = useCentreIsHarness()
  const [pins] = usePersistentState<string[]>(FLOAT_PINS_KEY, [])
  usePinKeys()
  const hidden = onHarness && centreIsHarness && (!state.open || (state.harness && !state.task && !state.pinned))
  return (
    <>
      {hidden || state.open ? (
        pins.length > 0 && (
          <div className="float-launches">
            <PinPills pins={pins} />
          </div>
        )
      ) : (
        <HarnessLauncher pins={pins} />
      )}
      {!hidden && state.open && <FloatingWindow state={state} update={update} />}
      {pins.map((id, i) => (
        <PinnedWindow key={id} id={id} slot={i + 1} />
      ))}
    </>
  )
}

function PinnedWindow({ id, slot }: { id: string; slot: number }) {
  const [state, setState] = usePersistentState<FloatState>(pinStateKey(id), FLOAT_INITIAL)
  const update = (change: Partial<FloatState>) => setState((s) => ({ ...s, ...change }))
  const agent = useAgentName(id)
  const os = useOsPinWindow(id, state.open, agent?.name ?? 'Pinned chat', slot)
  useClosable(!os && state.open, 'floating', `${agent?.name ?? 'pinned'} floating chat`, () => update({ open: false }))
  if (!state.open || os) return null
  return <FloatingWindow state={state} update={update} pin={{ id, slot }} />
}

function FloatingWindow({ state, update, pin }: { state: FloatState; update: (change: Partial<FloatState>) => void; pin?: { id: string; slot: number } }) {
  const { tabs, target, harness, harnessId } = useFloatTabs(pin?.id ?? null, () => update(pin ? { open: false } : { open: false, pinned: false }), pin ? undefined : { state, update })
  const [size, setSize] = useState(() => (state.size ? clampSize(state.size, window.innerWidth, window.innerHeight) : null))
  const sizeRef = useRef(size)
  sizeRef.current = size
  const resizeFrom = (edge: ResizeEdge, from: { left: number; top: number; w: number; h: number }, dx: number, dy: number) => {
    const hz = EDGE_X[edge]
    const vt = EDGE_Y[edge]
    const right = from.left + from.w
    const bottom = from.top + from.h
    let w = from.w + hz * dx
    let h = from.h + vt * dy
    if (hz > 0) w = Math.min(w, window.innerWidth - from.left - 12)
    if (hz < 0) w = Math.min(w, right - 12)
    if (vt > 0) h = Math.min(h, window.innerHeight - from.top - 12)
    if (vt < 0) h = Math.min(h, bottom - 12)
    const next = clampSize({ w, h }, window.innerWidth, window.innerHeight)
    const nextAt = { x: hz < 0 ? right - next.w : from.left, y: vt < 0 ? bottom - next.h : from.top }
    setSize(next)
    if (nextAt.x !== atRef.current.x || nextAt.y !== atRef.current.y) setAt(nextAt)
    return { size: next, at: nextAt }
  }
  const boxFrom = () => {
    const r = box.current!.getBoundingClientRect()
    return { left: atRef.current.x, top: atRef.current.y, w: r.width, h: r.height }
  }
  const onResizeDown = (e: ReactPointerEvent<HTMLElement>, edge: ResizeEdge) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const from = boxFrom()
    const start = { x: e.clientX, y: e.clientY }
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    el.classList.add('is-dragging')
    const move = (ev: PointerEvent) => resizeFrom(edge, from, ev.clientX - start.x, ev.clientY - start.y)
    const up = () => {
      el.classList.remove('is-dragging')
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      update({ size: sizeRef.current, at: atRef.current })
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
  const onResizeKey = (e: ReactKeyboardEvent<HTMLElement>, edge: ResizeEdge) => {
    const step = e.shiftKey ? 48 : 16
    const dx = EDGE_X[edge] ? (e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0) : 0
    const dy = EDGE_Y[edge] ? (e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0) : 0
    if (!dx && !dy) return
    e.preventDefault()
    update(resizeFrom(edge, boxFrom(), dx, dy))
  }
  const box = useRef<HTMLDivElement>(null)
  useTabKeys(box, tabs)
  const [at, setAt] = useState(() => {
    if (state.at) return state.at
    const d = defaultAt(window.innerWidth, window.innerHeight)
    return pin ? clampAt({ x: d.x - pin.slot * 36, y: d.y - pin.slot * 28 }, FLOAT_WIDTH, FLOAT_HEIGHT, window.innerWidth, window.innerHeight) : d
  })
  const atRef = useRef(at)
  atRef.current = at
  const drag = useRef<{ dx: number; dy: number; x: number; y: number; moved: boolean } | null>(null)

  useLayoutEffect(() => {
    const fit = () => {
      if (state.minimized) return
      const r = box.current?.getBoundingClientRect()
      if (!r) return
      const next = clampAt(atRef.current, r.width, r.height, window.innerWidth, window.innerHeight)
      if (next.x !== atRef.current.x || next.y !== atRef.current.y) setAt(next)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [state.minimized, size])

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button:not(.float-pill), select, textarea, a')) return
    drag.current = { dx: e.clientX - at.x, dy: e.clientY - at.y, x: e.clientX, y: e.clientY, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return
    d.moved = true
    const r = state.minimized ? cardSize() : box.current!.getBoundingClientRect()
    setAt(clampAt({ x: e.clientX - d.dx, y: e.clientY - d.dy }, r.width, r.height, window.innerWidth, window.innerHeight))
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (d?.moved) update({ at: atRef.current })
    else if (d && state.minimized) restore()
  }
  const dragProps = { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp }

  const cardSize = () => ({ width: size?.w ?? FLOAT_WIDTH, height: size?.h ?? Math.min(FLOAT_HEIGHT, window.innerHeight - 24) })
  const [leaving, setLeaving] = useState(false)
  const leaveTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(leaveTimer.current), [])
  const minimize = () => {
    const ms = collapseMs()
    if (!ms) return update({ minimized: true })
    setLeaving(true)
    leaveTimer.current = window.setTimeout(() => {
      setLeaving(false)
      update({ minimized: true })
    }, ms)
  }
  const restoring = useRef(false)
  const restore = () => {
    restoring.current = collapseMs() > 0
    update({ minimized: false })
  }
  useEffect(() => {
    if (state.minimized) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const inside = document.activeElement?.closest('.float-chat')
      if (inside ? inside !== box.current : !!pin) return
      const above = document.querySelectorAll<HTMLElement>('[role="menu"], [role="alertdialog"], [role="dialog"]:not(.float-card):not(.usage-tip), .slash-list, .float-picker-list')
      if ([...above].some((el) => el.checkVisibility())) return
      update(pin ? { open: false } : { open: false, pinned: false })
      if (!pin) returnFocus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state.minimized]) // eslint-disable-line react-hooks/exhaustive-deps -- update only wraps the stable setState
  useLayoutEffect(() => {
    if (state.minimized || !restoring.current) return
    restoring.current = false
    box.current?.classList.add('is-restoring')
  }, [state.minimized])

  if (state.minimized)
    return (
      <div className="float-chat is-min" style={{ transform: `translate3d(${at.x}px, ${at.y + cardSize().height}px, 0) translateY(-100%)` }}>
        <MinimizedPill target={target} dragProps={dragProps} onClose={() => update({ open: false, pinned: false })} />
      </div>
    )
  return (
    <div
      ref={box}
      className={`float-chat${leaving ? ' is-leaving' : ''}`}
      style={{ transform: `translate3d(${at.x}px, ${at.y}px, 0)` }}
      onPointerDownCapture={() => {
        document.querySelectorAll<HTMLElement>('.float-chat').forEach((el) => el.classList.toggle('is-front', el === box.current))
      }}
      onAnimationEnd={(e) => e.animationName === 'float-grow' && box.current?.classList.remove('is-restoring')}
    >
      {(
        <ChatCard
          target={target}
          pin={pin}
          harness={harness}
          tabs={tabs}
          harnessId={harnessId}
          task={state.task ?? null}
          onTask={(task) => update({ task })}
          size={size}
          onResizeDown={onResizeDown}
          onResizeKey={onResizeKey}
          onResetSize={() => {
            setSize(null)
            update({ size: null })
          }}
          dragProps={dragProps}
          onTarget={(t) => (pin ? openFloatingChat(t) : update({ target: t, harness: false, pinned: false, task: null }))}
          onHarness={() => (pin ? openFloatingChat('harness') : update({ harness: true, task: null }))}
          onMinimize={minimize}
          onClose={() => update({ open: false, pinned: false })}
        />
      )}
    </div>
  )
}


export function ChatCard({
  target,
  pin,
  harness,
  tabs,
  harnessId,
  task,
  onTask,
  size,
  onResizeDown,
  onResizeKey,
  onResetSize,
  dragProps,
  onTarget,
  onHarness,
  onMinimize,
  onClose
}: {
  target: FloatTarget | null
  pin?: { id: string; slot: number }
  harness: boolean
  tabs?: ChatTabs
  harnessId?: string | null
  task: PickedTask | null
  onTask: (t: PickedTask | null) => void
  size: { w: number; h: number } | null
  onResizeDown: (e: ReactPointerEvent<HTMLElement>, edge: ResizeEdge) => void
  onResizeKey: (e: ReactKeyboardEvent<HTMLElement>, edge: ResizeEdge) => void
  onResetSize: () => void
  dragProps: DragProps
  onTarget: (t: FloatTarget) => void
  onHarness: () => void
  onMinimize: () => void
  onClose: () => void
}) {
  const { sessions, loaded } = useSessions()
  const { value: chats, reload: reloadChats } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const session = target ? sessions.find((s) => s.provider === target.provider && s.id === target.id) : undefined
  const managed = target ? managedChat(target, chats) : undefined
  const isNew = !!target?.newIn
  const title = isNew ? 'New chat' : (managed?.title ?? session?.title ?? (target ? 'Chat' : 'No chat picked'))
  const [picking, setPicking] = useState(!target && !harness)
  const folders = recentFolders(sessions, target?.newIn ?? session?.cwd)
  const go = (t: FloatTarget) => (tabs ? tabs.replace(t) : onTarget(t))
  const multi = showsHeadTabs(tabs)
  const newTab = folders.length ? () => (tabs ? tabs.open(newChatIn(folders[0])) : onTarget(newChatIn(folders[0]))) : undefined

  const [draft, setDraft] = usePersistentState(`floatingChat.draft:${target?.provider ?? ''}:${target?.id ?? ''}`, '')
  const dictation = useDictation(`floatingChat.draft:${target?.provider ?? ''}:${target?.id ?? ''}`)
  const images = useImageDraft(`floatingChat.images:${target?.provider ?? ''}:${target?.id ?? ''}`)
  const reading = images.pending.some((p) => !p.error)
  const [sending, setSending] = useState(false)
  const tried = useRef<{ key: string; nonce: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const blocked = target ? sendBlocked(session, managed, target) : 'Pick a chat first'
  const forks = forksOnSend(session, managed)
  const takeOver = takesOverOnSend(session, managed)

  const send = async () => {
    const text = draft.trim()
    if ((!text && !images.images.length) || reading || sending || !target || blocked || dictation.busy) return
    const was = draft
    const sentImages = images.images
    const files = sentImages.map(({ id, name }) => ({ id, name }))
    const key = JSON.stringify([text, files])
    const nonce = tried.current?.key === key ? tried.current.nonce : crypto.randomUUID()
    tried.current = { key, nonce }
    setDraft('')
    images.clear()
    setSending(true)
    setError(null)
    try {
      const chat = await sendTo(target, session, chats, text, nonce, files)
      tried.current = null
      if (chat !== target.id && !managed) (tabs ? tabs.swap(target, { provider: target.provider, id: chat }) : onTarget({ provider: target.provider, id: chat }))
      void reloadChats()
    } catch (e) {
      setDraft((d) => (d.trim() ? `${was.replace(/\n*$/, '')}\n\n${d}` : was))
      images.restore(sentImages)
      setError(plainError(e))
    } finally {
      setSending(false)
    }
  }
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData('text/plain')
    const files = pastedFiles(e.clipboardData)
    if (files.length) {
      images.add(files)
      if (onlyFileNames(text, files)) e.preventDefault()
    } else if (!text) void clipboardImages().then((found) => found.length > 0 && images.add(found))
  }
  const hasFiles = (e: DragEvent) => !blocked && [...e.dataTransfer.types].includes('Files')
  const openFull = async () => {
    if (!target) return
    setError(null)
    try {
      if (managed) {
        openingChat(managed.id)
        await window.neurath.agent.openChat(managed.id)
        requestOpenChat(managed.id)
        window.location.hash = '/harness'
      } else openSession(target)
    } catch (e) {
      setError(plainError(e))
    }
  }

  if (task)
    return (
      <section className="float-card" role="dialog" aria-label={`Task chat: ${task.title}`} style={size ? { width: size.w, height: size.h } : undefined}>
        <FloatResizers onResizeDown={onResizeDown} onResizeKey={onResizeKey} onResetSize={onResetSize} />
        <header className="float-head" {...dragProps}>
          <button type="button" className="float-back" aria-label={`Back to ${title}`} title={`Back to ${title}`} onClick={() => onTask(null)}>
            <Icon name="arrowLeft" size={13} />
            <span>{harness ? 'Harness' : title}</span>
          </button>
          <span className="float-task-title" title={task.title}>
            {task.title}
          </span>
          <OnTopToggle /><button type="button" className="icon-btn" aria-label="Minimize the floating chat" title="Minimize" onClick={onMinimize}>
            <Icon name="collapse" size={13} />
          </button>
          <button type="button" className="icon-btn" aria-label="Close the floating chat" title="Close" onClick={onClose}>
            <Icon name="close" size={13} />
          </button>
        </header>
        <FloatTaskChat task={task} onTask={onTask} />
      </section>
    )

  return (
    <section className="float-card" role="dialog" aria-label={harness ? 'Harness chat' : 'Floating chat'} style={size ? { width: size.w, height: size.h } : undefined}>
      <FloatResizers onResizeDown={onResizeDown} onResizeKey={onResizeKey} onResetSize={onResetSize} />
      <header className="float-head" {...dragProps}>
        {multi && <HeadTabs tabs={tabs} label="Chats open in this floating chat" harnessId={harnessId} onNew={newTab} like={managed?.id} />}
        {!multi && target && <ChatAvatar id={managed?.id} provider={target.provider} live={managed?.running} />}
        {!multi && <button
          type="button"
          className="float-pick"
          aria-label="Chat to message"
          aria-haspopup="listbox"
          aria-expanded={picking}
          disabled={!loaded}
          title={loaded ? title : 'Reading your chats…'}
          onClick={() => setPicking((p) => !p)}
        >
          <span className="float-pick-title">{loaded ? (target ? title : harness ? 'Finding the Harness chat…' : 'Pick a chat…') : 'Reading your chats…'}</span>
          <Icon name="chevronDown" size={12} />
        </button>}
        <button
          type="button"
          className={`icon-btn${harness ? ' is-on' : ''}`}
          aria-label="Show the Harness chat"
          aria-pressed={harness}
          title={harness ? 'This is the Harness chat: messages route to tasks as on the Harness screen' : 'Back to the Harness chat'}
          onClick={() => {
            setPicking(false)
            if (tabs) tabs.open('harness')
            else onHarness()
          }}
          disabled={harness}
        >
          <Icon name="harness" size={13} />
        </button>
        {!multi && <button
          type="button"
          className="icon-btn"
          aria-label="New chat"
          data-action="ui.chatTab"
          title={folders.length ? `Start a new chat in ${tildePath(folders[0])}${tabs ? `, in a new tab (${tabKey('T')} picks an agent instead)` : ''}` : 'No chat on this Mac has run in a folder yet, so there is nowhere to start one'}
          onClick={() => {
            setPicking(false)
            newTab?.()
          }}
          disabled={!folders.length || isNew}
        >
          <Icon name="plus" size={13} />
        </button>}
        <button
          type="button"
          className="icon-btn"
          aria-label="Open the full chat"
          title={!target ? 'Pick a chat first' : isNew ? 'Send a first message to start it' : 'Open the full chat'}
          onClick={() => void openFull()}
          disabled={!target || isNew}
        >
          <Icon name="expand" size={13} />
        </button>
        <DockButton target={target} />
        <PinButton id={managed?.id} pin={pin} />
        <OnTopToggle /><button type="button" className="icon-btn" aria-label="Minimize the floating chat" title="Minimize" onClick={onMinimize}>
          <Icon name="collapse" size={13} />
        </button>
        <button type="button" className="icon-btn" aria-label="Close the floating chat" title={pin ? `Close (its pill${pinShortcut(pin.slot) ? ` or ${pinShortcut(pin.slot)}` : ''} shows it again)` : 'Close (⌘J shows it again)'} onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </header>
      {picking && loaded && !multi && (
        <ChatPicker
          current={target}
          onPick={(t) => {
            setPicking(false)
            go(t)
          }}
          onClose={() => setPicking(false)}
        />
      )}
      {tabs && !multi && <ChatTabPicker tabs={tabs} onNew={newTab} like={managed?.id} />}
      {managed ? (
        <div className="float-full">
          <ChatPane key={managed.id} chat={managed.id} head={null} onOpenTask={onTask} />
        </div>
      ) : (
        <>
      {target?.newIn ? (
        <NewChatFolders folders={folders} current={target.newIn} onPick={(cwd) => go(newChatIn(cwd))} />
      ) : target ? <FloatMessages provider={target.provider} transcriptId={transcriptIdFor(target, chats)} cwd={session?.cwd ?? undefined} /> : <p className="float-empty muted small">{harness ? 'There is no Harness coordinator yet: start one from the Harness screen.' : 'Pick a chat above to read and message it from any screen.'}</p>}
      {(images.images.length > 0 || images.pending.length > 0) && (
        <div className="float-files">
          <AttachmentList attachments={images.images} onRemove={images.remove} />
          {images.pending.map((p) => (
            <PendingChip key={p.key} name={p.name} error={p.error} onRemove={() => images.dismiss(p.key)} />
          ))}
        </div>
      )}
      <div
        className="float-composer"
        onDragOver={(e) => hasFiles(e) && e.preventDefault()}
        onDrop={(e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          images.add([...e.dataTransfer.files])
        }}
      >
        <textarea
          className="input-bare"
          onPaste={onPaste}
          aria-label="Message this chat"
          placeholder={blocked ?? (sending ? 'Sending…' : dictation.phase === 'recording' ? 'Listening…' : isNew ? 'Message a new chat…' : takeOver ? 'Take over this chat…' : forks ? 'Message a fork of this chat…' : 'Message this chat…')}
          readOnly={dictation.busy}
          value={draft}
          rows={1}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
          disabled={!!blocked}
        />
        <DictationButton dictation={dictation} disabledReason={blocked || (sending ? "Sending…" : null)} />
        <button
          type="button"
          className="hxl-send"
          aria-label="Send"
          onClick={() => void send()}
          disabled={dictation.busy || !!blocked || (!draft.trim() && !images.images.length) || reading || sending}
          title={dictation.busy ? 'Stop dictation before sending' : blocked ?? (reading ? 'Still reading an image' : !draft.trim() && !images.images.length ? 'Type a message or paste an image first' : takeOver ? 'Running elsewhere: sending takes it over here, once any running turn ends' : forks ? 'Still being written to elsewhere: sending forks it into a chat of its own' : 'Send (Enter)')}
        >
          <Icon name="arrowUp" size={15} />
        </button>
      </div>
      <DictationNotice dictation={dictation} />
      {error ? (
        <p className="float-error small" role="alert">
          Not sent: {error}
        </p>
      ) : (
        target?.newIn ? (
          <p className="float-note small muted">Starts in {tildePath(target.newIn)}.</p>
        ) : session?.cwd && !managed && <p className="float-note small muted">{takeOver ? 'Running elsewhere: sending takes it over, after its current turn.' : forks ? 'Busy elsewhere: the first message forks it here.' : `Continues in ${tildePath(session.cwd)}.`}</p>
      )}
        </>
      )}
    </section>
  )
}
