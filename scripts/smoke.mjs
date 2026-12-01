#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { bridgeHasData, readBridge } from './bridge-proxy.mjs'
import { withBrowser } from './headless.mjs'
import { sendCheck } from './send-check.mjs'
import { skipIfIterating } from './iteration.mjs'

export const SCREENS = ['harness', 'venture', 'experiments', 'graph', 'compute', 'skypilot', 'files', 'jarvis', 'projects', 'conversations']
const SETTLE_MS = Number(process.env.SMOKE_SETTLE_MS) || 1500
const PAGES = Number(process.env.SMOKE_PAGES) || 3

const BUDGET_S = Number(process.env.SMOKE_BUDGET_S) || 60

const OWNERS = [
  ['harness', /screens\/harness\/|Harness|LiveOverview|\/Overview\.tsx|harness/i],
  ['venture', /Venture/i],
  ['experiments', /Research(Tracker|Platform|Notebooks)|Runlog|experiment/i],
  ['graph', /ResearchGraph|graph/i],
  ['compute', /Compute|screens\/compute\//i],
  ['skypilot', /SkyPilot/i],
  ['files', /FileExplorer|files/i],
  ['jarvis', /jarvis/i],
  ['projects', /Projects|ProjectsStatus/],
  ['conversations', /Conversations?\.tsx/],
  ['project', /\/Project\.tsx/],
  ['session', /Session/],
]
const CHAT_FILES_RUN_SENDS = /ChatPane|FloatingChat|Composer|composer|send-watch|scroll-watch|drawn\.ts|transcript|chat-|session-panel|send-check|hxl/i
const CORE = ['harness']

export function scope(all) {
  if (all) return { screens: [...SCREENS, 'project', 'session'], sends: true, popout: true, why: '--all' }
  let files = process.env.SMOKE_FILES ? process.env.SMOKE_FILES.split(',') : []
  if (!files.length) try {
    files = execFileSync('git', ['diff', '--name-only', 'origin/dev...HEAD'], { encoding: 'utf8' }).split('\n')
    files.push(...execFileSync('git', ['diff', '--name-only', 'HEAD'], { encoding: 'utf8' }).split('\n'))
  } catch {
    return { screens: [...SCREENS, 'project', 'session'], sends: true, popout: true, why: 'git diff failed: full run' }
  }
  const ui = [...new Set(files.filter((f) => f.startsWith('src/renderer/') || f.startsWith('src/shared/') || f.startsWith('src/preload/')))]
  const sends = files.some((f) => CHAT_FILES_RUN_SENDS.test(f))
  if (!ui.length) return { screens: CORE, sends, popout: false, why: 'no renderer change: core set' }
  const hit = new Set()
  let shared = false
  for (const f of ui) {
    const own = OWNERS.filter(([, r]) => r.test(f)).map(([s]) => s)
    if (own.length) own.forEach((s) => hit.add(s))
    else if (!CHAT_FILES_RUN_SENDS.test(f)) shared = true
  }
  if (shared) return { screens: [...SCREENS, 'project', 'session'], sends, popout: true, why: 'shared renderer file: every screen' }
  return { screens: [...hit].length ? [...hit] : CORE, sends, popout: sends, why: `touched: ${[...hit].join(', ') || 'chat only'}` }
}

export const progress = { planned: [], done: [], deadline: Infinity }

const NOISE = [/Download the React DevTools/, /Failed to load resource: net::ERR_/, /status of 50[23] .*\/__bridge\//, /\[vite\] (connecting|connected)/, /source map/i]

function address(arg = readBridge()?.remote ? '.' : 'dev') {
  if (/^https?:/.test(arg)) return arg
  const script = join(import.meta.dirname, 'browser.mjs')
  const printed = execFileSync('node', [script, arg, '--headless'], { encoding: 'utf8' })
  const url = printed.match(/https?:\/\/\S+bridge=\S+/)?.[0]
  if (!url) throw new Error(`npm run browser printed no address:\n${printed}`)
  return url
}

let browserAt = 0
let loadedAt = 0

const SENDS_OVER_SLOW_MAC_LINK = (process.env.SMOKE_SENDS || 'desktop:idle,desktop:busy,desktop:second,phone:idle,desktop:handoff').split(',')

export function smoke(url, screens = SCREENS, { sends = true, popout = true, all = false } = {}) {
  return withBrowser(async (browser) => {
    browserAt = Date.now()
    const remote = readBridge()?.remote
    const pick = all && !remote ? null : SENDS_OVER_SLOW_MAC_LINK
    const [findings, sent] = await Promise.all([check(browser, url, screens, popout), sends ? sendCheck(browser, url, false, null, pick, remote ? 2 : undefined, progress) : []])
    return [...findings, ...sent]
  })
}

async function check(browser, url, screens, popout) {
  const findings = []
  const wantRoutes = screens.filter((s) => s === 'project' || s === 'session')
  const queue = screens.filter((s) => !wantRoutes.includes(s))
  progress.planned.push(...queue, ...wantRoutes, ...(popout ? ['pop-out'] : []))
  const opened = []
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce' })
    const at = { screen: 'load' }
    const add = (kind, text) => {
      if (kind === 'console' && NOISE.some((r) => r.test(text))) return
      if (!findings.some((f) => f.screen === at.screen && f.text === text)) findings.push({ screen: at.screen, kind, text: text.slice(0, 600) })
    }
    page.on('pageerror', (e) => add('pageerror', `${e.message}\n${(e.stack ?? '').split('\n').slice(1, 4).join('\n')}`))
    page.on('console', (m) => m.type() === 'error' && add('console', /^Failed to load resource/.test(m.text()) ? `${m.text()}: ${m.location().url.replace(/bridge=[^&#]+/, 'bridge=…')}` : m.text()))
    await page.goto(url.replace(/#.*$/, ''), { waitUntil: 'load' })
    const ok = await page.waitForFunction(() => window.neurath, null, { timeout: 60000 }).then(
      () => true,
      () => (add('pageerror', 'The page never connected to the backend (window.neurath is missing)'), false)
    )
    const look = async () => {
      await page.waitForTimeout(SETTLE_MS)
      const overlay = await page.evaluate(() => document.querySelector('vite-error-overlay')?.shadowRoot?.querySelector('.message')?.textContent ?? null)
      if (overlay) add('overlay', overlay)
    }
    const walk = async () => {
      for (let s; Date.now() < progress.deadline && (s = queue.shift()); ) {
        at.screen = s.split('/')[0]
        const t = Date.now()
        await page.evaluate((h) => (window.location.hash = h), `/${s}`)
        await look()
        progress.done.push(at.screen)
        console.error(`  screen ${at.screen} ${((Date.now() - t) / 1000).toFixed(1)} s`)
      }
    }
    const p = { page, at, look, walk, ok }
    opened.push(p)
    return p
  }
  console.error(`  first load…`)
  const first = await open()
  loadedAt = Date.now()
  if (!first.ok || findings.length) return findings
  await first.page.waitForTimeout(SETTLE_MS)
  const extra = !wantRoutes.length ? Promise.resolve([]) : first.page.evaluate(async () => {
    const n = window.neurath
    const within = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r('timeout'), 60_000))])
    const project = await within(n.call('coordinator.list').then((l) => l?.[0]?.id, () => null))
    const session = await within(n.sessions.list().then((l) => l?.find((s) => !s.cloud), () => null))
    if (project === 'timeout' || session === 'timeout') return null
    return [project && `project/${encodeURIComponent(project)}`, session && `session/${session.provider}/${encodeURIComponent(session.id)}`].filter(Boolean)
  })
  const others = Array.from({ length: Math.max(0, PAGES - 1) }, () => open().then((p) => p.ok && p.page.waitForTimeout(SETTLE_MS).then(p.walk)))
  const routes = await extra
  if (!routes) {
    findings.push({ screen: 'load', kind: 'pageerror', text: 'The backend didn’t answer within 60 s (on devbox: is ~/.neurath/mac-bridge.json there and the Mac awake?)' })
    queue.length = 0
    await Promise.all(others)
    return findings
  }
  queue.push(...routes.filter((r) => wantRoutes.includes(r.split('/')[0])))
  await Promise.all([first.walk(), ...others])
  if (!popout || Date.now() > progress.deadline) return findings
  first.at.screen = 'pop-out'
  await first.page.evaluate(() => (window.location.hash = '/harness'))
  await first.page.waitForTimeout(SETTLE_MS / 2)
  await first.page.keyboard.press('Meta+j')
  await first.look()
  progress.done.push('pop-out')
  return findings
}

