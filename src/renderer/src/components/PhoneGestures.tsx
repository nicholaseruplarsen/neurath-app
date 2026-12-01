import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from '@/components/icons'
import { haptic } from '@/data/haptic'
import { reloadInbox } from '@/data/inbox'
import { menuError } from '@/data/menu'
import { usePresence } from '@/data/motion'
import { askForward, forwardOf } from '@/data/forward'
import { coldBlocked } from '@/data/cold-actions'
import { REACTION_EMOJIS, reactionsNow, reactTargetOf, toggleReaction } from '@/data/reactions'
import { dismissesKeyboard, dragAxis, edgeBackCommits, EDGE_PX, LONG_PRESS_MS, menuPlacement, pressBroken, pullRefresh, PULL_AT_PX, REPLY_AT_PX, swipeReply, type Axis } from '@/data/phone-gestures'
import { MESSAGE, MESSAGE_MENU_EVENT, messageText, replyBlocked, replyToMessage, scrollerIn, scrollerOf, scrollPageTop, scrollToTop, selectMessageText } from '@/data/phone-touch'
import '@/styles/phone-gestures.css'

const NO_PRESS = 'button, input, textarea, select, summary, label, video, audio, [contenteditable="true"], .t-clipped'
const SETTLE_MS = 320
const PULL_MIN_MS = 600
const GLYPH_BLEED_PX = 6

interface Touch0 {
  x0: number
  y0: number
  target: HTMLElement
  msg: HTMLElement | null
  timer: number
  pressTimer: number
  fired: boolean
  kind: 'idle' | 'swipe' | 'pull' | 'edge' | 'scroll'
  armed: boolean
  list: HTMLElement | null
  scroller: HTMLElement | null
  edge: { back: HTMLElement; screen: HTMLElement; w: number } | null
  last: { x: number; t: number }
  prev: { x: number; t: number }
  inTranscript: boolean
  kbDone: boolean
}

const visible = (el: HTMLElement) => !!el.offsetParent && !el.closest('[inert]')
const keyboardUp = () => document.documentElement.classList.contains('ph-kb')

