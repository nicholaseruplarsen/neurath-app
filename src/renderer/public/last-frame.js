;(() => {
  const KEY = 'neurath.last-frame'
  const FRESH_MS = 15_000
  const MAX_CHARS = 2_800_000
  const SKIP = 'script, vite-error-overlay, #last-frame'
  const LIVE = 'webview, iframe, video, audio, object, embed'

  function copyOf(el, view) {
    const r = el.getBoundingClientRect()
    if (!el.getClientRects().length) {
      const none = document.createElement(el.tagName)
      none.style.display = 'none'
      return none
    }
    if (r.bottom < 0 || r.top > view.h || r.right < 0 || r.left > view.w) {
      const box = document.createElement(el.tagName)
      const m = getComputedStyle(el)
      box.style.cssText = `box-sizing: border-box; width: ${r.width}px; height: ${r.height}px; margin: ${m.margin}; flex: none; visibility: hidden; position: ${m.position === 'static' || m.position === 'relative' ? 'relative' : m.position}; top: ${m.top}; left: ${m.left}; right: ${m.right}; bottom: ${m.bottom};`
      return box
    }
    if (el.matches(LIVE)) {
      const stand = document.createElement('div')
      stand.className = el.className
      stand.style.cssText = el.style.cssText
      return stand
    }
    const copy = el.cloneNode(el instanceof SVGElement)
    if (el.scrollTop || el.scrollLeft) copy.setAttribute('data-last-frame-scroll', `${el.scrollTop},${el.scrollLeft},${el.scrollHeight - el.clientHeight - el.scrollTop}`)
    if (copy.id) {
      copy.setAttribute('data-last-frame-id', copy.id)
      copy.removeAttribute('id')
    }
    if (el instanceof HTMLTextAreaElement) copy.textContent = el.value
    else if (el instanceof HTMLInputElement && el.type !== 'password') copy.setAttribute('value', el.value)
    if (el instanceof SVGElement || el instanceof HTMLTextAreaElement) return copy
    for (const child of el.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        if (!child.matches(SKIP)) copy.appendChild(copyOf(child, view))
      } else if (child.nodeType === Node.TEXT_NODE) copy.appendChild(child.cloneNode())
    }
    return copy
  }

  function save() {
    try {
      sessionStorage.removeItem(KEY)
      const root = document.getElementById('root')
      if (!root || !root.childElementCount || document.querySelector('vite-error-overlay')) return
      const view = { w: innerWidth, h: innerHeight }
      const body = [...document.body.children].filter((el) => !el.matches(SKIP)).map((el) => copyOf(el, view).outerHTML)
      const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n')
      const theme = document.documentElement.dataset.theme ?? null
      const text = JSON.stringify({ at: Date.now(), path: location.pathname, theme, count: root.getElementsByTagName('*').length, css, body: body.join('') })
      if (text.length <= MAX_CHARS) sessionStorage.setItem(KEY, text)
    } catch {
    }
  }

  function theme() {
    try {
      const v = localStorage.getItem('harness.theme')
      if (v === 'light' || v === 'dark') return v
    } catch {}
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }

  function restore() {
    let s = null
    try {
      s = JSON.parse(sessionStorage.getItem(KEY) ?? 'null')
      sessionStorage.removeItem(KEY)
    } catch {}
    if (!s || Date.now() - s.at > FRESH_MS || s.path !== location.pathname) s = null
    document.documentElement.dataset.theme = s?.theme ?? theme()
    if (!s) return
    const style = document.createElement('style')
    style.id = 'last-frame-style'
    style.textContent = `${s.css}\n#last-frame *, #last-frame *::before, #last-frame *::after { animation: none !important; transition: none !important; caret-color: transparent !important; overflow-anchor: none !important; }\n#last-frame [data-last-frame-id='root'] { height: 100%; }`
    document.head.appendChild(style)
    const ghost = document.createElement('div')
    ghost.id = 'last-frame'
    ghost.setAttribute('aria-hidden', 'true')
    ghost.inert = true
    ghost.style.cssText = 'position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; overflow: hidden; overflow-anchor: none; background: var(--bg);'
    ghost.innerHTML = s.body
    document.body.appendChild(ghost)
    const scrolled = [...ghost.querySelectorAll('[data-last-frame-scroll]')].map((el) => [el, ...el.getAttribute('data-last-frame-scroll').split(',').map(Number)])
    const scroll = () => {
      for (const [el, top, left, fromEnd] of scrolled) {
        el.scrollTop = fromEnd < 2 ? el.scrollHeight : top
        el.scrollLeft = left
      }
    }
    scroll()

    const root = document.getElementById('root')
    const started = performance.now()
    let count = 0
    let since = started
    let gone = false
    const go = () => {
      if (gone) return
      gone = true
      clearInterval(timer)
      for (const type of ['keydown', 'wheel']) window.removeEventListener(type, go, true)
      if (!swallowing) for (const type of CLICK) window.removeEventListener(type, swallow, true)
      ghost.style.transition = 'opacity var(--dur, 150ms) var(--ease, ease-out)'
      ghost.style.opacity = '0'
      const end = () => {
        ghost.remove()
        style.remove()
      }
      ghost.addEventListener('transitionend', end, { once: true })
      setTimeout(end, 500)
    }
    const timer = setInterval(() => {
      scroll()
      const now = performance.now()
      const n = root ? root.getElementsByTagName('*').length : 0
      if (n !== count) {
        count = n
        since = now
      }
      const settled = now - since
      if (document.querySelector('vite-error-overlay')) return go()
      if (n >= s.count * 0.8 && settled >= 80) return go()
      if (n > 0 && now - started > 2500 && settled >= 400) return go()
      if (now - started > 4000) go()
    }, 40)
    for (const type of ['keydown', 'wheel']) window.addEventListener(type, go, true)
    const CLICK = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu']
    let swallowing = false
    const swallow = (e) => {
      if (e.type === 'pointerdown' && !gone) {
        swallowing = true
        go()
        setTimeout(() => {
          swallowing = false
          for (const type of CLICK) window.removeEventListener(type, swallow, true)
        }, 700)
      }
      if (!swallowing) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.type === 'click' || e.type === 'contextmenu') swallowing = false
    }
    for (const type of CLICK) window.addEventListener(type, swallow, true)
  }

  restore()
  window.addEventListener('pagehide', save)
})()