if (import.meta.url === `file://${process.argv[1]}`) {
  skipIfIterating('smoke')
  const args = process.argv.slice(2)
  const json = args.includes('--json')
  const all = args.includes('--all')
  const budget = Number(args.find((a) => a.startsWith('--budget='))?.slice(9)) || (all ? 300 : BUDGET_S)
  const started = Date.now()
  const want = scope(all)
  progress.deadline = started + budget * 1000 - 8000
  console.error(`  smoke: ${want.screens.join(', ')}${want.sends ? ' + sends' : ''} (${want.why}; --all for everything), budget ${budget} s`)
  const report = (findings, out) => {
    const done = new Set(progress.done)
    const skipped = progress.planned.filter((p) => !done.has(p.split('/')[0]))
    const failed = new Set(findings.map((f) => f.screen))
    const passed = [...done].filter((d) => !failed.has(d))
    console.log(`Passed: ${passed.join(', ') || 'none'}`)
    if (skipped.length) console.log(`not checked: ${skipped.join(', ')} (smoke's ${budget} s budget ran out)`)
    return out
  }
  setTimeout(() => {
    console.log(`✗ smoke hit its ${budget} s budget and stopped`)
    report([], 0)
    process.exit(2)
  }, budget * 1000).unref()
  const dataCheck = bridgeHasData()
  const url = address(args.find((a) => !a.startsWith('--')))
  const served = Date.now()
  const noData = await dataCheck
  if (noData) {
    console.error(`${noData}. Not checked: write "not checked: smoke" instead.`)
    process.exit(1)
  }
  const checked = Date.now()
  const findings = await smoke(url, want.screens, { ...want, all })
  const secs = (a, b) => `${((b - a) / 1000).toFixed(1)} s`
  if (json) console.log(JSON.stringify(findings, null, 2))
  else for (const f of findings) console.log(`✗ ${f.screen} ${f.kind}: ${f.text}\n`)
  const done = Date.now()
  console.log(`${findings.length ? `${findings.length} error(s)` : 'No errors'} on the main screens in ${secs(started, done)} (server ${secs(started, served)}, Mac bridge check ${secs(served, checked)}, waiting for another browser ${secs(checked, browserAt || done)}, first load ${secs(browserAt || done, loadedAt || done)}, screens and sends ${secs(loadedAt || done, done)})`)
  report(findings)
  process.exit(findings.length ? 1 : progress.planned.some((p) => !progress.done.includes(p.split('/')[0])) ? 2 : 0)
}
