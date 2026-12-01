import { useEffect, useRef, useState, type RefObject } from 'react'
import { loadPersistent, updatePersistent, usePersistentState } from './persist'
import { moduleCopy } from './module-copy'
import { POPOVER_SELECTOR, claimClose, isPopover } from './close-stack'
import type { FloatTarget } from './floating-chat'

export type ChatTab = FloatTarget | 'harness'
export interface ClosedTab {
  tab: ChatTab
  at: number
}
export interface TabsState {
  tabs: ChatTab[]
  active: number
  gone?: ClosedTab[]
}

export const TABS_INITIAL: TabsState = { tabs: [], active: 0 }
export const TABS_MAX = 20
export const GONE_MAX = 20
export const tabsKey = (surface: string): string => `chatTabs.${surface}`


const alias = moduleCopy('chat-tabs-alias').keep('harness', () => ({ id: null as string | null }))
export function setHarnessAlias(id: string | null): void {
  alias.id = id
}

export const tabId = (t: ChatTab): string => (t === 'harness' ? 'harness' : t.newIn ? `new:${t.newIn}` : alias.id && t.id === alias.id ? 'harness' : t.id)
export const sameTab = (a: ChatTab, b: ChatTab): boolean => tabId(a) === tabId(b)

const isTab = (t: unknown): t is ChatTab => t === 'harness' || (!!t && typeof t === 'object' && typeof (t as FloatTarget).id === 'string' && typeof (t as FloatTarget).provider === 'string')

export function tidy(s: TabsState | null | undefined): TabsState {
  const list: unknown[] = Array.isArray(s?.tabs) ? s.tabs : []
  const valid = list.filter(isTab)
  const tabs = valid.filter((t, i) => valid.findIndex((u) => sameTab(u, t)) === i)
  const want = s && Number.isInteger(s.active) ? s.active : 0
  const picked = list[want]
  const kept = isTab(picked) ? tabs.findIndex((t) => sameTab(t, picked)) : -1
  const active = kept >= 0 ? kept : tabs.length ? Math.max(0, Math.min(tabs.length - 1, want)) : 0
  const was: unknown[] = Array.isArray(s?.gone) ? s.gone : []
  const gone = was.filter((g): g is ClosedTab => !!g && typeof g === 'object' && isTab((g as ClosedTab).tab) && Number.isInteger((g as ClosedTab).at)).slice(-GONE_MAX)
  if (s && tabs.length === list.length && active === s.active && gone.length === was.length && (s.gone === undefined || Array.isArray(s.gone))) return s
  return gone.length ? { tabs, active, gone } : { tabs, active }
}

const remember = (s: TabsState, out: ClosedTab[]): ClosedTab[] => [...(s.gone ?? []), ...out].slice(-GONE_MAX)

export const canReopen = (s: TabsState): boolean => !!s.gone?.some((g) => !s.tabs.some((t) => sameTab(t, g.tab)))

export function reopened(s: TabsState): TabsState {
  const gone = (s.gone ?? []).slice()
  while (gone.length) {
    const g = gone.pop()!
    if (s.tabs.some((t) => sameTab(t, g.tab))) continue
    const at = Math.max(0, Math.min(g.at, s.tabs.length))
    return capped({ tabs: [...s.tabs.slice(0, at), g.tab, ...s.tabs.slice(at)], active: at, gone })
  }
  return s
}

export const activeTab = (s: TabsState): ChatTab | null => s.tabs[Math.min(s.active, s.tabs.length - 1)] ?? null

function capped(s: TabsState): TabsState {
  if (s.tabs.length <= TABS_MAX) return s
  const drop = s.active === 0 ? 1 : 0
  return capped({ ...s, tabs: s.tabs.filter((_, i) => i !== drop), active: s.active > drop ? s.active - 1 : s.active })
}

export function showing(s: TabsState, cur: ChatTab): TabsState {
  const at = s.tabs.findIndex((t) => sameTab(t, cur))
  if (at >= 0) return at === s.active ? s : { ...s, active: at }
  return capped({ ...s, tabs: [...s.tabs, cur], active: s.tabs.length })
}

