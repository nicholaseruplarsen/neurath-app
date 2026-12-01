export function installRunlogMemory() {
  const key = 'neurath.runlog.view'
  type Memory = { route?: string; fields?: Record<string, string>; buttons?: Record<string, string>; root?: string }
  let saved: Memory = {}
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (value && typeof value === 'object') saved = value
  } catch { }
  const fields = [
    'input[aria-label="Filter roots"]',
    'input[aria-label="Find agents"]',
    'input[aria-label="Find rooms"]',
    'select[aria-label="Group agents by"]',
    '.mention-field textarea'
  ]
  const groups = ['[aria-label="Sort roots"]', '[aria-label="Active in the last"]']
  const restored = new WeakSet<Element>()
  let applying = false
  let rootRestored = false
  const store = () => {
    try {
      const next = JSON.stringify(saved)
      if (localStorage.getItem(key) !== next) localStorage.setItem(key, next)
    } catch { }
  }
  const rootName = (el: Element) => el.querySelector('.roots-ref')?.textContent?.trim() || el.querySelector('.roots-title')?.textContent?.trim() || ''
  const route = () => (location.hash.startsWith('#/') ? location.hash : location.pathname.startsWith('/trax/') ? `#/${location.pathname.slice(6)}${location.search}` : '')
  const inConsole = () => route().startsWith('#/console')

  const restore = () => {
    applying = true
    let changed = false
    for (const selector of fields) {
      if (selector === '.mention-field textarea' && (!inConsole() || document.querySelector('[role="dialog"]'))) continue
      const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector)
      if (!el || restored.has(el)) continue
      restored.add(el)
      const value = saved.fields?.[selector]
      if (typeof value !== 'string') continue
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value)
      changed = true
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
    }
    for (const selector of groups) {
      const el = document.querySelector(selector)
      if (!el || restored.has(el)) continue
      restored.add(el)
      const label = saved.buttons?.[selector]
      const button = [...el.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((b) => b.textContent?.trim() === label)
      if (button && button.getAttribute('aria-pressed') !== 'true') { changed = true; button.click() }
    }
    if (!rootRestored && saved.root) {
      const option = [...document.querySelectorAll<HTMLElement>('.roots-list [role="option"]')].find((el) => rootName(el) === saved.root)
      if (option) { changed = true; rootRestored = true; option.click() }
    }
    applying = false
    return changed
  }
  const capture = () => {
    for (const selector of fields) {
      if (selector === '.mention-field textarea' && (!inConsole() || document.querySelector('[role="dialog"]'))) continue
      const el = document.querySelector<HTMLInputElement>(selector)
      if (el && restored.has(el)) (saved.fields ??= {})[selector] = el.value
    }
    for (const selector of groups) {
      const el = document.querySelector(selector)
      const label = el?.querySelector('[aria-pressed="true"]')?.textContent?.trim()
      if (el && restored.has(el) && label) (saved.buttons ??= {})[selector] = label
    }
    store()
  }
  document.addEventListener('input', () => { if (!applying) capture() })
  document.addEventListener('change', () => { if (!applying) capture() })
  document.addEventListener('click', (event) => {
    if (applying || !(event.target instanceof Element)) return
    const root = event.target.closest('.roots-list [role="option"]')
    if (root) { saved.root = rootName(root); rootRestored = true; store() }
    const button = event.target.closest('button')
    if (button?.getAttribute('aria-label') === 'Close peek') { delete saved.root; rootRestored = true; store() }
    queueMicrotask(capture)
  })
  if (['', '#/', '#/graph'].includes(route()) && saved.route?.startsWith('#/') && saved.route !== '#/') location.hash = saved.route
  const onRoute = () => { rootRestored = false; saved.route = route(); store() }
  for (const type of ['hashchange', 'popstate', 'runlog:routechange']) window.addEventListener(type, onRoute)
  window.addEventListener('pagehide', capture)
  let queued = false
  const settle = () => { queued = false; if (!restore()) capture() }
  new MutationObserver(() => {
    if (queued) return
    queued = true
    setTimeout(settle, 250)
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed'] })
  restore()
}

export function setRunlogTheme(theme: 'light' | 'dark') {
  const button = document.querySelector<HTMLButtonElement>(`button[aria-label="Switch to ${theme} theme"]`)
  if (button) button.click()
  localStorage.setItem('runlog.theme', theme)
  document.documentElement.dataset.theme = theme
}

export const RUNLOG_SIDEBAR_RIGHT_CSS = `
.app { direction: rtl; }
.app > * { direction: ltr; }
`
