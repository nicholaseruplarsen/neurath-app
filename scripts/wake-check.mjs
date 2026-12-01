#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withBrowser } from './headless.mjs'
import { STUB, stubChat, stubRoutes } from './send-check.mjs'

const WARM_MS = Number(process.env.WAKE_WARM_MS) || 35_000
const HIDDEN_MS = Number(process.env.WAKE_HIDDEN_MS) || 20_000
const SENDS = [300, 2000, 4000]
const OPEN_AT_MS = 3000
const OTHER = 'wake-check-stub'

const VISIBILITY = () => {
  const hidden = () => sessionStorage.getItem('wake-check.hidden') === '1'
  Object.defineProperty(document, 'hidden', { configurable: true, get: hidden })
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden() ? 'hidden' : 'visible') })
  document.hasFocus = () => !hidden()
  localStorage.setItem('neurath.harness.grid', 'true')
  window.__setHidden = (h) => {
    sessionStorage.setItem('wake-check.hidden', h ? '1' : '0')
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event(h ? 'blur' : 'focus'))
  }
  const frames = (window.__wakeFrames = [])
  let last = performance.now()
  const tick = (t) => {
    if (t - last > 50) frames.push({ at: last, ms: Math.round(t - last) })
    last = t
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  window.__sending = []
  let since = 0
  const look = () => {
    const on = !!document.querySelector('[title="Sending…"], [placeholder="Sending…"], .t-send-note:not(.is-error)')
    const t = performance.now()
    if (on && !since) since = t
    if (!on && since) {
      window.__sending.push(Math.round(t - since))
      since = 0
    }
  }
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['title', 'placeholder', 'class'] })
}

async function run(browser, url) {
  const ctx = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const chat = stubChat('idle')
  chat.opened = false
  const shown = { send: (t) => chat.send(t), view: () => chat.view(), live: () => chat.live(), status: () => chat.status(), scenario: 'idle', get opened() { return chat.opened }, set opened(v) { chat.opened = v } }
  const cheap = (route) => route.fetch({ postData: JSON.stringify({ method: 'settings.get', args: [], client: 'headless' }) }).catch(() => undefined)
  await stubRoutes(page, shown, true, (route, method) => (method === 'agent.liveWait' ? new Promise((r) => setTimeout(r, 1500)) : method === 'agent.send' ? Promise.resolve() : cheap(route)))
  await page.route('**/__bridge/call', (route) => (/"method":"(inbox\.read|agent\.markRead)"/.test(route.request().postData() ?? '') ? route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"value":null}' }) : route.fallback()))
  const other = stubChat('idle')
  const otherView = () => {
    const v = other.view()
    return { ...v, status: { ...v.status, sessionId: OTHER, transcriptId: OTHER }, items: v.items.map((i) => ({ ...i, text: `Second stub. ${i.text}` })) }
  }
  const inboxRow = (id, name) => ({ id, name, hue: 120, model: null, kind: 'chat', role: 'SWE', doing: null, latest: null, unread: 0, state: 'idle', scope: null, cwd: '/tmp', at: new Date().toISOString() })
  await page.route('**/__bridge/call', async (route) => {
    let b = {}
    try { b = JSON.parse(route.request().postData() ?? '{}') } catch {}
    const args = b.args ?? []
    const ok = (value) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, value }) })
    if (b.method === 'poll.ifChanged' && args[0] === 'inbox.view') {
      const res = await route.fetch({ postData: JSON.stringify({ method: b.method, args: [args[0], args[1]] }) }).catch(() => null)
      const j = res ? await res.json().catch(() => null) : null
      const v = j?.value?.value
      if (v?.rows) for (const [id, name] of [[STUB, 'Send check'], [OTHER, 'Wake check']]) if (!v.rows.some((r) => r.id === id)) v.rows.push(inboxRow(id, name))
      if (j?.value) j.value.hash = `wake-check-${Date.now()}`
      return j ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(j) }) : route.abort()
    }
    if (!JSON.stringify(args).includes(OTHER)) return route.fallback()
    if (b.method === 'agent.openChat') return ok(otherView().status)
    if (b.method === 'agent.send') return route.abort()
    if (b.method === 'poll.ifChanged' && args[0] === 'agent.view') {
      await cheap(route)
      const v = otherView()
      const hash = `o${JSON.stringify(v).length}`
      return ok(args[2] === hash ? { hash } : { hash, value: v })
    }
    if (b.method === 'agent.view') return ok(otherView())
    if (b.method === 'agent.liveWait') {
      await new Promise((r) => setTimeout(r, 1500))
      return ok({ hash: `l${Date.now()}`, value: null })
    }
    if (b.method === 'poll.ifChanged') return ok({ hash: 'none', value: null })
    if (b.method === 'agent.claudeOptions') return ok({ managed: true, model: '', fallback: null })
    return ok(null)
  })
  const calls = []
  let t0 = 0
  page.on('request', (r) => {
    if (!r.url().endsWith('/__bridge/call')) return
    let b = {}
    try { b = JSON.parse(r.postData() ?? '{}') } catch {}
    const inner = b.method === 'poll.ifChanged' ? (b.args?.[0] ?? '?') : b.method
    const args = b.method === 'poll.ifChanged' ? b.args?.[1] : b.args
    const c = { at: Date.now() - t0, method: inner, args: JSON.stringify(args ?? []).slice(0, 80), ms: null }
    calls.push(c)
    r.response().then(() => (c.ms = Date.now() - t0 - c.at), () => undefined)
  })
  await page.addInitScript(VISIBILITY)
  await page.goto(`${url.replace(/#.*$/, '')}#/`, { waitUntil: 'load' })
  const showing = (second) => page.waitForFunction((s) => {
    const msgs = [...document.querySelectorAll('.hxl-transcript .t-msg')].map((m) => m.textContent)
    return msgs.some((t) => t.includes('Question')) && msgs.some((t) => t.includes('Second stub')) === s
  }, second, { timeout: 60_000, polling: 'raf' })
  const stubShown = () => showing(false)
  await page.evaluate((id) => (location.hash = `#/jarvis/${id}`), STUB)
  await stubShown()
  await page.waitForTimeout(3000)
  await page.locator(`.ib-list [data-id="${OTHER}"]`).click()
  await showing(true)
  await page.waitForTimeout(WARM_MS)
  await page.evaluate(() => window.__setHidden(true))
  await page.waitForTimeout(HIDDEN_MS)
  await page.evaluate(() => sessionStorage.setItem('wake-check.hidden', '0'))
  calls.length = 0
  t0 = Date.now()
  await page.reload({ waitUntil: 'commit' })
  await page.evaluate(() => window.__setHidden(false)).catch(() => undefined)
  await page.waitForLoadState('load')
  const loaded = Date.now() - t0
  const row = page.locator(`.ib-list [data-id="${STUB}"]`)
  await row.waitFor({ timeout: 30_000 })
  await page.waitForTimeout(Math.max(0, OPEN_AT_MS - (Date.now() - t0)))
  const clickAt = await page.evaluate(() => performance.now())
  await row.click()
  await stubShown()
  const openMs = Math.round((await page.evaluate(() => performance.now())) - clickAt)
  const stubOpenMs = null
  const openAt = Date.now()
  const box = page.locator('.hxl-composer textarea >> visible=true').first()
  await box.waitFor({ timeout: 60_000 })
  const sends = []
  for (const at of SENDS) {
    const wait = at - (Date.now() - openAt)
    if (wait > 0) await page.waitForTimeout(wait)
    await box.fill(`wake check ${Math.random().toString(36).slice(2, 8)}`)
    const before = await page.evaluate(() => {
      const t = performance.now()
      window.__probes ??= []
      void window.neurath.call('settings.get').then(() => window.__probes.push(Math.round(performance.now() - t)))
      return window.__sending.length
    })
    await box.press('Enter')
    await page.waitForFunction((n) => window.__sending.length > n, before, { timeout: 15_000 }).catch(() => undefined)
    sends.push(await page.evaluate((n) => window.__sending[n] ?? null, before))
  }
  await page.waitForTimeout(Math.max(0, 10_000 - (Date.now() - t0)))
  const frames = await page.evaluate(() => window.__wakeFrames.filter((f) => f.ms > 100))
  await page.waitForFunction((n) => (window.__probes ?? []).length >= n, SENDS.length, { timeout: 30_000 }).catch(() => undefined)
  const probes = await page.evaluate(() => window.__probes ?? [])
  const idle = []
  for (let i = 0; i < 3; i++) idle.push(await page.evaluate(async () => { const t = performance.now(); await window.neurath.call('settings.get'); return Math.round(performance.now() - t) }))
  chat.stop()
  await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => undefined)
  await ctx.close()
  return { loaded, openMs, stubOpenMs, sends, probes, idle, frames, calls: calls.filter((c) => c.at < 10_000), errors }
}

