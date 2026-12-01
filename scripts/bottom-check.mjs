#!/usr/bin/env node

import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { withBrowser } from './headless.mjs'

const [base, chatArg] = process.argv.slice(2)
if (!base) {
  console.error('Usage: node scripts/bottom-check.mjs <browser url of this worktree> [chat id]\nRun it against `npm run browser` of a worktree that is not mirrored into the window: it edits main.tsx and ChatPane.tsx there for a moment to cause hot updates.')
  process.exit(2)
}
const root = resolve(process.env.BOTTOM_CHECK_ROOT || '.')
const chat = chatArg || '385e1f08-4efe-4bb3-aea6-640a46a6052b'
const url = base.replace(/#.*$/, '') + `#/session/claude-code/${chat}`
const IDLE_MS = Number(process.env.BOTTOM_CHECK_IDLE_MS) || 30_000
const SEL = '.hxl-transcript'

const nudge = async (page, file) => {
  const p = join(root, file)
  const was = readFileSync(p, 'utf8')
  writeFileSync(p, was + '\n')
  await page.waitForTimeout(5000)
  writeFileSync(p, was)
  await page.waitForTimeout(5000)
}

const out = await withBrowser(async (browser) => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  await page.route('**/__bridge/call', async (r) => {
    const b = r.request().postData() ?? ''
    if (/"method":"journal\.write"/.test(b)) return r.fulfill({ status: 200, body: JSON.stringify({ ok: true, result: null }) })
    if (/"method":"agent\.(send|stop|rewind|forkFrom|openChat|newChat|claim|archiveChat)"/.test(b)) return r.fulfill({ status: 200, body: JSON.stringify({ ok: false, error: 'blocked by bottom-check' }) })
    return r.continue()
  })
  const roots = []
  page.on('console', (m) => /createRoot\(\) on a container/.test(m.text()) && roots.push(Date.now()))
  const errors = []
  page.on('pageerror', (e) => errors.push(`${e.message} ${(e.stack ?? '').split('\n').slice(1, 4).map((l) => l.trim().replace(/\?[^:]*/, '')).join(' < ')}`.slice(0, 400)))
  const ready = async () => {
    await page.waitForSelector(`${SEL} [data-index]`, { timeout: 240_000, state: 'attached' })
    await page.waitForTimeout(4000)
  }
  const watch = () => page.evaluate((sel) => {
    const w = window
    w.__bottom = { worst: 0, left: 0, since: performance.now() }
    if (w.__bottomLoop) return
    w.__bottomLoop = true
    const tick = () => {
      const el = document.querySelector(sel)
      if (el && el.clientHeight > 0 && el.querySelector('[data-index]')) {
        const away = el.scrollHeight - el.scrollTop - el.clientHeight
        if (away > w.__bottom.worst) w.__bottom.worst = Math.round(away)
        if (away > 4) w.__bottom.left++
      }
      requestAnimationFrame(tick)
    }
    tick()
  }, SEL)
  const state = () => page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const top = el.getBoundingClientRect().top
    let row = null
    for (const r of el.querySelectorAll('[data-index]')) { const b = r.getBoundingClientRect(); if (b.bottom > top + 4) { row = { index: r.dataset.index, y: Math.round(b.top - top) }; break } }
    return { away: Math.round(el.scrollHeight - el.scrollTop - el.clientHeight), row, frames: window.__bottom?.left ?? 0, worst: window.__bottom?.worst ?? 0 }
  }, SEL)
  const results = []
  const phase = async (name, run, expectBottom = true) => {
    await watch()
    const r0 = roots.length
    await run()
    await page.waitForTimeout(1500)
    const s = await state()
    const ok = (expectBottom ? s && s.away <= 4 && s.frames <= 2 : true) && roots.length === r0
    results.push({ name, ok, away: s?.away, framesAway: s?.frames, worstPx: s?.worst, newRoots: roots.length - r0 })
  }

  await page.goto(url)
  await ready()
  await page.evaluate((sel) => { const el = document.querySelector(sel); el.scrollTop = el.scrollHeight }, SEL)
  await page.waitForTimeout(2000)
  await phase(`idle ${IDLE_MS / 1000} s (polls, new messages)`, () => page.waitForTimeout(IDLE_MS))
  await phase('hot update of main.tsx', () => nudge(page, 'src/renderer/src/main.tsx'))
  await phase('hot update of ChatPane.tsx', () => nudge(page, 'src/renderer/src/screens/harness/ChatPane.tsx'))
  await phase('switch to Notes and back', async () => {
    await page.evaluate(() => { location.hash = '#/notes' })
    await page.waitForTimeout(2500)
    await page.evaluate((c) => { location.hash = `#/session/claude-code/${c}` }, chat)
    await ready()
  })
  await phase('reload at the bottom', async () => { await page.reload(); await ready() })

  await page.mouse.move(700, 450)
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, -400); await page.waitForTimeout(120) }
  await page.waitForTimeout(1500)
  const before = await state()
  await page.reload()
  await ready()
  const after = await state()
  results.push({ name: 'reload scrolled up keeps the row', ok: !!before?.row && after?.row?.index === before.row.index && Math.abs(after.row.y - before.row.y) <= 40, before: before?.row, after: after?.row })

  const jumpFrom = async (name, wheels, step) => {
    await page.mouse.move(700, 450)
    for (let i = 0; i < wheels; i++) { await page.mouse.wheel(0, -step); await page.waitForTimeout(60) }
    await page.waitForTimeout(1500)
    const button = page.locator('.hxl-jump').first()
    if (!(await button.count())) return results.push({ name, ok: false, why: 'no Jump to latest / New activity below button' })
    const label = (await button.textContent())?.trim()
    await page.mouse.move(700, 120)
    await button.click()
    await page.waitForTimeout(3000)
    await phase(`${name} (${label}) lands on and stays at the last message`, () => page.waitForTimeout(8000))
    const last = await page.evaluate((sel) => { const el = document.querySelector(sel); const rows = [...el.querySelectorAll('[data-index]')]; const r = rows.at(-1)?.getBoundingClientRect(); return r ? Math.round(el.getBoundingClientRect().bottom - r.bottom) : null }, SEL)
    const p = results.at(-1)
    p.lastRowGapPx = last
    p.ok = p.ok && last !== null && last >= -4
  }
  await jumpFrom('Jump from a few screens up', 6, 400)
  await jumpFrom('Jump from far up, past the drawn rows', 40, 1500)
  return { results, createRootWarnings: roots.length, errors: [...new Set(errors)].slice(0, 5) }
}, {})

for (const r of out.results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}  ${JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'name' && k !== 'ok')))}`)
if (out.errors.length) console.log('page errors:', out.errors.join(' | '))
const failed = out.results.filter((r) => !r.ok).length
console.log(failed ? `${failed} check(s) failed: a chat at the bottom left it without input, a hot update mounted a second app (newRoots > 0: main.tsx must reuse its root), or a reload lost its place.` : 'A chat at the bottom stayed there through polls, hot updates, a pane switch and reloads.')
process.exit(failed ? 1 : 0)