export function opened(s: TabsState, t: ChatTab): TabsState {
  const at = s.tabs.findIndex((u) => sameTab(u, t))
  if (at >= 0) return at === s.active ? s : { ...s, active: at }
  if (!s.tabs.length) return { ...s, tabs: [t], active: 0 }
  const after = Math.min(s.active, s.tabs.length - 1) + 1
  return capped({ ...s, tabs: [...s.tabs.slice(0, after), t, ...s.tabs.slice(after)], active: after })
}

export function replaced(s: TabsState, t: ChatTab): TabsState {
  const at = s.tabs.findIndex((u) => sameTab(u, t))
  if (at >= 0) return at === s.active ? s : { ...s, active: at }
  if (!s.tabs.length) return { ...s, tabs: [t], active: 0 }
  const i = Math.min(s.active, s.tabs.length - 1)
  return { ...s, tabs: s.tabs.map((u, n) => (n === i ? t : u)), active: i }
}

function dropped(s: TabsState, i: number): TabsState {
  if (i < 0 || i >= s.tabs.length) return s
  const tabs = s.tabs.filter((_, n) => n !== i)
  const active = i < s.active ? s.active - 1 : i === s.active ? Math.min(i, tabs.length - 1) : s.active
  return { ...s, tabs, active: Math.max(0, active) }
}

export function closed(s: TabsState, i: number): TabsState {
  const out = dropped(s, i)
  return out === s ? s : { ...out, gone: remember(s, [{ tab: s.tabs[i], at: i }]) }
}

export function swapped(s: TabsState, from: ChatTab, to: ChatTab): TabsState {
  const at = s.tabs.findIndex((t) => sameTab(t, from))
  if (at < 0) return s
  const dup = s.tabs.findIndex((t) => sameTab(t, to))
  if (dup >= 0) return dropped({ ...s, active: s.active === at ? dup : s.active }, at)
  return { ...s, tabs: s.tabs.map((t, n) => (n === at ? to : t)) }
}

export function closedOthers(s: TabsState, i: number): TabsState {
  if (!s.tabs[i]) return s
  const out = s.tabs.map((tab, at) => ({ tab, at })).filter((g) => g.at !== i).reverse()
  return { tabs: [s.tabs[i]], active: 0, gone: remember(s, out) }
}

export function moved(s: TabsState, from: number, to: number): TabsState {
  if (from === to || !s.tabs[from] || to < 0 || to >= s.tabs.length) return s
  const tabs = s.tabs.slice()
  const [t] = tabs.splice(from, 1)
  tabs.splice(to, 0, t)
  const was = s.tabs[s.active]
  return { ...s, tabs, active: was ? tabs.findIndex((u) => sameTab(u, was)) : s.active }
}

export function slotIndex(s: TabsState, n: number): number {
  if (n === 9) return s.tabs.length - 1
  return n >= 1 && n <= s.tabs.length ? n - 1 : -1
}

export const isMac = (): boolean => navigator.platform.startsWith('Mac')
export const tabKey = (n: number | 'T' | 'W'): string => `${isMac() ? '⌘' : 'Ctrl+'}${n}`
export const reopenKey = (): string => (isMac() ? '⇧⌘T' : 'Ctrl+Shift+T')

export function tabKeyOf(e: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; code: string }, mac: boolean): number | 'T' | 'R' | null {
  if ((mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) || e.altKey) return null
  if (e.code === 'KeyT') return e.shiftKey ? 'R' : 'T'
  if (e.shiftKey) return null
  const m = /^Digit([1-9])$/.exec(e.code)
  return m ? Number(m[1]) : null
}


export interface ChatTabs {
  surface: string
  state: TabsState
  current: ChatTab | null
  picking: boolean
  setPicking: (on: boolean) => void
  select: (i: number) => void
  close: (i: number) => void
  closeOthers: (i: number) => void
  move: (from: number, to: number) => void
  open: (t: ChatTab) => void
  replace: (t: ChatTab) => void
  swap: (from: ChatTab, to: ChatTab) => void
  reopen: () => void
}

export const loadTabs = (surface: string): TabsState => tidy(loadPersistent<TabsState>(tabsKey(surface), TABS_INITIAL))
export const updateTabs = (surface: string, change: (s: TabsState) => TabsState): TabsState => updatePersistent<TabsState>(tabsKey(surface), TABS_INITIAL, (s) => change(tidy(s)))

