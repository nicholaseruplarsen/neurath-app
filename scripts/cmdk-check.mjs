#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { withBrowser } from './headless.mjs'

const START_MS = 50
const now = new Date().toISOString()
const chat = (id, title, transcriptId = id) => ({ id, provider: 'claude-code', transcriptId, title, named: true, createdAt: now, updatedAt: now, archived: false, empty: false })
const CHATS = [chat('cmdk-harness', 'Zebra harness chat'), chat('cmdk-owner', 'Quokka chat', 'cmdk-transcript')]
const SESSIONS = [{ provider: 'claude-code', id: 'cmdk-transcript', title: 'Quokka resumed session', cwd: '/tmp/cmdk', branch: null, updatedAt: now, archived: false }]
const CASES = [
  { name: 'harness result', query: 'Zebra', want: 'cmdk-harness' },
  { name: 'resumed session, listed once as its harness chat', query: 'Quokka', want: 'cmdk-owner' }
]
const WRITES = /"method":"(journal\.write|agent\.(send|stop|rewind|forkFrom|openChat|newChat|claim|archiveChat|closeCard|sendNow|retry|discard|remove|update|markRead))"/
const ok = (value) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, value }) })

export async function cmdkCheck(browser, url) {
  const results = []
  for (const c of CASES) {
    const page = await browser.newPage({ viewport: { width: 1300, height: 850 } })
    await page.addInitScript(() => {
      window.__views = []
      const f = window.fetch
      window.fetch = (input, init) => {
        const body = typeof init?.body === 'string' ? init.body : ''
        const m = /"agent\.view",\[\d+,"([\w-]+)"/.exec(body)
        if (m) window.__views.push({ id: m[1], at: performance.now() })
        return f(input, init)
      }
      document.addEventListener('keydown', (e) => e.key === 'Enter' && (window.__enter ??= performance.now()), { capture: true })
    })
    await page.route('**/__bridge/call', (r) => {
      const b = r.request().postData() ?? ''
      if (WRITES.test(b)) return r.fulfill(ok(null))
      if (/"args":\["agent\.chats"/.test(b) || /"method":"agent\.chats"/.test(b)) return r.fulfill(ok(b.includes('ifChanged') ? { hash: 'cmdk-chats', value: CHATS } : CHATS))
      if (/"args":\["sessions\.list"/.test(b)) return r.fulfill(ok({ hash: 'cmdk-sessions', value: SESSIONS }))
      if (/"agent\.view",\[\d+,"cmdk-/.test(b)) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'stub chat' }) })
      return r.continue()
    })
    await page.goto(url.replace(/#.*$/, '#/projects'), { waitUntil: 'load' })
    await page.locator('.sidebar-search').first().click()
    await page.locator('.sc-hit', { hasText: 'Zebra' }).first().waitFor({ timeout: 20_000 })
    await page.locator('input[aria-label="Search chats"]').fill(c.query)
    await page.locator('.sc-hit', { hasText: c.query }).first().waitFor({ timeout: 20_000 })
    const rows = await page.locator('.sc-hit').count()
    await page.keyboard.press('Enter')
    await page.waitForTimeout(1500)
    const { enter, views } = await page.evaluate(() => ({ enter: window.__enter, views: window.__views }))
    const hit = views.find((v) => v.id === c.want && v.at >= enter)
    const ms = hit ? Math.round(hit.at - enter) : null
    results.push({ ...c, ms, rows, pass: ms !== null && ms < START_MS && rows === 1, asked: [...new Set(views.filter((v) => v.at >= enter).map((v) => v.id))] })
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await page.close()
  }
  return results
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const target = process.argv[2]
  const url = target && /^https?:/.test(target) ? target : execFileSync('node', [join(import.meta.dirname, 'browser.mjs'), ...(target ? [target] : []), '--headless'], { encoding: 'utf8' }).match(/https?:\/\/\S+bridge=\S+/)?.[0]
  if (!url) throw new Error('npm run browser printed no address')
  const results = await withBrowser((browser) => cmdkCheck(browser, url))
  for (const r of results) console.log(`${r.pass ? '✓' : '✗'} ⌘K ${r.name}: agent.view for ${r.want} started ${r.ms === null ? 'never (asked: ' + (r.asked.join(', ') || 'nothing') + ')' : `+${r.ms} ms`} after Enter (limit ${START_MS} ms), ${r.rows} row${r.rows === 1 ? '' : 's'} listed`)
  process.exit(results.every((r) => r.pass) ? 0 : 1)
}
