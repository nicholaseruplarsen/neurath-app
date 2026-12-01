import { confirmWhy, tierOf } from '../../../shared/control'

const MAIN = 'main, [role="main"], .app-main, #root'
const CONTROL = 'button, a[href], [role="tab"], [role="button"], [role="menuitem"], [role="option"], [role="treeitem"], summary, input[type="checkbox"], input[type="radio"]'
const RISKY = /\b(delete|remove|archive|discard|stop|kill|send|merge|ship|release|publish|reset|clear|close all|rent|terminate|destroy|undo)\b/i

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
const labelOf = (el: Element) => norm(el.getAttribute('aria-label') || el.getAttribute('title') || (el as HTMLElement).innerText || el.textContent)
const visible = (el: Element) => {
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth
}
const root = (): Element => document.querySelector(MAIN) ?? document.body

function scrollerOf(el: Element | null): HTMLElement {
  for (let e = el as HTMLElement | null; e; e = e.parentElement) {
    const s = getComputedStyle(e)
    if (/(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4) return e
  }
  return (document.scrollingElement as HTMLElement) ?? document.body
}

function biggestScroller(): HTMLElement {
  let best: HTMLElement | null = null
  for (const e of root().querySelectorAll<HTMLElement>('*')) {
    if (e.scrollHeight <= e.clientHeight + 4 || !visible(e)) continue
    if (!/(auto|scroll)/.test(getComputedStyle(e).overflowY)) continue
    if (!best || e.clientHeight * e.clientWidth > best.clientHeight * best.clientWidth) best = e
  }
  return best ?? scrollerOf(root())
}

const HEADINGS = 'h1, h2, h3, h4, h5, h6, [role="heading"]'
function headingMatching(text: string): HTMLElement | null {
  const q = text.toLowerCase().replace(/^#+\s*/, '')
  const all = [...document.querySelectorAll<HTMLElement>(HEADINGS)]
  return all.find((h) => norm(h.textContent).toLowerCase() === q) ?? all.find((h) => norm(h.textContent).toLowerCase().includes(q)) ?? (document.getElementById(q.replace(/\s+/g, '-')) as HTMLElement | null)
}

export async function waitFor<T>(find: () => T | null, ms = 4000): Promise<T | null> {
  const end = performance.now() + ms
  for (;;) {
    const hit = find()
    if (hit || performance.now() > end) return hit
    await new Promise((r) => setTimeout(r, 100))
  }
}

export async function scrollToSection(section: string): Promise<{ section: string }> {
  const h = await waitFor(() => headingMatching(section))
  if (!h) {
    const have = [...document.querySelectorAll(HEADINGS)].map((x) => norm(x.textContent)).filter(Boolean).slice(0, 30)
    throw new Error(`No heading “${section}” on this screen; its headings: ${have.join(' · ') || 'none'}`)
  }
  h.scrollIntoView({ block: 'start' })
  return { section: norm(h.textContent) }
}

export async function scrollTo(to: unknown): Promise<{ scrollTop: number; scrollHeight: number; section?: string }> {
  if (typeof to === 'string' && to.trim() && !['top', 'up', 'down'].includes(to.trim())) {
    const t = to.trim()
    let el: Element | null = null
    try {
      el = document.querySelector(t)
    } catch {}
    if (el) {
      el.scrollIntoView({ block: 'start' })
      const s = scrollerOf(el)
      return { scrollTop: Math.round(s.scrollTop), scrollHeight: s.scrollHeight }
    }
    const { section } = await scrollToSection(t)
    const s = scrollerOf(headingMatching(t))
    return { scrollTop: Math.round(s.scrollTop), scrollHeight: s.scrollHeight, section }
  }
  const s = biggestScroller()
  if (to === 'top') s.scrollTop = 0
  else if (to === 'up' || to === 'down') s.scrollTop += (to === 'up' ? -0.85 : 0.85) * s.clientHeight
  else if (typeof to === 'number' && Number.isFinite(to)) s.scrollTop = to
  else throw new Error("to is 'top', 'up', 'down', a pixel offset, a heading’s text or a CSS selector")
  return { scrollTop: Math.round(s.scrollTop), scrollHeight: s.scrollHeight }
}

export async function clickControl(label: unknown, within?: unknown): Promise<{ clicked: string; screen: string }> {
  if (typeof label !== 'string' || !label.trim()) throw new Error('label is the control’s text, aria-label or title')
  const q = label.trim().toLowerCase()
  const scope = typeof within === 'string' && within.trim() ? document.querySelector(within.trim()) : document.body
  if (!scope) throw new Error(`No element matches ${within}`)
  const controls = [...scope.querySelectorAll(CONTROL)].filter(visible)
  const hit = controls.find((c) => labelOf(c).toLowerCase() === q) ?? controls.find((c) => labelOf(c).toLowerCase().startsWith(q)) ?? controls.find((c) => labelOf(c).toLowerCase().includes(q))
  if (!hit) throw new Error(`No visible control labelled “${label}”; ui.look lists them`)
  const name = labelOf(hit)
  const action = hit.getAttribute('data-action')
  if (action) {
    const tier = tierOf(action, [])
    if (tier !== 'read' && tier !== 'act') throw new Error(`“${name}” runs ${action}, which ${tier === 'confirm' ? `needs Owner’s go-ahead (${confirmWhy(action) ?? 'confirm tier'}): call it through app_call with user_said` : 'is left out of app_call'}`)
  } else if (RISKY.test(name) || hit.closest('.danger, [data-danger]') || hit.classList.contains('danger')) {
    throw new Error(`“${name}” looks destructive or outward-facing; ui.click only does what is safe to click. Use the backend method through app_call (app_methods lists it), which checks its tier`)
  }
  if ((hit as HTMLButtonElement).disabled || hit.getAttribute('aria-disabled') === 'true') throw new Error(`“${name}” is disabled${hit.getAttribute('title') ? `: ${hit.getAttribute('title')}` : ''}`)
  ;(hit as HTMLElement).scrollIntoView({ block: 'nearest' })
  ;(hit as HTMLElement).click()
  return { clicked: name.slice(0, 120), screen: window.location.hash.replace(/^#\/?/, '') || 'harness' }
}

export function look(max = 6000): unknown {
  const s = biggestScroller()
  const headings = [...document.querySelectorAll(HEADINGS)].filter(visible).map((h) => norm(h.textContent)).filter(Boolean).slice(0, 40)
  const tabs = [...document.querySelectorAll('[role="tab"]')].filter(visible).map((t) => `${labelOf(t)}${t.getAttribute('aria-selected') === 'true' ? ' (on)' : ''}`)
  const controls = [...new Set([...root().querySelectorAll(CONTROL)].filter(visible).map(labelOf).filter((l) => l && l.length <= 60))].slice(0, 80)
  const text = norm((s as HTMLElement).innerText ?? '').slice(0, Math.max(500, Math.min(20000, max)))
  return {
    screen: window.location.hash.replace(/^#\/?/, '') || 'harness',
    title: document.title,
    scroll: { top: Math.round(s.scrollTop), height: s.scrollHeight, view: s.clientHeight },
    headings,
    tabs,
    controls,
    text
  }
}