export function useChatTabs(surface: string, current: ChatTab | null, show: (t: ChatTab) => void, onEmpty?: () => void, follow: 'open' | 'replace' = 'open'): ChatTabs {
  const [stored, setStored] = usePersistentState<TabsState>(tabsKey(surface), TABS_INITIAL)
  const state = tidy(stored)
  const [picking, setPicking] = useState(false)
  const showRef = useRef(show)
  showRef.current = show
  const curId = current ? tabId(current) : null
  const curRef = useRef(current)
  curRef.current = current
  useEffect(() => {
    if (curRef.current) setStored((s) => (follow === 'open' ? showing : replaced)(tidy(s), curRef.current!))
  }, [curId, setStored, follow])
  const shownId = useRef<string | null>(null)
  const committedCur = useRef(curId)
  const activeId = activeTab(state) ? tabId(activeTab(state)!) : null
  useEffect(() => {
    const was = shownId.current
    shownId.current = activeId
    const curChangedToo = committedCur.current !== curId
    if (was === null || activeId === null || activeId === curId || curChangedToo) return
    showRef.current(activeTab(state)!)
  }, [activeId]) // eslint-disable-line react-hooks/exhaustive-deps -- follows outside changes to the active tab (another window, an agent), never the first render
  useEffect(() => {
    committedCur.current = curId
  }, [curId])
  const apply = (next: (s: TabsState) => TabsState) => {
    const before = tidy(loadPersistent<TabsState>(tabsKey(surface), TABS_INITIAL))
    const after = next(before)
    if (after === before) return
    if (!after.tabs.length) {
      if (!onEmpty) return
      setStored(after)
      onEmpty?.()
      return
    }
    shownId.current = tabId(activeTab(after)!)
    setStored(after)
    const t = activeTab(after)!
    if (!curRef.current || !sameTab(t, curRef.current)) showRef.current(t)
  }
  return {
    surface,
    state,
    current,
    picking,
    setPicking,
    select: (i) => apply((s) => (s.tabs[i] && i !== s.active ? { ...s, active: i } : s)),
    close: (i) => apply((s) => closed(s, i)),
    closeOthers: (i) => apply((s) => closedOthers(s, i)),
    move: (from, to) => apply((s) => moved(s, from, to)),
    open: (t) => {
      setPicking(false)
      apply((s) => opened(s, t))
    },
    replace: (t) => apply((s) => replaced(s, t)),
    swap: (from, to) => apply((s) => swapped(s, from, to)),
    reopen: () => apply(reopened)
  }
}

export const showsHeadTabs = (tabs: ChatTabs | null | undefined): tabs is ChatTabs => !!tabs && tabs.state.tabs.length > 1

interface Surface {
  root: RefObject<HTMLElement | null> | 'window'
  tabs: { current: ChatTabs }
  at: number
}

const copy = moduleCopy('chat-tabs')
const surfaces = copy.keep('surfaces', () => new Set<Surface>())
const seq = copy.keep('seq', () => ({ n: 0 }))

const rootOf = (s: Surface): HTMLElement | null => (s.root === 'window' ? document.documentElement : s.root.current)
const shown = (el: HTMLElement): boolean => el.isConnected && (el.checkVisibility?.() ?? el.offsetParent !== null)

function surfaceFor(target: Element | null, fallback: boolean): Surface | null {
  const all = [...surfaces].filter((s) => {
    const el = rootOf(s)
    return !!el && shown(el)
  })
  const holding = target ? all.filter((s) => rootOf(s)!.contains(target)) : []
  if (holding.length) return holding.sort((a, b) => (rootOf(a)!.contains(rootOf(b)!) ? 1 : rootOf(b)!.contains(rootOf(a)!) ? -1 : b.at - a.at))[0]
  if (!fallback || (target && target !== document.body && target !== document.documentElement)) return null
  return all.sort((a, b) => b.at - a.at)[0] ?? null
}

export const mountedTabs = (): ChatTabs[] => [...surfaces].map((s) => s.tabs.current)

const describe = (s: TabsState) => ({ active: s.tabs.length ? s.active + 1 : 0, tabs: s.tabs.map(tabId), closed: (s.gone ?? []).map((g) => tabId(g.tab)).reverse() })

