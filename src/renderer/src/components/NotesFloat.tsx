import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Icon } from '@/components/icons'
import { OnTopToggle } from '@/components/OnTopToggle'
import { FloatResizers } from '@/components/FloatResizers'
import { FloatingChat } from '@/components/FloatingChat'
import { LearnNotes } from '@/screens/LearnNotes'
import { usePersistentState } from '@/data/persist'
import { useClosable } from '@/data/close-stack'
import { clampAt, clampSize } from '@/data/floating-chat'
import { EDGE_X, EDGE_Y, type ResizeEdge } from '@/data/float-edges'
import { NOTES_FLOAT_H, NOTES_FLOAT_INITIAL, NOTES_FLOAT_KEY, NOTES_FLOAT_W, NOTES_WINDOW_ID, OPEN_SOURCE_KEY, setNotesFloat, type NotesFloatState } from '@/data/notes-float'
import { updatePersistent } from '@/data/persist'
import { NOTES_VIEW_KEY, openSource } from '@/data/learn-notes'
import { useWindowDrag, useWindowLook } from '@/data/float-window'
import type { NoteSource } from '../../../shared/learn-notes'
import '../styles/learn-notes.css'

export function FloatingWindows() {
  return (
    <>
      <FloatingChat />
      <NotesFloat />
    </>
  )
}

const os = window.neurath.float

export function NotesFloat() {
  const [state, setState] = usePersistentState<NotesFloatState>(NOTES_FLOAT_KEY, NOTES_FLOAT_INITIAL)
  const update = (c: Partial<NotesFloatState>) => setState((s) => ({ ...s, ...c }))
  const [relay, setRelay] = usePersistentState<{ source: NoteSource; at: number } | null>(OPEN_SOURCE_KEY, null)
  useEffect(() => {
    if (!relay) return
    setRelay(null)
    if (Date.now() - relay.at < 10_000) openSource(relay.source)
  }, [relay, setRelay])
  useEffect(() => {
    if (!os) return
    if (state.open) void os.open(NOTES_WINDOW_ID, 'Notes', 1)
    else void os.close(NOTES_WINDOW_ID)
  }, [state.open])
  useEffect(() => os?.onClosed((id) => void (id === NOTES_WINDOW_ID && setNotesFloat(false))), [])
  useClosable(!os && state.open, 'floating', 'floating notes', () => update({ open: false }))
  if (!state.open || os) return null
  return <NotesWindow state={state} update={update} />
}

export function NotesWindowPage() {
  useWindowLook()
  const drag = useWindowDrag()
  const close = () => {
    setNotesFloat(false)
    void os?.close(NOTES_WINDOW_ID)
  }
  useEffect(() => {
    document.title = 'Notes'
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target as HTMLElement).closest('textarea, input')) return
      if ([...document.querySelectorAll<HTMLElement>('[role="menu"], [role="alertdialog"]')].some((el) => el.checkVisibility())) return
      close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const openInLearn = () => {
    updatePersistent(NOTES_VIEW_KEY, 'app', 'notes')
    updatePersistent<{ source: NoteSource; at: number } | null>(OPEN_SOURCE_KEY, null, null)
    void os?.focusMain()
  }
  return (
    <div className={`float-chat is-os ln-float${os?.moveTo ? ' is-js-drag' : ''}`} data-action="ui.popOutNotes">
      <section className="float-card" role="dialog" aria-label="Notes">
        <header className="float-head" {...drag}>
          <Icon name="book" size={13} />
          <span className="float-pick-title ln-float-title">Notes</span>
          <button type="button" className="icon-btn" aria-label="Open Notes in Learn" title="Show Learn › Notes in the main window" onClick={openInLearn}>
            <Icon name="expand" size={13} />
          </button>
          <OnTopToggle />
          <button type="button" className="icon-btn" aria-label="Minimize Notes" title="Minimize" onClick={() => void os?.minimize()}>
            <Icon name="collapse" size={13} />
          </button>
          <button type="button" className="icon-btn" aria-label="Close Notes" title="Close (Esc)" onClick={close}>
            <Icon name="close" size={13} />
          </button>
        </header>
        <LearnNotes compact />
      </section>
    </div>
  )
}

