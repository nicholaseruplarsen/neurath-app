export const LONG_PRESS_MS = 420
export const SLOP_PX = 10
export const EDGE_PX = 28
export const REPLY_AT_PX = 64
export const REPLY_MAX_PX = 96
export const PULL_AT_PX = 64
export const PULL_MAX_PX = 110
export const KB_DISMISS_PX = 28

export type Axis = 'none' | 'x' | 'y'

export function dragAxis(dx: number, dy: number, slop = SLOP_PX): Axis {
  if (Math.hypot(dx, dy) < slop) return 'none'
  return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
}

export const pressBroken = (dx: number, dy: number, slop = SLOP_PX): boolean => Math.hypot(dx, dy) >= slop

export function rubber(d: number, soft: number, max: number): number {
  if (d <= 0) return 0
  if (d <= soft) return d
  const over = d - soft
  const room = max - soft
  return soft + room * (1 - 1 / (over / room + 1))
}

export function swipeReply(dx: number): { x: number; armed: boolean } {
  const x = rubber(dx, REPLY_AT_PX, REPLY_MAX_PX)
  return { x, armed: dx >= REPLY_AT_PX }
}

export function pullRefresh(dy: number): { y: number; armed: boolean } {
  const y = rubber(dy * 0.6, PULL_AT_PX, PULL_MAX_PX)
  return { y, armed: y >= PULL_AT_PX }
}

export function edgeBackCommits(progress: number, velocity: number): boolean {
  return (progress > 0.33 && velocity > -0.2) || velocity > 0.5
}

export const dismissesKeyboard = (dy: number, keyboardUp: boolean): boolean => keyboardUp && dy >= KB_DISMISS_PX

export interface Box {
  top: number
  height: number
}

export function menuPlacement(bubble: Box, menuH: number, view: { top: number; bottom: number }, gap = 10): { top: number; clip: number; menuTop: number } {
  const room = view.bottom - view.top
  const clip = Math.max(80, Math.min(bubble.height, room - menuH - gap))
  let top = Math.max(view.top, bubble.top)
  if (top + clip + gap + menuH > view.bottom) top = Math.max(view.top, view.bottom - menuH - gap - clip)
  return { top, clip, menuTop: top + clip + gap }
}