export function listChatTabs(): { surface: string; mounted: boolean; active: number; tabs: string[]; closed: string[] }[] {
  const mounted = new Map(mountedTabs().map((t) => [t.surface, t]))
  const stored: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k?.startsWith('neurath.chatTabs.')) stored.push(k.slice('neurath.chatTabs.'.length))
  }
  return [...new Set([...mounted.keys(), ...stored])].sort().map((surface) => ({ surface, mounted: mounted.has(surface), ...describe(loadTabs(surface)) }))
}

export function chatTabAct(surface: string, action: 'select' | 'close' | 'open' | 'picker' | 'reopen', arg?: number | ChatTab): { surface: string; active: number; tabs: string[]; closed: string[] } {
  const live = mountedTabs().find((t) => t.surface === surface)
  const s = loadTabs(surface)
  if (!live && !s.tabs.length && !s.gone?.length && action !== 'open') throw new Error(`No chat surface ${surface}; ui.chatTabs lists them`)
  const n = typeof arg === 'number' ? arg - 1 : s.active
  if ((action === 'select' || action === 'close') && !s.tabs[n]) throw new Error(`${surface} has ${s.tabs.length} tab${s.tabs.length === 1 ? '' : 's'}; n counts from 1`)
  if (action === 'reopen') {
    if (!canReopen(s)) throw new Error(`${surface} has no closed tab to reopen`)
    if (live) live.reopen()
    else updateTabs(surface, reopened)
  } else if (action === 'picker') {
    if (!live) throw new Error(`${surface} isn’t shown in this window, so its picker can’t open here`)
    live.setPicking(true)
  } else if (action === 'open') {
    if (!arg || typeof arg === 'number') throw new Error('open takes the agent to open')
    if (live) live.open(arg)
    else updateTabs(surface, (x) => opened(x, arg))
  } else if (action === 'select') {
    if (live) live.select(n)
    else updateTabs(surface, (x) => ({ ...x, active: n }))
  } else {
    if (live) live.close(n)
    else if (s.tabs.length < 2) throw new Error(`That is ${surface}’s last tab: close the chat itself instead`)
    else updateTabs(surface, (x) => closed(x, n))
  }
  return { surface, ...describe(loadTabs(surface)) }
}

export function useTabKeys(root: RefObject<HTMLElement | null> | 'window' | null, tabs: ChatTabs): void {
  const latest = useRef(tabs)
  latest.current = tabs
  useEffect(() => {
    if (!root) return
    const entry: Surface = { root, tabs: latest, at: ++seq.n }
    surfaces.add(entry)
    return () => void surfaces.delete(entry)
  }, [root])
}

function popoverOpen(): boolean {
  return [...document.querySelectorAll<HTMLElement>(POPOVER_SELECTOR)].some((el) => !el.matches('.chat-tabs-picker, .chat-tabs-picker *') && isPopover(el) && (el.checkVisibility?.() ?? el.offsetParent !== null))
}

const touch = (e: Event): void => {
  const t = e.target instanceof Element ? e.target : null
  if (!t) return
  for (const s of surfaces) if (rootOf(s)?.contains(t)) s.at = ++seq.n
}

const onKey = (e: KeyboardEvent): void => {
  if (e.defaultPrevented || e.isComposing) return
  const key = tabKeyOf(e, isMac())
  if (key === null) return
  const s = surfaceFor(document.activeElement, true)
  if (!s) return
  const tabs = s.tabs.current
  if (key === 'R' && !canReopen(tabs.state)) return
  e.preventDefault()
  e.stopPropagation()
  if (e.repeat) return
  if (key === 'R') return tabs.reopen()
  if (key === 'T') return tabs.setPicking(!tabs.picking)
  const i = slotIndex(tabs.state, key)
  if (i >= 0) tabs.select(i)
}

const closeTab = (): string | null => {
  if (popoverOpen()) return null
  const tabs = surfaceFor(document.activeElement, true)?.tabs.current
  if (!tabs) return null
  if (tabs.picking) {
    tabs.setPicking(false)
    return `${tabs.surface} picker`
  }
  if (tabs.state.tabs.length < 2) return null
  tabs.close(tabs.state.active)
  return `${tabs.surface} tab`
}

const unclaim = claimClose(closeTab)
window.addEventListener('keydown', onKey, true)
window.addEventListener('pointerdown', touch, true)
window.addEventListener('focusin', touch, true)
copy.onReplace(() => {
  unclaim()
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('pointerdown', touch, true)
  window.removeEventListener('focusin', touch, true)
})