function NotesWindow({ state, update }: { state: NotesFloatState; update: (c: Partial<NotesFloatState>) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(() => clampSize(state.size ?? { w: NOTES_FLOAT_W, h: NOTES_FLOAT_H }, window.innerWidth, window.innerHeight))
  const [at, setAt] = useState(() => state.at ?? clampAt({ x: window.innerWidth - size.w - 24, y: window.innerHeight - size.h - 64 }, size.w, size.h, window.innerWidth, window.innerHeight))
  const live = useRef({ at, size })
  live.current = { at, size }

  useLayoutEffect(() => {
    const fit = () => {
      const s = clampSize(live.current.size, window.innerWidth, window.innerHeight)
      setSize(s)
      setAt(clampAt(live.current.at, s.w, s.h, window.innerWidth, window.innerHeight))
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  const follow = (e: ReactPointerEvent<HTMLElement>, move: (dx: number, dy: number) => void) => {
    const el = e.currentTarget
    const start = { x: e.clientX, y: e.clientY }
    el.setPointerCapture(e.pointerId)
    const onMove = (ev: PointerEvent) => move(ev.clientX - start.x, ev.clientY - start.y)
    const up = () => {
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      update({ at: live.current.at, size: live.current.size })
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  const resizeFrom = (edge: ResizeEdge, from: { at: { x: number; y: number }; size: { w: number; h: number } }, dx: number, dy: number) => {
    const hz = EDGE_X[edge]
    const vt = EDGE_Y[edge]
    const right = from.at.x + from.size.w
    const bottom = from.at.y + from.size.h
    const next = clampSize({ w: from.size.w + hz * dx, h: from.size.h + vt * dy }, window.innerWidth, window.innerHeight)
    const nextAt = clampAt({ x: hz < 0 ? right - next.w : from.at.x, y: vt < 0 ? bottom - next.h : from.at.y }, next.w, next.h, window.innerWidth, window.innerHeight)
    setSize(next)
    setAt(nextAt)
    return { size: next, at: nextAt }
  }
  const onResizeDown = (e: ReactPointerEvent<HTMLElement>, edge: ResizeEdge) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const from = { ...live.current }
    follow(e, (dx, dy) => resizeFrom(edge, from, dx, dy))
  }
  const onResizeKey = (e: ReactKeyboardEvent<HTMLElement>, edge: ResizeEdge) => {
    const step = e.shiftKey ? 48 : 16
    const dx = EDGE_X[edge] ? (e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0) : 0
    const dy = EDGE_Y[edge] ? (e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0) : 0
    if (!dx && !dy) return
    e.preventDefault()
    update(resizeFrom(edge, live.current, dx, dy))
  }
  const onHeadDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
    const from = live.current.at
    follow(e, (dx, dy) => setAt(clampAt({ x: from.x + dx, y: from.y + dy }, live.current.size.w, live.current.size.h, window.innerWidth, window.innerHeight)))
  }
  const openInLearn = () => {
    updatePersistent(NOTES_VIEW_KEY, 'app', 'notes')
    window.location.hash = '/learn'
    update({ open: false })
  }

  return (
    <div
      ref={box}
      className="float-chat ln-float"
      style={{ transform: `translate3d(${at.x}px, ${at.y}px, 0)` }}
      onPointerDownCapture={() => document.querySelectorAll<HTMLElement>('.float-chat').forEach((el) => el.classList.toggle('is-front', el === box.current))}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || (e.target as HTMLElement).closest('textarea, input')) return
        e.preventDefault()
        update({ open: false })
      }}
    >
      <section className="float-card" role="dialog" aria-label="Notes" style={{ width: size.w, height: size.h }}>
        <FloatResizers onResizeDown={onResizeDown} onResizeKey={onResizeKey} onResetSize={() => update(resizeFrom('xy', live.current, NOTES_FLOAT_W - size.w, NOTES_FLOAT_H - size.h))} />
        <header className="float-head" onPointerDown={onHeadDown}>
          <Icon name="book" size={13} />
          <span className="float-pick-title ln-float-title">Notes</span>
          <button type="button" className="icon-btn" aria-label="Open Notes in Learn" title="Open in Learn" onClick={openInLearn}>
            <Icon name="expand" size={13} />
          </button>
          <button type="button" className="icon-btn" aria-label="Close floating notes" title="Close (Esc)" onClick={() => update({ open: false })}>
            <Icon name="close" size={13} />
          </button>
        </header>
        <LearnNotes compact />
      </section>
    </div>
  )
}
