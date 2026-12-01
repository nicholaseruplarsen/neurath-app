#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { withBrowser } from './headless.mjs'
import { STUB, stubChat, stubRoutes } from './send-check.mjs'

const MINE = 'The design tool from my bundle-check chat, inside a Neurath tab the way Learn Harness is'
const REPLY = 'Bundle check reply: Harness is building the tab.'
const envelopeOf = (tag, from, body) =>
  tag === 'chat-update'
    ? `<chat-update chat="${from}" id="0000aaaa" outcome="completed" cause="your message">\nFrom ${from}, a standing chat, not from Owner.\n\n${body}\n</chat-update>`
    : `<agent-message from="${from}" chat="0000bbbb">\nFrom ${from} (SWE), not from Owner.\n\n${body}\n</agent-message>`
const BUNDLED = [envelopeOf('agent-message', 'Harness', 'Merged: Research has an MLflow tab.'), envelopeOf('chat-update', 'Builder', 'MLflow took 60 s; the fix is ready.'), envelopeOf('agent-message', 'Matz', 'Terminals survive restarts now.'), MINE].join('\n\n')

async function check(browser, url, mine) {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const chat = stubChat('idle')
  const base = chat.view
  chat.view = () => {
    const v = base()
    const n = v.items.length
    const at = (s) => new Date(Date.now() - s * 1000).toISOString()
    const items = [
      ...v.items,
      { kind: 'message', role: 'user', time: at(40), text: BUNDLED, id: 'bundle-user', index: n },
      { kind: 'message', role: 'assistant', time: at(30), text: REPLY, id: 'bundle-reply', index: n + 1 }
    ]
    return { ...v, items }
  }
  const shown = { send: () => undefined, view: () => chat.view(), live: () => null, status: () => chat.status(), scenario: 'idle', opened: false }
  await stubRoutes(page, shown, true)
  await page.addInitScript(([id, on]) => localStorage.setItem('neurath.chat.mine', JSON.stringify(on ? { [id]: true } : {})), [STUB, mine])
  await page.goto(`${url.replace(/#.*$/, '')}#/jarvis/${STUB}`, { waitUntil: 'load' })
  const seen = await page
    .waitForFunction(
      ([text, reply]) => {
        const msgs = [...document.querySelectorAll('.hxl-transcript .t-msg')]
        const his = msgs.some((m) => m.classList.contains('t-msg-owner') && m.textContent.includes(text) && !m.textContent.includes('not from Owner') && !m.textContent.includes('MLflow'))
        const answered = msgs.some((m) => m.textContent.includes(reply))
        return his && answered ? { his, answered, incoming: msgs.filter((m) => m.classList.contains('t-msg-incoming')).length } : null
      },
      [MINE.slice(0, 40), REPLY],
      { timeout: 60_000, polling: 250 }
    )
    .then((h) => h.jsonValue())
    .catch(() => null)
  if (process.env.BUNDLE_SHOT && seen) {
    await page.locator('.t-msg-owner', { hasText: MINE.slice(0, 40) }).scrollIntoViewIfNeeded()
    await page.locator('.hxl-transcript').screenshot({ path: process.env.BUNDLE_SHOT.replace(/\.png$/, `-${mine ? 'mine' : 'all'}.png`) })
  }
  await ctx.close()
  return { mode: mine ? 'mine' : 'all', ok: !!seen, incoming: seen?.incoming ?? null, errors }
}

const target = process.argv[2]
const url = target && /^https?:/.test(target) ? target : execFileSync('node', [join(import.meta.dirname, 'browser.mjs'), ...(target ? [target] : [])], { encoding: 'utf8' }).match(/https?:\/\/\S+bridge=\S+/)?.[0]
if (!url) throw new Error('npm run browser printed no address')
const results = await withBrowser(async (b) => [await check(b, url, false), await check(b, url, true)])
let failed = false
for (const r of results) {
  const bad = !r.ok || (r.mode === 'all' && (r.incoming ?? 0) < 3) || r.errors.length
  failed ||= !!bad
  console.log(`${bad ? 'FAIL' : 'ok  '} ${r.mode}: his bubble and the reply ${r.ok ? 'render' : 'missing'}${r.mode === 'all' ? `, ${r.incoming ?? 0} agent messages shown as theirs` : ''}${r.errors.length ? `; page errors: ${r.errors.join(' | ').slice(0, 300)}` : ''}`)
}
process.exit(failed ? 1 : 0)