function scrollsSidewaysBetween(from: HTMLElement, msg: HTMLElement): boolean {
  for (let el: HTMLElement | null = from; el && el !== msg; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true
  return false
}

function settle(el: HTMLElement, clear: () => void): void {
  el.classList.add('ph-settle')
  clear()
  window.setTimeout(() => el.classList.remove('ph-settle'), SETTLE_MS)
}

function install(openMenu: (msg: HTMLElement) => void, pullDot: () => HTMLElement | null): () => void {
  let s: Touch0 | null = null
  let lastTouch = 0
  let refreshing = false
  const stopPress = (t: Touch0) => {
    window.clearTimeout(t.timer)
    window.clearTimeout(t.pressTimer)
    t.timer = 0
    t.msg?.classList.remove('ph-pressing')
  }
  const drawPull = (y: number, armed: boolean, busy: boolean) => {
    const dot = pullDot()
    if (!dot) return
    dot.style.opacity = String(busy ? 1 : Math.min(1, y / PULL_AT_PX))
    dot.style.transform = `translate(-50%, ${Math.max(0, y - 40)}px) rotate(${busy ? 0 : y * 4}deg)`
    dot.classList.toggle('is-armed', armed)
    dot.classList.toggle('is-busy', busy)
  }
  const placeDot = (list: HTMLElement) => {
    const dot = pullDot()
    if (!dot) return
    const r = list.getBoundingClientRect()
    dot.style.top = `${r.top + 8}px`
    dot.style.left = `${r.left + r.width / 2}px`
  }
  const start = (e: TouchEvent) => {
    lastTouch = Date.now()
    if (s) stopPress(s)
    if (e.touches.length !== 1) {
      s = null
      return
    }
    const p = e.touches[0]
    const target = e.target as HTMLElement
    const msg = target.closest<HTMLElement>(MESSAGE)
    const inTranscript = !!target.closest('.transcript')
    const t: Touch0 = { x0: p.clientX, y0: p.clientY, target, msg: msg && inTranscript ? msg : null, timer: 0, pressTimer: 0, fired: false, kind: 'idle', armed: false, list: null, scroller: null, edge: null, last: { x: p.clientX, t: e.timeStamp }, prev: { x: p.clientX, t: e.timeStamp }, inTranscript, kbDone: false }
    if (t.msg && !target.closest(NO_PRESS) && !t.msg.classList.contains('is-selecting')) {
      const m = t.msg
      t.pressTimer = window.setTimeout(() => m.classList.add('ph-pressing'), 90)
      t.timer = window.setTimeout(() => {
        if (s !== t) return
        stopPress(t)
        t.fired = true
        document.getSelection()?.removeAllRanges()
        haptic()
        openMenu(m)
      }, LONG_PRESS_MS)
    }
    if (p.clientX <= EDGE_PX && !target.closest('.ph-stack.is-open')) {
      const back = [...document.querySelectorAll<HTMLElement>('.main .ph-backbar')].find(visible)
      const screen = back?.closest<HTMLElement>('.screen') ?? document.querySelector<HTMLElement>('.main')
      if (back && screen) t.edge = { back, screen, w: screen.clientWidth || 1 }
    }
    const list = target.closest<HTMLElement>('.ph-list .ib-list')
    if (list && !refreshing && !list.closest('[inert]')) {
      const scroller = scrollerOf(target, list) ?? list
      if (scroller.scrollTop <= 0) {
        t.list = list
        t.scroller = scroller
      }
    }
    s = t
  }
  const move = (e: TouchEvent) => {
    const t = s
    if (!t) return
    const p = e.touches[0]
    const dx = p.clientX - t.x0
    const dy = p.clientY - t.y0
    if (t.fired) {
      if (e.cancelable) e.preventDefault()
      return
    }
    if (t.timer && pressBroken(dx, dy)) stopPress(t)
    if (t.kind === 'idle') {
      const axis: Axis = dragAxis(dx, dy)
      if (axis === 'none') return
      if (axis === 'x' && dx > 0 && t.edge) {
        t.kind = 'edge'
        t.edge.screen.classList.add('ph-edge-drag')
      } else if (axis === 'x' && dx > 0 && t.msg && t.x0 > EDGE_PX && !replyBlocked(t.msg) && !scrollsSidewaysBetween(t.target, t.msg)) {
        t.kind = 'swipe'
        t.msg.classList.add('ph-swiping')
      } else if (axis === 'y' && dy > 0 && t.list && t.scroller && t.scroller.scrollTop <= 0) {
        t.kind = 'pull'
        t.list.classList.add('ph-pulling')
        placeDot(t.list)
      } else t.kind = 'scroll'
    }
    t.prev = t.last
    t.last = { x: p.clientX, t: e.timeStamp }
    if (t.kind === 'swipe' && t.msg) {
      if (e.cancelable) e.preventDefault()
      const { x, armed } = swipeReply(dx)
      t.msg.style.transform = `translateX(${x}px)`
      t.msg.style.setProperty('--ph-reply', String(Math.min(1, x / REPLY_AT_PX)))
      if (armed !== t.armed) {
        t.armed = armed
        t.msg.classList.toggle('is-armed', armed)
        if (armed) haptic()
      }
    } else if (t.kind === 'pull' && t.list) {
      if (e.cancelable) e.preventDefault()
      const { y, armed } = pullRefresh(dy)
      t.list.style.transform = `translateY(${y}px)`
      drawPull(y, armed, false)
      if (armed !== t.armed) {
        t.armed = armed
        if (armed) haptic()
      }
    } else if (t.kind === 'edge' && t.edge) {
      if (e.cancelable) e.preventDefault()
      t.edge.screen.style.transform = `translateX(${Math.max(0, dx)}px)`
    } else if (t.kind === 'scroll' && t.inTranscript && !t.kbDone && dismissesKeyboard(dy, keyboardUp())) {
      t.kbDone = true
      const a = document.activeElement
      if (a instanceof HTMLElement && a.matches('textarea, input')) a.blur()
    }
  }
  const finish = (e: TouchEvent, commit: boolean) => {
    const t = s
    if (!t) return
    s = null
    stopPress(t)
    if (t.fired) {
      if (e.cancelable) e.preventDefault()
      return
    }
    if (t.kind === 'swipe' && t.msg) {
      const msg = t.msg
      msg.classList.remove('ph-swiping', 'is-armed')
      settle(msg, () => {
        msg.style.transform = ''
        msg.style.removeProperty('--ph-reply')
      })
      if (commit && t.armed) {
        if (e.cancelable) e.preventDefault()
        replyToMessage(msg)
      }
    } else if (t.kind === 'pull' && t.list) {
      const list = t.list
      list.classList.remove('ph-pulling')
      if (commit && t.armed) {
        refreshing = true
        settle(list, () => (list.style.transform = `translateY(${PULL_AT_PX * 0.75}px)`))
        drawPull(PULL_AT_PX, true, true)
        const began = Date.now()
        void reloadInbox().finally(() =>
          window.setTimeout(() => {
            refreshing = false
            settle(list, () => (list.style.transform = ''))
            drawPull(0, false, false)
          }, Math.max(0, PULL_MIN_MS - (Date.now() - began)))
        )
      } else {
        settle(list, () => (list.style.transform = ''))
        drawPull(0, false, false)
      }
    } else if (t.kind === 'edge' && t.edge) {
      const { back, screen, w } = t.edge
      screen.classList.remove('ph-edge-drag')
      const v = (t.last.x - t.prev.x) / Math.max(1, t.last.t - t.prev.t)
      const go = commit && edgeBackCommits(Math.max(0, t.last.x - t.x0) / w, v)
      settle(screen, () => (screen.style.transform = ''))
      if (go) back.click()
    }
  }
  const end = (e: TouchEvent) => finish(e, true)
  const cancel = (e: TouchEvent) => finish(e, false)
  const swallowAndroidLongPressMenu =(e: MouseEvent) => {
    if (Date.now() - lastTouch > 1200) return
    if (!(e.target as HTMLElement).closest?.(MESSAGE) || !(e.target as HTMLElement).closest('.transcript')) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const click = (e: MouseEvent) => {
    const target = e.target as HTMLElement
    const head = target.closest<HTMLElement>('.ph-chat .hxl-chat-bar, .ph-list .ib-head')
    if (!head || target.closest('button, a, input, select, textarea, [role="button"], [role="menu"]')) return
    scrollToTop(head.classList.contains('ib-head') ? scrollerIn(head.closest('.ib-list')) : (head.closest('.hxl-chat')?.querySelector<HTMLElement>('.hxl-transcript') ?? null))
  }
  document.addEventListener('touchstart', start, { passive: true, capture: true })
  document.addEventListener('touchmove', move, { passive: false, capture: true })
  document.addEventListener('touchend', end, { capture: true })
  document.addEventListener('touchcancel', cancel, { capture: true })
  document.addEventListener('click', click)
  window.addEventListener('contextmenu', swallowAndroidLongPressMenu, true)
  return () => {
    document.removeEventListener('touchstart', start, { capture: true })
    document.removeEventListener('touchmove', move, { capture: true })
    document.removeEventListener('touchend', end, { capture: true })
    document.removeEventListener('touchcancel', cancel, { capture: true })
    document.removeEventListener('click', click)
    window.removeEventListener('contextmenu', swallowAndroidLongPressMenu, true)
  }
}

let safeTop: number | null = null
function safeAreaTop(): number {
  if (safeTop !== null) return safeTop
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;top:0;height:env(safe-area-inset-top);visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)
  safeTop = probe.offsetHeight
  probe.remove()
  return safeTop
}

interface Opened {
  message: HTMLElement
  rect: DOMRect
  from: Element | null
}

export function PhoneGestures() {
  const [opened, setOpened] = useState<Opened | null>(null)
  const dot = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const open = (msg: HTMLElement) => {
      const body = msg.querySelector<HTMLElement>('.t-msg-body') ?? msg
      setOpened({ message: msg, rect: body.getBoundingClientRect(), from: document.activeElement })
    }
    const asked = (e: Event) => {
      const msg = (e.target as HTMLElement).closest<HTMLElement>(MESSAGE)
      if (msg) open(msg)
    }
    document.addEventListener(MESSAGE_MENU_EVENT, asked)
    const off = install(open, () => dot.current)
    return () => {
      off()
      document.removeEventListener(MESSAGE_MENU_EVENT, asked)
    }
  }, [])
  const { shown, leaving } = usePresence(opened, 180)
  return createPortal(
    <>
      <div className="ph-statusbar-tap" aria-hidden onClick={scrollPageTop} />
      <div ref={dot} className="ph-pull" aria-hidden>
        <Icon name="refresh" size={18} />
      </div>
      {shown && <MessageMenu key={shown.rect.top} at={shown} leaving={leaving} onClose={() => setOpened(null)} />}
    </>,
    document.body
  )
}