const target = process.argv[2]
const url = target && /^https?:/.test(target) ? target : execFileSync('node', [join(import.meta.dirname, 'browser.mjs'), ...(target ? [target] : [])], { encoding: 'utf8' }).match(/https?:\/\/\S+bridge=\S+/)?.[0]
if (!url) throw new Error('npm run browser printed no address')
const r = await withBrowser((b) => run(b, url))
const by = {}
for (const c of r.calls) {
  const k = c.method
  by[k] ??= { n: 0, ms: 0, distinct: new Set() }
  by[k].n++
  by[k].ms += c.ms ?? 0
  by[k].distinct.add(c.args)
}
const heavy = ['graph.session', 'sessions.read', 'repo.graph']
console.log(`restart → load ${r.loaded} ms; open at +${OPEN_AT_MS / 1000} s (click a chat seen before the wake → its messages drawn) ${r.openMs} ms; "Sending…" ${r.sends.map((s) => `${s} ms`).join(', ')}`)
const rtt = [...r.idle].sort((a, b) => a - b)[1] ?? 0
console.log(`cheap backend call beside each send: ${r.probes.join(', ')} ms (quiet: ${r.idle.join(', ')} ms) → queued ${r.probes.map((p) => Math.max(0, p - rtt)).join(', ')} ms`)
console.log(`frames >100 ms in first 10 s: ${r.frames.length} (max ${Math.max(0, ...r.frames.map((f) => f.ms))} ms)`)
console.log(`calls in first 10 s: ${r.calls.length}`)
for (const [k, v] of Object.entries(by).sort((a, b) => b[1].ms - a[1].ms).slice(0, 15)) console.log(`  ${heavy.includes(k) ? '*' : ' '} ${k} ×${v.n} (${v.distinct.size} distinct) ${v.ms} ms`)
for (const h of heavy) {
  const first = r.calls.find((c) => c.method === h)
  console.log(`  first ${h}: ${first ? `${first.at} ms` : 'none'}`)
}
if (r.errors.length) console.log(`page errors: ${r.errors.slice(0, 3).join(' | ')}`)
writeFileSync(`/tmp/wake-check-${Date.now()}.json`, JSON.stringify(r, null, 1))
