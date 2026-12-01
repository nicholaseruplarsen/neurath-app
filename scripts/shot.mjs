#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { bridgeHasData } from './bridge-proxy.mjs'
import { withBrowser } from './headless.mjs'
import { recordShot } from './proof.mjs'
import { MAX_WIDTH, shotPath, shrink } from './shrink.mjs'
import { skipIfIterating } from './iteration.mjs'

skipIfIterating('shot')

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(name)
  return i < 0 ? fallback : args.splice(i, 2)[1]
}
const wait = Number(flag('--wait', 300))
const settings = flag('--settings', '')
const snapshot = flag('--snapshot', '')
const label = flag('--label', '')
const storage = []
for (let s = flag('--storage', ''); s; s = flag('--storage', '')) {
  const at = s.indexOf('=')
  if (at < 1) throw new Error(`--storage takes key=json (a persisted window key, e.g. sidebar.view='"board"'), not ${s}`)
  storage.push([s.slice(0, at), s.slice(at + 1)])
}
const clicks = []
for (let s = flag('--click', ''); s; s = flag('--click', '')) clicks.push(s)
const fills = []
for (let s = flag('--fill', ''); s; s = flag('--fill', '')) fills.push([s.slice(0, s.lastIndexOf('=')), s.slice(s.lastIndexOf('=') + 1)])
const [w, h] = flag('--size', '1400x900').split('x').map(Number)
const full = args.includes('--full')
const motion = args.includes('--motion')
const fullSize = args.includes('--full-size')
const [asked, route = '', target] = args.filter((a) => !a.startsWith('--'))
if (!asked) {
  console.error(`Usage: npm run shot -- <out.png> ['#/route'] [dev|<url>] [--wait ms] [--size WxH] [--full] [--full-size] [--motion] [--snapshot '<css selector>' [--label <what>]] [--storage key=json …]\n--storage sets a persisted window key before the page loads (repeatable).\nWrites a JPEG at most ${MAX_WIDTH} px wide (out.png becomes out.jpg); --full-size keeps the full PNG. --full is the whole page.\n--snapshot also captures that element's live HTML before (dev) and after (this worktree) in the same load, for ship.`)
  process.exit(2)
}
const t00 = Date.now()
const phases = []
let lap = Date.now()
const mark = (name) => {
  const now = Date.now()
  phases.push(`${name} ${((now - lap) / 1000).toFixed(1)}`)
  lap = now
}
const dest = shotPath(asked, fullSize)
const raw = fullSize ? dest : `${dest}.raw.png`

function address(arg) {
  if (arg && /^https?:/.test(arg)) return arg
  const printed = execFileSync('node', [join(import.meta.dirname, 'browser.mjs'), ...(arg ? [arg] : []), '--headless'], { encoding: 'utf8' })
  const url = printed.match(/https?:\/\/\S+bridge=\S+/)?.[0]
  if (!url) throw new Error(`npm run browser printed no address:\n${printed}`)
  return url
}

const dataCheck = bridgeHasData()
const noData = snapshot ? null : await dataCheck
mark('data-check')
if (noData) {
  console.error(`${noData}. Not shot: write "not checked: <what>" instead.`)
  process.exit(1)
}

if (snapshot) {
  const started = Date.now()
  const { capturePair, prepareBefore, recordPair } = await import('./snapshot.mjs')
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const before = prepareBefore(root)
  const at = route || '#/harness'
  try {
    const got = await withBrowser((browser) =>
      capturePair(browser, { beforeUrl: before.url, afterUrl: before.afterUrl, route: at, selector: snapshot, w, h }, async (page) => {
        if (settings) {
          await page.getByRole('button', { name: 'Settings', exact: true }).click()
          await page.locator(`#settings-tab-${settings}`).click()
          await page.waitForTimeout(wait)
        }
        await page.screenshot({ path: raw, fullPage: full })
      })
    )
    const missing = await dataCheck
    if (missing) throw new Error(`${missing}. Not shot: write "not checked: <what>" instead.`)
    report(shrink(raw, dest), at)
    console.log(`${recordPair(root, { selector: snapshot, route: at, label, w, h }, got, before.target)} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
  } finally {
    before.cleanup()
  }
  process.exit(0)
}

let settle = ''
const url = address(target).replace(/#.*$/, '') + route
mark('server')
await withBrowser(async (browser) => {
  mark('browser')
  const page = await browser.newPage({ viewport: { width: w, height: h }, reducedMotion: motion ? 'no-preference' : 'reduce' })
  if (storage.length) await page.addInitScript((pairs) => pairs.forEach(([k, v]) => localStorage.setItem(`neurath.${k}`, v)), storage)
  const pending = new Map()
  let watching = true
  const isCall = (r) => r.url().includes('/__bridge/call')
  const methodOf = (r) => /"method"\s*:\s*"([^"]+)"/.exec(r.postData() || '')?.[1] || '?'
  page.on('request', (r) => watching && isCall(r) && pending.set(r, methodOf(r)))
  const done = (r) => pending.delete(r)
  page.on('requestfinished', done)
  page.on('requestfailed', done)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message.split('\n')[0]))
  page.on('response', (r) => isCall(r.request()) && r.status() >= 500 && errors.push(`bridge ${r.status()}`))
  const t0 = Date.now()
  await page.goto(url, { waitUntil: 'load' })
  mark('load')
  await page.waitForFunction(() => window.neurath, null, { timeout: 20_000 }).catch((e) => {
    throw new Error(`The page never booted within 20 s (${e.message.split('\n')[0]})${errors.length ? `; page errors: ${errors.slice(0, 3).join(' | ')}` : ''}. Not shot: write "not checked: <what>" instead.`)
  })
  mark('app')
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))))
  watching = false
  const first = pending.size
  const cap = Date.now() + 6_000
  while (pending.size && Date.now() < cap) await page.waitForTimeout(100)
  const left = [...new Set(pending.values())]
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))))
  mark('calls')
  settle = `settled in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${left.length ? `hit the 6 s cap, still pending: ${left.join(', ')}` : `all ${first} first-paint calls answered`}`
  await page.waitForTimeout(wait)
  if (settings) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.locator(`#settings-tab-${settings}`).click()
    await page.waitForTimeout(wait)
  }
  for (const sel of clicks) {
    await page.locator(sel).first().click()
    await page.waitForTimeout(wait)
  }
  for (const [sel, text] of fills) {
    await page.locator(sel).first().fill(text)
    await page.waitForTimeout(Math.max(wait, 1500))
  }
  mark('wait')
  await page.screenshot({ path: raw, fullPage: full })
  mark('screenshot')
})
mark('close')
const out = shrink(raw, dest)
mark('encode')
report(out, route || '#/harness')
console.log(settle)
console.log(`phases (s): ${phases.join(', ')}; total ${((Date.now() - t00) / 1000).toFixed(1)}`)

function report(path, what) {
  recordShot(path, 'shot', what)
  console.log(path)
  console.log(`${Math.round(statSync(path).size / 1000)} KB${path === asked ? '' : ` (asked for ${asked}; this is the file to read and name in the PR body)`}. Read it once.`)
}