interface Item {
  label: string
  icon: IconName
  disabled?: string
  keepFocus?: boolean
  run: () => unknown
}

function MessageMenu({ at, leaving, onClose }: { at: Opened; leaving: boolean; onClose: () => void }) {
  const { message, rect } = at
  const host = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const restore = useRef(true)
  const text = messageText(message)
  const mine = message.classList.contains('t-msg-owner')
  const fork = mine ? message.closest('.hxl-row')?.querySelector<HTMLButtonElement>('button[aria-label="Fork from here"]') : null
  const react = reactTargetOf(message)
  const has = react ? reactionsNow(react.chat, react.index) : []
  const items: Item[] = [
    { label: 'Reply', icon: 'reply', disabled: replyBlocked(message), keepFocus: true, run: () => replyToMessage(message) },
    { label: 'Copy', icon: 'copy', run: () => navigator.clipboard.writeText(text).then(() => haptic(), menuError) },
    { label: 'Forward…', icon: 'routed', disabled: coldBlocked(message.dataset), keepFocus: true, run: () => askForward(forwardOf(message, text)) },
    ...(mine ? [{ label: 'Fork', icon: 'branch' as IconName, disabled: !fork ? 'Only a message this chat has saved can be forked' : fork.disabled ? fork.title || 'Can’t fork from this message' : undefined, run: () => fork?.click() }] : []),
    { label: 'Select Text', icon: 'edit', keepFocus: true, run: () => selectMessageText(message) }
  ]
  const view = { top: safeAreaTop() + 8 + 56, bottom: (window.visualViewport?.height ?? window.innerHeight) - 12 }
  const menuH = items.length * 46 + 8
  const place = menuPlacement({ top: rect.top, height: rect.height }, menuH, view)
  const vw = window.innerWidth
  const menuW = Math.min(250, vw - 24)
  const menuLeft = Math.max(12, Math.min(vw - 12 - menuW, mine ? rect.right - menuW : rect.left))
  const reactW = Math.min(REACTION_EMOJIS.length * 44 + 12, vw - 24)
  const reactLeft = Math.max(12, Math.min(vw - 12 - reactW, mine ? rect.right - reactW : rect.left))
  useLayoutEffect(() => {
    const box = host.current
    if (!box) return
    const body = message.querySelector<HTMLElement>('.t-msg-body') ?? message
    const shell = message.cloneNode(false) as HTMLElement
    shell.removeAttribute('style')
    shell.classList.remove('ph-pressing', 'ph-swiping', 'ph-settle', 'is-armed', 'is-focused', 'is-new', 'is-landed')
    shell.classList.add('ph-msg-ghost')
    const copy = body.cloneNode(true) as HTMLElement
    copy.style.width = `${rect.width}px`
    shell.appendChild(copy)
    box.replaceChildren(shell)
    message.classList.add('ph-lifted')
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus({ preventScroll: true })
    return () => {
      message.classList.remove('ph-lifted')
      if (restore.current && at.from instanceof HTMLElement && at.from.isConnected) at.from.focus({ preventScroll: true })
    }
  }, [message, rect, at.from])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  const pick = (i: Item) => {
    if (i.disabled) return
    restore.current = !i.keepFocus
    onClose()
    try {
      const r = i.run()
      if (r instanceof Promise) r.catch(menuError)
    } catch (e) {
      menuError(e)
    }
  }
  const walk = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const all = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const i = all.indexOf(document.activeElement as HTMLElement)
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null
    if (to === null) return
    e.preventDefault()
    all[(to + all.length) % all.length]?.focus()
  }
  return (
    <div className={`ph-msg-menu-back${leaving ? ' is-leaving' : ''}`} onClick={onClose}>
      <div className="ph-msg-reacts" role="group" aria-label="Reactions" style={{ top: place.top - 56, left: reactLeft, width: reactW, transformOrigin: mine ? 'bottom right' : 'bottom left' }} onClick={(e) => e.stopPropagation()}>
        {REACTION_EMOJIS.map((emoji) => {
          const on = has.includes(emoji)
          return (
            <button
              key={emoji}
              type="button"
              className={on ? 'is-on' : undefined}
              aria-pressed={on}
              disabled={!react}
              title={react ? undefined : 'This message has no place in a chat log to react to'}
              aria-label={`${on ? 'Remove reaction' : 'React'} ${emoji}`}
              onClick={() => {
                onClose()
                if (react) void toggleReaction(react, emoji).then(() => haptic(), menuError)
              }}
            >
              {emoji}
            </button>
          )
        })}
      </div>
      <div className="ph-msg-preview" style={{ top: place.top, left: rect.left - GLYPH_BLEED_PX, width: rect.width + 2 * GLYPH_BLEED_PX, maxHeight: place.clip, padding: `0 ${GLYPH_BLEED_PX}px`, boxSizing: 'border-box' }} aria-hidden>
        <div className="screen-jarvis is-phone ph-msg-ctx">
          <div ref={host} className="transcript hxl-transcript ph-msg-ctx" />
        </div>
      </div>
      <div ref={menu} className="ph-msg-menu" role="menu" aria-label="Message actions" style={{ top: place.menuTop, left: menuLeft, width: menuW, transformOrigin: mine ? 'top right' : 'top left' }} onClick={(e) => e.stopPropagation()} onKeyDown={walk}>
        {items.map((i) => (
          <button key={i.label} type="button" role="menuitem" className="ph-msg-item" aria-disabled={i.disabled ? true : undefined} title={i.disabled} onClick={() => pick(i)}>
            <span>{i.label}</span>
            <Icon name={i.icon} size={17} />
          </button>
        ))}
      </div>
    </div>
  )
}
