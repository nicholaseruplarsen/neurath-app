import { useEffect, useState, type DragEvent } from 'react'
import { updatePersistent } from './persist'
import type { Provider } from '../../../shared/sessions'

export interface ChatRef {
  provider: Provider
  id: string
  title?: string
  cwd?: string
}

export type Zone = 'left' | 'right' | 'top' | 'bottom' | 'center'

export type GroupNode =
  | { kind: 'leaf'; key: string; chat: ChatRef | null }
  | { kind: 'split'; key: string; dir: 'row' | 'col'; share: number; a: GroupNode; b: GroupNode }

export const MAIN_LEAF: GroupNode = { kind: 'leaf', key: 'main', chat: null }
export const groupsKey = (screen: string) => `chatGroups.${screen}`

const newKey = () => Math.random().toString(36).slice(2, 10)
export const sameChat = (a: ChatRef | null, b: ChatRef | null) => !!a && !!b && a.id === b.id && a.provider === b.provider

export function leaves(n: GroupNode): Extract<GroupNode, { kind: 'leaf' }>[] {
  return n.kind === 'leaf' ? [n] : [...leaves(n.a), ...leaves(n.b)]
}

function mapLeaf(n: GroupNode, key: string, f: (l: Extract<GroupNode, { kind: 'leaf' }>) => GroupNode): GroupNode {
  if (n.kind === 'leaf') return n.key === key ? f(n) : n
  return { ...n, a: mapLeaf(n.a, key, f), b: mapLeaf(n.b, key, f) }
}

export function closeLeaf(n: GroupNode, key: string): GroupNode {
  if (key === 'main') return mapLeaf(n, key, (l) => ({ ...l, chat: null }))
  if (n.kind === 'leaf') return n
  if (n.a.kind === 'leaf' && n.a.key === key) return n.b
  if (n.b.kind === 'leaf' && n.b.key === key) return n.a
  return { ...n, a: closeLeaf(n.a, key), b: closeLeaf(n.b, key) }
}

export function dropChat(n: GroupNode, target: string, zone: Zone, chat: ChatRef, from?: string): GroupNode {
  const already = from ?? leaves(n).find((l) => l.key !== 'main' && sameChat(l.chat, chat))?.key
  if (already === target) return n
  if (zone === 'center') {
    const placed = mapLeaf(n, target, (l) => ({ ...l, chat }))
    return already && already !== 'main' ? closeLeaf(placed, already) : placed
  }
  const leaf: GroupNode = { kind: 'leaf', key: newKey(), chat }
  const dir = zone === 'left' || zone === 'right' ? 'row' : 'col'
  const first = zone === 'left' || zone === 'top'
  const split = mapLeaf(n, target, (l) => ({ kind: 'split', key: newKey(), dir, share: 0.5, a: first ? leaf : l, b: first ? l : leaf }))
  return already && already !== 'main' ? closeLeaf(split, already) : split
}

export function setShare(n: GroupNode, key: string, share: number): GroupNode {
  if (n.kind === 'leaf') return n
  if (n.key === key) return { ...n, share }
  return { ...n, a: setShare(n.a, key, share), b: setShare(n.b, key, share) }
}

export function validTree(n: GroupNode | null | undefined): GroupNode {
  const ok = (x: unknown): boolean => {
    const v = x as GroupNode
    if (!v || typeof v !== 'object') return false
    if (v.kind === 'leaf') return typeof v.key === 'string'
    return v.kind === 'split' && ok(v.a) && ok(v.b)
  }
  return n && ok(n) && leaves(n).some((l) => l.key === 'main') ? n : MAIN_LEAF
}

export function openBeside(screen: string, chat: ChatRef): void {
  updatePersistent<GroupNode>(groupsKey(screen), MAIN_LEAF, (t) => {
    const tree = validTree(t)
    if (leaves(tree).some((l) => sameChat(l.chat, chat))) return tree
    return dropChat(tree, 'main', 'right', chat)
  })
}

export const CHAT_DRAG = 'application/x-neurath-chat'
const PANE_DRAG = 'application/x-neurath-chat-pane'

export function startChatDrag(e: DragEvent<HTMLElement>, chat: ChatRef, pane?: string): void {
  e.dataTransfer.setData(CHAT_DRAG, JSON.stringify(chat))
  if (pane) e.dataTransfer.setData(PANE_DRAG, pane)
  if (!e.dataTransfer.types.includes('text/plain')) e.dataTransfer.setData('text/plain', chat.title ?? chat.id)
  e.dataTransfer.effectAllowed = 'copyMove'
}

export const chatDragProps = (chat: ChatRef, pane?: string) => ({
  draggable: true,
  onDragStart: (e: DragEvent<HTMLElement>) => startChatDrag(e, chat, pane)
})

export function readChatDrag(e: DragEvent): { chat: ChatRef; pane?: string } | null {
  try {
    const chat = JSON.parse(e.dataTransfer.getData(CHAT_DRAG)) as ChatRef
    if (!chat?.id) return null
    return { chat: { provider: chat.provider ?? 'claude-code', id: chat.id, title: chat.title, cwd: chat.cwd }, pane: e.dataTransfer.getData(PANE_DRAG) || undefined }
  } catch {
    return null
  }
}

let dragging = false
const listeners = new Set<(v: boolean) => void>()
const set = (v: boolean) => {
  if (dragging === v) return
  dragging = v
  listeners.forEach((f) => f(v))
}
if (typeof document !== 'undefined') {
  document.addEventListener('dragstart', (e) => {
    if (e.dataTransfer?.types.includes(CHAT_DRAG)) requestAnimationFrame(() => set(true))
  })
  for (const ev of ['dragend', 'drop'] as const) document.addEventListener(ev, () => set(false))
}

export function useChatDragging(): boolean {
  const [v, setV] = useState(dragging)
  useEffect(() => {
    listeners.add(setV)
    setV(dragging)
    return () => void listeners.delete(setV)
  }, [])
  return v
}

export function zoneAt(rect: DOMRect, x: number, y: number): Zone {
  const fx = (x - rect.left) / rect.width
  const fy = (y - rect.top) / rect.height
  const edge = Math.min(fx, 1 - fx, fy, 1 - fy)
  if (edge > 0.25) return 'center'
  if (edge === fx) return 'left'
  if (edge === 1 - fx) return 'right'
  return edge === fy ? 'top' : 'bottom'
}

type Box = { x: number; y: number; w: number; h: number }

export function layoutGroups(n: GroupNode, box: Box = { x: 0, y: 0, w: 1, h: 1 }): { leaves: { leaf: Extract<GroupNode, { kind: 'leaf' }>; box: Box }[]; splits: { split: Extract<GroupNode, { kind: 'split' }>; box: Box }[] } {
  if (n.kind === 'leaf') return { leaves: [{ leaf: n, box }], splits: [] }
  const a: Box = n.dir === 'row' ? { ...box, w: box.w * n.share } : { ...box, h: box.h * n.share }
  const b: Box = n.dir === 'row' ? { ...box, x: box.x + a.w, w: box.w - a.w } : { ...box, y: box.y + a.h, h: box.h - a.h }
  const la = layoutGroups(n.a, a)
  const lb = layoutGroups(n.b, b)
  return { leaves: [...la.leaves, ...lb.leaves], splits: [{ split: n, box }, ...la.splits, ...lb.splits] }
}
