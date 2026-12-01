#!/usr/bin/env node

import { withBrowser } from './headless.mjs'

const [base, board, delayArg] = process.argv.slice(2)
if (!base || !board) {
  console.error(`Usage: node scripts/board-thread-check.mjs <browser url> <board chat id> [link delay ms, default 3600]
Opens the Board on that channel, hovers a ticket row, clicks it and times until the thread shows its ticket (not "Reading the thread…"), while every board.thread answer is held back by the delay, as a slow devbox link did. Every act is blocked and window state stays in the headless page, so nothing changes for real.`)
  process.exit(2)
}
const delay = Number(delayArg ?? 3600)

const result = await withBrowser(async (browser) => {
  const page = await browser.newPage({ viewport: { width: 1300, height: 850 } })
  await page.route('**/__bridge/call', async (r) => {
    const b = r.request().postData() ?? ''
    if (/"method":"(journal\.write|board\.act|agent\.(send|stop|openChat|newChat|claim|archiveChat|closeCard|markRead)|inbox\.(read|unread)|ui\.)/.test(b)) return r.fulfill({ status: 200, body: JSON.stringify({ ok: true, value: null }) })
    if (/"board\.thread"/.test(b)) await new Promise((res) => setTimeout(res, delay))
    return r.continue().catch(() => undefined)
  })
  await page.addInitScript((b) => {
    localStorage.setItem('neurath.sidebar.view', JSON.stringify('board'))
    localStorage.setItem('neurath.board.channel', JSON.stringify(b))
    localStorage.setItem('neurath.board.thread', JSON.stringify(''))
    localStorage.setItem('neurath.jarvis.inbox.side', JSON.stringify('sidebar'))
  }, board)
  await page.goto(base.replace(/#.*$/, '') + '#/harness')
  const rows = page.locator('.bdm .bd-msg.is-thread')
  await rows.first().waitFor({ timeout: 60_000 }).catch(async (e) => { await page.screenshot({ path: '~/scratch/2026-11-22/bt/fail.png' }); throw e })
  await page.waitForTimeout(1500)
  const n = await rows.count()
  const out = []
  for (const i of [n - 1, n - 2, n - 3].filter((x) => x >= 0)) {
    const row = rows.nth(i)
    const id = await row.locator('.bd-id').first().textContent()
    await row.hover()
    await page.waitForTimeout(300)
    const ms = await page.evaluate(async (sel) => {
      const el = document.querySelectorAll(sel.rows)[sel.i]
      const t0 = performance.now()
      el.click()
      for (;;) {
        const th = document.querySelector('.bdm-thread .bd-thread')
        if (th && th.querySelector('.bd-id')?.textContent === sel.id && !th.textContent.includes('Reading the thread')) return performance.now() - t0
        if (performance.now() - t0 > 10_000) return null
        await new Promise((r) => requestAnimationFrame(r))
      }
    }, { rows: '.bdm .bd-msg.is-thread', i, id })
    out.push({ ticket: id, ms: ms == null ? null : Math.round(ms) })
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }
  return out
})
console.log(JSON.stringify({ delayMs: delay, opens: result }))
