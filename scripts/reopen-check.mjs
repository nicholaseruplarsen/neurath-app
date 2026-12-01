#!/usr/bin/env node

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { withBrowser } from './headless.mjs'

const [base, outArg, chatArg] = process.argv.slice(2)
if (!base) {
  console.error(`Usage: node scripts/reopen-check.mjs <browser url> [out dir] [id of the floating chat's chat, found by itself]
In Harness, opens the floating Harness chat (a coordinator, so usually just active), closes it, preloads it the way hovering a link to it does,  then opens it again while every plain read of it answers with an older copy (the chat without its last exchange, as the away cache did). Fails if any frame after reopening shows less than was seen before leaving. Opening, sending and other acts are blocked, so nothing changes for real.`)
  process.exit(2)
}
const out = outArg || '/tmp/reopen-check'
mkdirSync(out, { recursive: true })
const ROWS = '.hxl-transcript [data-index]'

const result = await withBrowser(async (browser) => {
  const page = await browser.newPage({ viewport: { width: 1300, height: 850 } })
  let staleFor = null
  let staleServed = 0
  const polled = []
  page.on('request', (q) => {
    const m = /^\{"method":"poll\.ifChanged","args":\["agent\.view",\[\d+,"([\w-]+)"/.exec(q.postData() ?? '')
    if (m) polled.push(m[1])
  })
  await page.route('**/__bridge/call', async (r) => {
    const b = r.request().postData() ?? ''
    if (/"method":"journal\.write"/.test(b)) return r.fulfill({ status: 200, body: JSON.stringify({ ok: true, value: null }) })
    if (/"method":"agent\.(send|stop|rewind|forkFrom|openChat|newChat|claim|archiveChat|closeCard|sendNow|retry|discard|remove|update|markRead)"/.test(b)) return r.fulfill({ status: 200, body: JSON.stringify({ ok: false, error: 'blocked by reopen-check' }) })
    if (!staleFor || !b.startsWith('{"method":"agent.view"') || !b.includes(staleFor)) return r.continue()
    const real = await r.fetch()
    const body = await real.json().catch(() => null)
    const view = body?.value
    if (!view?.items?.length) return r.fulfill({ response: real })
    let cut = view.items.length - 1
    while (cut > 0 && !(view.items[cut].kind === 'message' && view.items[cut].role === 'user')) cut--
    staleServed++
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...body, value: { ...view, items: view.items.slice(0, Math.max(1, cut)) } }) })
  })
  const lastRow = () => page.evaluate(() => {
    const pane = document.querySelector('.float-chat:not(.is-min) .hxl-transcript')
    const rows = pane ? [...pane.querySelectorAll('[data-index]')] : []
    const last = rows.sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index)).at(-1)
    return last ? `${last.dataset.index}|${(last.textContent ?? '').trim().slice(0, 70)}` : null
  })
  await page.goto(base.replace(/#.*$/, '') + '#/harness')
  await page.waitForSelector(ROWS, { timeout: 240_000, state: 'attached' })
  await page.waitForTimeout(3000)
  const opened = polled.length
  await page.click('.float-launch')
  await page.waitForSelector(`.float-chat ${ROWS}`, { timeout: 120_000, state: 'attached' })
  await page.waitForTimeout(6000)
  const before = new Set(polled.slice(0, opened))
  const chat = chatArg ?? polled.slice(opened).find((id) => !before.has(id))
  if (!chat) throw new Error('Couldn’t tell which chat the floating chat shows')
  const seen = await lastRow()
  await page.screenshot({ path: join(out, '1-before-closing.png') })
  await page.keyboard.press('Control+j')
  await page.waitForFunction(() => !document.querySelector('.float-chat:not(.is-min) .hxl-transcript'), null, { timeout: 10_000 })
  await page.waitForTimeout(11_000)
  staleFor = chat
  const preloaded = await page.evaluate(async (id) => {
    const src = performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/data\/preload\.ts(\?|$)/.test(n))
    if (!src) return 'preload module not found'
    const p = (await import(/* @vite-ignore */ src)).preloadChat(id)
    if (!p) return 'preload throttled'
    await p
    return 'ok'
  }, chat)
  await page.click('.float-launch')
  const frames = []
  const t0 = Date.now()
  let shot = false
  while (Date.now() - t0 < 6000) {
    frames.push(await lastRow())
    if (!shot && Date.now() - t0 > 250) {
      shot = true
      await page.screenshot({ path: join(out, '2-reopened.png') })
    }
    await page.waitForTimeout(50)
  }
  staleFor = null
  const seenIndex = Number(seen?.split('|')[0])
  const older = frames.filter((f) => f && Number(f.split('|')[0]) < seenIndex)
  return { chat, seen, preloaded, staleServed, frames: frames.length, older: older.length, firstOlder: older[0] ?? null, after: frames.at(-1) }
})

console.log(JSON.stringify(result, null, 1))
if (!result.staleServed) {
  console.error(`reopen-check: inconclusive, the preload never read the chat (${result.preloaded}); run it again`)
  process.exit(2)
}
if (result.older) {
  console.error(`reopen-check: FAIL, ${result.older} of ${result.frames} frames after reopening showed an older transcript (${result.firstOlder}) than the one seen before leaving (${result.seen})`)
  process.exit(1)
}
console.log(`reopen-check: ok, all ${result.frames} frames after reopening kept the last message seen (${result.seen}); screenshots in ${out}`)
