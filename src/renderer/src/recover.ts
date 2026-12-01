const hot = import.meta.hot
const reloadFor = (why: string): void => {
  try {
    sessionStorage.setItem('neurath.loadWhy', why)
  } catch {
  }
  location.reload()
}
if (hot) {
  const dead = (): boolean => document.readyState === 'complete' && !document.getElementById('root')?.childElementCount
  let reloading = false
  const revive = (): void => {
    if (reloading || !dead()) return
    reloading = true
    setTimeout(() => reloadFor('revive'), 300)
  }
  hot.on('vite:beforeUpdate', revive)
  hot.on('vite:afterUpdate', revive)
  hot.on('neurath:live-held', revive)
  const tag = (why: string | null): void => {
    try {
      if (why) sessionStorage.setItem('neurath.loadWhy', why)
      else if (sessionStorage.getItem('neurath.loadWhy') === 'ws-lost') sessionStorage.removeItem('neurath.loadWhy')
    } catch {
    }
  }
  hot.on('vite:ws:disconnect', () => tag('ws-lost'))
  hot.on('vite:ws:connect', () => tag(null))

  const QUIET_MS = 2_000
  let pending: string | null = null
  let lastUpdate = 0
  let loaded: string | null = null
  let asking = false
  let asked = 0
  const waiters = new Map<number, (fp: string | null) => void>()
  hot.on('neurath:fingerprint', (d: { id?: number; fp?: string | null } | undefined) => {
    const done = waiters.get(Number(d?.id))
    waiters.delete(Number(d?.id))
    done?.(d?.fp ?? null)
  })
  const fingerprint = (): Promise<string | null> => {
    const id = ++asked
    return new Promise((done) => {
      waiters.set(id, done)
      hot.send('neurath:fingerprint?', { id })
      setTimeout(() => waiters.delete(id) && done(null), 5_000)
    })
  }
  void fingerprint().then((fp) => (loaded ??= fp))
  let lastInput = Date.now()
  let pointers = 0
  let dragging = false
  for (const type of ['keydown', 'pointerdown', 'wheel', 'touchstart', 'input'])
    window.addEventListener(type, () => (lastInput = Date.now()), { capture: true, passive: true })
  window.addEventListener('pointerdown', () => pointers++, { capture: true, passive: true })
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => (pointers = Math.max(0, pointers - 1)), { capture: true, passive: true })
  window.addEventListener('blur', () => (pointers = 0))
  window.addEventListener('dragstart', () => (dragging = true), { capture: true })
  for (const type of ['dragend', 'drop']) window.addEventListener(type, () => (dragging = false), { capture: true })
  const filled = (el: Element | null): boolean =>
    el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && /^(text|search|url|email|)$/.test(el.type))
      ? el.value.trim() !== ''
      : el instanceof HTMLElement && el.isContentEditable && (el.textContent ?? '').trim() !== ''
  const busy = (): boolean =>
    pointers > 0 ||
    dragging ||
    filled(document.activeElement) ||
    [...document.querySelectorAll('.composer textarea')].some(filled) ||
    !!document.querySelector('[role="menu"], [aria-modal="true"], .slash-list') ||
    !(document.getSelection()?.isCollapsed ?? true)
  const inEmbeddedPage = (): boolean => /^(WEBVIEW|IFRAME)$/.test(document.activeElement?.tagName ?? '')
  const idle = (): boolean => document.hidden || (!document.hasFocus() && !inEmbeddedPage() && Date.now() - lastInput > 30_000)
  const away = (): boolean => idle() && !busy()
  let heldSince = 0
  let lastHeld = 0
  const announce = (): void => {
    heldSince = pending ? heldSince || Date.now() : 0
    if (pending) lastHeld = Date.now()
    window.dispatchEvent(new CustomEvent('neurath:reload-held', { detail: pending }))
  }
  const tryReload = (): void => {
    if (!pending || reloading || asking || !(dead() || away())) return
    const why = pending
    if (dead() || !why.startsWith('vite:')) {
      reloading = true
      return reloadFor(why)
    }
    if (Date.now() - lastUpdate < QUIET_MS) return
    asking = true
    void fingerprint().then((fp) => {
      asking = false
      if (pending !== why || reloading) return
      if (fp && loaded && fp === loaded) {
        pending = null
        announce()
        console.info(`[neurath] ${why}: the code on disk is what this page loaded; no reload.`)
        return
      }
      reloading = true
      reloadFor(why)
    })
  }
  hot.on('vite:beforeUpdate', () => (lastUpdate = Date.now()))
  const reloadFramesOf = (path: string): boolean => {
    const page = path.replace(/^\/?public\//, '')
    if (page === path) return false
    for (const f of document.querySelectorAll('iframe')) {
      const src = f.getAttribute('src') ?? ''
      if (src.replace(/^\.?\//, '') === page) {
        try {
          f.contentWindow?.location.reload()
        } catch {
          f.src = src
        }
      }
    }
    console.info(`[neurath] ${path} changed: reloaded the frames that show it, not the window.`)
    return true
  }
  hot.on('neurath:full-reload', (d: { path?: string } | undefined) => {
    if (d?.path && reloadFramesOf(d.path)) return
    pending = `vite:${d?.path ?? '*'}`
    lastUpdate = Date.now()
    announce()
    console.info(`[neurath] ${d?.path ?? 'a change'} needs a full reload; it waits until the window is away (hidden, or unfocused 30 s without input), or "update ready" is clicked.`)
    setTimeout(tryReload, QUIET_MS + 50)
  })
  const api = window as unknown as {
    __neurathReloadWhenIdle?: (why: string) => boolean
    __neurathReload?: { pending: () => string | null; since: () => number; last: () => number; now: () => void }
  }
  api.__neurathReloadWhenIdle = (why) => {
    pending = why
    announce()
    tryReload()
    checkLater()
    return true
  }
  api.__neurathReload = {
    pending: () => pending,
    since: () => heldSince,
    last: () => lastHeld,
    now: () => {
      if (!pending || reloading) return
      reloading = true
      reloadFor(pending)
    }
  }
  const DEAF_AFTER_MS = 20_000
  const PROBE_EVERY_MS = 5_000
  let socketLostAt = 0
  let lastProbe = 0
  hot.on('vite:ws:disconnect', () => (socketLostAt ||= Date.now()))
  hot.on('vite:ws:connect', () => (socketLostAt = 0))
  const holdReloadWhenDeafToUpdates = (): void => {
    if (!socketLostAt || pending || document.hidden || Date.now() - socketLostAt < DEAF_AFTER_MS || Date.now() - lastProbe < PROBE_EVERY_MS) return
    lastProbe = Date.now()
    void fetch('/@vite/client', { method: 'HEAD', cache: 'no-store' })
      .then((r) => r.ok, () => false)
      .then((serverUp) => {
        if (!serverUp || !socketLostAt || pending) return
        pending = 'ws-lost: hot reload lost the dev server and did not reconnect'
        announce()
        tryReload()
      })
  }
  const HEAP_RELOAD_BYTES = 1.5 * 1024 ** 3
  const heapUsed = (): number => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0
  const reloadBigHeapWhileAway = (): void => {
    if (reloading || pending || heapUsed() < HEAP_RELOAD_BYTES || !idle() || busy()) return
    reloading = true
    reloadFor(`heap: ${Math.round(heapUsed() / 1024 ** 2)} MB of JS heap from hot updates, reloaded while the window was away`)
  }
  const CHECK_MS = 1000
  const QUIET_CHECK_MS = 10_000
  let check: ReturnType<typeof setTimeout> | null = null
  const checkLater = (): void => {
    if (check) clearTimeout(check)
    check = setTimeout(() => {
      tryReload()
      holdReloadWhenDeafToUpdates()
      reloadBigHeapWhileAway()
      checkLater()
    }, pending || socketLostAt ? CHECK_MS : QUIET_CHECK_MS)
  }
  checkLater()
  hot.on('neurath:full-reload', checkLater)
  hot.on('vite:ws:disconnect', checkLater)
  document.addEventListener('visibilitychange', tryReload)
}

{
  let last = ''
  const empty = (): boolean => !document.getElementById('root')?.childElementCount
  const note = (what: string): void => {
    if (/WebSocket closed without opened|\[vite\]/.test(what)) return
    last = what
    setTimeout(check, 1000)
  }
  const show = (): void => {
    let box = document.getElementById('boot-error')
    if (!box) {
      box = document.createElement('div')
      box.id = 'boot-error'
      box.setAttribute('role', 'alert')
      box.style.cssText =
        'position:fixed;inset:0;padding:max(24px,env(safe-area-inset-top)) 20px 24px;overflow:auto;font:15px/1.45 -apple-system,system-ui,sans-serif;color:#e8e8e6;background:#141414;white-space:pre-wrap;word-break:break-word;z-index:2147483647'
      document.body.appendChild(box)
    }
    const title = document.createElement('div')
    title.style.cssText = 'font-weight:600;font-size:17px;margin-bottom:8px'
    title.textContent = 'Neurath didn’t start'
    const body = document.createElement('div')
    body.textContent = last || 'Nothing rendered within 15 s, and no error was reported.'
    const hint = document.createElement('div')
    hint.style.cssText = 'margin-top:14px;color:#9a9a96'
    hint.textContent = 'Reload to try again. If it stays, send this screen to an agent.'
    const again = document.createElement('button')
    again.textContent = 'Reload'
    again.style.cssText = 'margin-top:16px;padding:10px 18px;font:inherit;color:#141414;background:#e8e8e6;border:0;border-radius:8px'
    again.onclick = () => location.reload()
    box.replaceChildren(title, body, hint, again)
  }
  const check = (): void => {
    if (document.readyState !== 'complete') return
    if (empty()) show()
    else document.getElementById('boot-error')?.remove()
  }
  window.addEventListener('error', (e) => {
    const el = e.target as HTMLElement | null
    if (el && el !== (window as unknown as HTMLElement) && 'tagName' in el) {
      const src = (el as HTMLScriptElement).src || (el as HTMLLinkElement).href
      if (el.tagName === 'SCRIPT') note(`A script didn’t load: ${src ? new URL(src).pathname : '(inline)'}`)
      return
    }
    note(e.error instanceof Error ? `${e.error.name}: ${e.error.message}` : e.message || 'An error with no message')
  }, true)
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as unknown
    note(r instanceof Error ? `${r.name}: ${r.message}` : String(r))
  })
  window.addEventListener('load', () => setTimeout(check, 15_000))
  new MutationObserver(() => !empty() && document.getElementById('boot-error')?.remove()).observe(
    document.getElementById('root') ?? document.body,
    { childList: true }
  )
}
