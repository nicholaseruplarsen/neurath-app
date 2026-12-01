#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withBrowser } from './headless.mjs'

export const STUB = 'send-check-stub'
const SEND_MS = { mac: 700, devbox: 1300 }
const LABEL_MS = 100
const ECHO_MS = 2000
const FIRST_MS = 100
const OLD_MS = 10_000
const PICKUP_MS = 1500
const HAND_OFF_LAG_MS = 1500
const BUSY = new Set(['busy', 'standin', 'scrolled', 'nudged', 'nudgedend', 'streaming', 'streamnudge', 'queued', 'twice', 'reading', 'unsent'])
const JOURNAL = new Set(['twice', 'reading'])
const SCROLL_UP = { scrolled: 1000, nudged: 60, nudgedend: 60, streaming: 100, streamnudge: 40 }
const STILL_PX = { streaming: 1, streamnudge: 1 }
const TURN = new Set(['streaming', 'streamnudge'])
const CYCLE_MS = 2400
const segment = (k) => `${k % 3 === 0 ? `### Step ${k + 1}: the scroll code\n\n` : ''}Looking at part ${k + 1} of the chat pane now, where the drawn window and \`hold()\` meet; this sentence is long enough to wrap on a phone.\n\n- point ${k + 1}.a: the top pad is an estimate\n- point ${k + 1}.b: rows above are measured late\n${k % 2 ? `\n\`\`\`ts\nconst away${k} = el.scrollHeight - el.scrollTop - el.clientHeight\n\`\`\`\n` : ''}\nNext I run a search for part ${k + 1}.`
const PICKED_UP = new Set(['idle', 'devbox', 'image', 'homed', 'quote'])
const IMAGE = new Set(['image', 'homed'])
const QUOTE = '> The research server was down for a moment when you ran it. It answers again now, so run the same line once more:\n>\n> ```\n> sudo bash ~/platform/deploy/install-service.sh --apply\n> ```\n>\n> - [Bridge](#/jarvis): chats calling the bridge must pass the same confirmation levels.\n> - **Guard hook**: checks that the tools agents rely on still work.\n\n'
const EARLIER = 'Give me the command to open the Gemini CLI, please.'
const HISTORY =Number(process.env.SEND_CHECK_HISTORY) || 40

const iso = (t) => new Date(t).toISOString()

function history(start) {
  const items = []
  for (let i = 0; i < HISTORY; i++) {
    const user = i % 2 === 0
    const text = user
      ? `Question ${i / 2 + 1}: could you look at how the panes resize when the window is narrow?`
      : `Here is what I found:\n\n- The pane keeps its width.\n- The list wraps at 700 px.\n\n${'Some more detail on that. '.repeat(1 + (i % 5))}`
    items.push({ kind: 'message', role: user ? 'user' : 'assistant', time: iso(start - (HISTORY - i) * 60_000), text, index: i, id: `h${i}` })
  }
  return items
}

const replyText = (lines) => Array.from({ length: lines }, (_, i) => `${i + 1}. A line of the streamed reply, long enough to wrap on a phone screen now and then.`).join('\n')

export function stubChat(scenario, image = null) {
  const t0 = Date.now()
  const s = {
    items: history(t0),
    running: BUSY.has(scenario),
    runningSince: BUSY.has(scenario) ? iso(t0) : null,
    working: BUSY.has(scenario) ? { id: 'w0', text: 'Question 21: list the panes.', attachments: [] } : null,
    queued: scenario === 'second' ? [{ id: 'q0', text: EARLIER, attachments: [] }] : [],
    live: BUSY.has(scenario) && !TURN.has(scenario) ? { text: '', tools: [], textAfter: 0, started: t0 } : null,
    sentAt: null,
    echoAt: null,
    text: null,
    replyAt: null,
    timers: []
  }
  const later = (ms, fn) => s.timers.push(setTimeout(fn, ms))
  const push = (item) => s.items.push({ ...item, index: s.items.length })
  const stream = (lines, ms) => {
    s.live = { text: '', tools: [], textAfter: 0, started: Date.now(), lines, ms }
  }
  if (scenario === 'busy') stream(60, 6000)
  const turn = () => {
    const t = (s.turn = { start: Date.now(), k: 0, tools: [], textAfter: 0 })
    for (let k = 0; k < 16; k++) {
      const at = k * CYCLE_MS
      const id = `tu${k}`
      const patch = (p) => (t.tools = t.tools.map((x) => (x.id === id ? { ...x, ...p } : x)))
      later(at, () => Object.assign(t, { k, start: Date.now(), textAfter: t.tools.length }))
      later(at + 1200, () => (t.tools = [...t.tools, { kind: 'tool', id, name: 'Bash', args: '', time: iso(Date.now()), status: 'pending', output: '', writing: 0 }]))
      later(at + 1350, () => patch({ writing: 60 }))
      later(at + 1500, () => patch({ args: JSON.stringify({ command: `rg -n "hold" src/renderer/src/data | head -${k + 5}`, description: `Search part ${k + 1}` }), writing: undefined }))
      later(at + 2000, () => patch({ status: 'ok', ended: iso(Date.now()), output: Array.from({ length: 3 + (k % 4) }, (_, i) => `src/renderer/src/data/drawn.ts:${100 + i}: hold part ${k + 1}`).join('\n') }))
      later(at + 2200, () => {
        push({ kind: 'message', role: 'assistant', time: iso(Date.now()), text: segment(k) })
        const done = t.tools.find((x) => x.id === id)
        if (done) push({ ...done })
      })
    }
  }
  const finishFirst = (thenWorking) => {
    const text = s.live ? liveText(s.live) : ''
    s.running = false
    s.working = null
    later(900, () => {
      push({ kind: 'message', role: 'assistant', time: iso(Date.now()), text })
      s.live = null
      thenWorking?.()
    })
  }
  const finishNow = (thenWorking) => {
    push({ kind: 'message', role: 'assistant', time: iso(Date.now()), text: s.live ? liveText(s.live) : '' })
    s.running = false
    s.working = null
    s.live = null
    later(900, () => thenWorking?.())
  }
  const run = (id, text, replyMs = 2800, attachments = []) => {
    s.running = true
    s.working = { id, text, attachments }
    s.runningSince = iso(Date.now())
    s.queued = []
    later(1000, () => {
      push({ kind: 'message', role: 'user', time: iso(Date.now()), text, id: `u-${id}`, ...(attachments.length ? { attachments: attachments.map(({ width, height, ...a }) => a) } : {}) })
      if (text === s.text) s.echoAt = Date.now()
    })
    if (!attachments.length) later(1050, () => push({ kind: 'message', role: 'user', time: iso(Date.now()), text: '<agent-message from="Harness">\nFrom Harness (Lead), not from Owner.\n\nNoted.\n</agent-message>', id: `a-${id}` }))
    later(replyMs, () => {
      s.replyAt = Date.now()
      stream(20, 2500)
    })
  }
  const arrive = () => {
    s.arriving = true
    s.live = { ...s.live, lines: 140, ms: 14_000 }
    later(2500, () => push({ kind: 'message', role: 'user', time: iso(Date.now()), text: '<agent-message from="Harness">\nFrom Harness (Lead), not from Owner.\n\nThe split landed.\n</agent-message>', id: 'a-arrive' }))
    later(8500, () => finishNow(() => {
      s.running = true
      s.working = { id: 'w1', text: 'Next: check the phone.', attachments: [] }
      s.runningSince = iso(Date.now())
      stream(40, 4000)
    }))
    later(15_000, () => (s.replyAt = Date.now()))
  }
  const endSoon = () => {
    s.live = { ...s.live, lines: 140, ms: 14_000 }
    later(3000, () => {
      const text = liveText(s.live)
      s.live = null
      later(HAND_OFF_LAG_MS, () => push({ kind: 'message', role: 'assistant', time: iso(Date.now()), text }))
      later(HAND_OFF_LAG_MS + 700, () => {
        s.running = false
        s.working = null
      })
    })
  }
  const handOff = (token) => {
    s.running = true
    s.working = { id: 'w2', text: 'Question 21: list the panes.', attachments: [] }
    s.runningSince = iso(Date.now())
    stream(12, 1500)
    s.live.prefix = `${token} `
    later(2200, () => {
      const text = liveText(s.live)
      s.live = null
      later(HAND_OFF_LAG_MS, () => push({ kind: 'message', role: 'assistant', time: iso(Date.now()), text }))
      later(HAND_OFF_LAG_MS + 700, () => {
        s.running = false
        s.working = null
        s.replyAt = Date.now()
      })
    })
  }
  const send = (text, nonce) => {
    s.sentAt = Date.now()
    s.text = text
    if (scenario === 'unsent') {
      s.queued = [{ id: `sending-${nonce}`, text, attachments: [] }]
      return
    }
    if (scenario === 'second' || scenario === 'twice') {
      s.queued = [...s.queued, { id: `m${s.queued.length + 1}`, text, attachments: [] }]
      return
    }
    if (PICKED_UP.has(scenario)) {
      const attachments = IMAGE.has(scenario) && image ? [image.att] : []
      s.queued = [{ id: 'm1', text, attachments }]
      later(PICKUP_MS, () => run('m1', text, 2800, attachments))
      return
    }
    if (scenario === 'old') {
      s.frozen = { ...view(), old: true }
      s.oldUntil = Date.now() + OLD_MS
      run('m1', text, OLD_MS + 2000)
      return
    }
    if (scenario === 'queued') {
      s.queued = [{ id: 'q1', text, attachments: [] }]
      later(3000, () => finishNow())
      later(3900, () => push({ kind: 'message', role: 'user', time: iso(Date.now()), text, id: 'u-q1' }))
      later(4130, () => {
        s.queued = []
        s.running = true
        s.working = { id: 'q1', text, attachments: [] }
        s.runningSince = iso(Date.now() - 300)
      })
      later(5000, () => {
        s.replyAt = Date.now()
        stream(20, 2500)
      })
      return
    }
    if (scenario === 'race') {
      s.queued = [{ id: 'q1', text, attachments: [] }]
      later(1200, () => push({ kind: 'message', role: 'user', time: iso(Date.now()), text, id: 'u-q1' }))
      later(4000, () => {
        s.queued = []
        s.running = true
        s.working = { id: 'q1', text, attachments: [] }
        s.runningSince = iso(Date.now() - 2800)
      })
      later(4700, () => {
        s.replyAt = Date.now()
        stream(20, 2500)
      })
      return
    }
    s.queued = [{ id: 'q1', text, attachments: [] }]
    later(1500, () => (s.queued = []))
    later(2100, () => (s.queued = [{ id: 'q1', text, attachments: [], handed: true }]))
    later(4500, () => finishFirst(() => run('q1', text)))
  }
  const status = () => ({
    sessionId: STUB,
    provider: 'claude-code',
    transcriptId: STUB,
    cwd: '/tmp',
    running: s.running,
    busyIn: null,
    switchBlocked: null,
    runningSince: s.running ? s.runningSince : null,
    lastOutputAt: s.running ? iso(Date.now()) : null,
    lastOutputSource: s.running ? 'stream' : null,
    processAlive: s.running ? true : null,
    working: s.working,
    queued: s.queued,
    failed: [],
    lastRun: null,
    permissionMode: 'auto',
    error: null
  })
  const view = () => (s.frozen && Date.now() < s.oldUntil ? s.frozen : { status: status(), usage: { model: null, context: null, limits: null }, items: s.items.slice(), omitted: 0 })
  const liveText = (l) => (l.prefix ?? '') + replyText(Math.min(l.lines ?? 60, Math.floor(((Date.now() - l.started) / (l.ms ?? 6000)) * (l.lines ?? 60))))
  const turnText = (t) => segment(t.k).slice(0, Math.ceil(segment(t.k).length * Math.min(1, (Date.now() - t.start) / 1200)))
  const live = () => (s.running && s.turn ? { text: turnText(s.turn), tools: s.turn.tools, textAfter: s.turn.textAfter } : s.running && s.live ? { text: liveText(s.live), tools: [], textAfter: 0 } : null)
  return { s, scenario, view, live, send, arrive: scenario === 'nudgedend' ? endSoon : TURN.has(scenario) ? () => undefined : arrive, begin: TURN.has(scenario) ? turn : null, handOff, status, stop: () => s.timers.forEach(clearTimeout) }
}

const hashOf = (t) => {
  let h = 0
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0
  return h
}

export async function stubRoutes(page, chat, inbox, wait = null) {
  const jitter = () => 60 + Math.random() * 500
  let lastInbox = null
  const passOn = async (route) => {
    for (let i = 0; i < 3; i++) {
      const res = await route.fetch({ timeout: 8000 }).catch(() => null)
      if (res && res.status() !== 502) return route.fulfill({ response: res })
      await sleep(300 + i * 500)
    }
    return route.continue()
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  await page.route('**/__bridge/call', (route) => answer(route).catch(() => route.abort().catch(() => undefined)))
  const answer = async (route) => {
    let b
    try {
      b = JSON.parse(route.request().postData() ?? '{}')
    } catch {
      return route.continue()
    }
    const ok = (value) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, value }) })
    const args = b.args ?? []
    const about = JSON.stringify(args).includes(STUB)
    if (b.method === 'agent.openChat' && args[0] === STUB) {
      chat.opened = true
      return ok(chat.status())
    }
    if (b.method === 'ui.run') return ok(args[0] === 'ui.settings' || args[0] === 'ui.state' ? [] : null)
    if (/^(ui|window|terminal)\./.test(b.method) || /\.(set|dismiss|open\w*|focus|mark\w*|move|write|seen|read[A-Z]\w*)$/.test(b.method)) return ok(null)
    if (b.method === 'poll.ifChanged' && args[0] === 'inbox.view' && inbox) {
      const real = await route
        .fetch({ postData: JSON.stringify({ method: b.method, args: [args[0], args[1]] }), timeout: 5000 })
        .then((res) => res.json())
        .catch(() => null)
      if (real?.value?.value?.rows) lastInbox = real.value.value
      const v = structuredClone(lastInbox ?? { jarvis: null, rows: [] })
      if (!v.rows.some((r) => r.id === STUB)) v.rows.push({ id: STUB, name: 'Send check', hue: 200, model: null, kind: 'chat', role: 'SWE', doing: null, latest: null, unread: 0, state: 'idle', scope: null, cwd: '/tmp', at: new Date().toISOString() })
      return ok({ hash: `send-check-${Date.now()}`, value: v })
    }
    if (b.method === 'agent.send') {
      if (args[3] !== STUB) return route.abort()
      chat.send(args[0], args[2])
      if (chat.scenario === 'homed' || chat.scenario === 'second' || chat.scenario === 'unsent') return ok({ ...chat.status(), queued: [{ id: `sending-${args[2]}`, text: args[0], attachments: [] }] })
      if (chat.scenario === 'standin') return ok({ ...chat.status(), running: false, runningSince: null, processAlive: null, working: null, queued: [{ id: `sending-${args[2]}`, text: args[0], attachments: [] }] })
      await (wait ? wait(route, b.method) : sleep(chat.scenario === 'devbox' ? SEND_MS.devbox : SEND_MS.mac))
      return ok(chat.status())
    }
    if (b.method === 'sessions.running' && about) return ok(chat.scenario === 'standin' && chat.status().running ? [{ id: 'call-1', name: 'Bash', description: 'Run the tests', command: 'npm test', background: false, startedAt: iso(Date.now() - 5000), output: null, outputSeen: 'none' }] : [])
    if (b.method === 'attachments.add' && chat.image) return ok(chat.image.att)
    if (b.method === 'attachments.read' && chat.image && args[0] === chat.image.att.id) {
      await sleep(jitter())
      return ok({ mediaType: chat.image.att.mediaType, data: chat.image.data })
    }
    if (b.method === 'agent.openChat' && args[0] === STUB) {
      chat.opened = true
      return ok(chat.status())
    }
    if (b.method === 'agent.remove' && chat.scenario === 'unsent' && /^sending-/.test(String(args[0]))) return passOn(route)
    if (/^agent\.(sendNow|retry|update|remove|stop|rewind|newChat|openChat|discard|takeOver)$/.test(b.method)) return route.abort()
    if (!about || /^(reactions\.list|sessions\.running|chats\.held)$/.test(b.method)) return passOn(route)
    if (process.env.SC_TRACE && !/^(agent\.liveWait|poll\.ifChanged)$/.test(b.method)) TRACE.push([Date.now(), b.method, JSON.stringify(args).slice(0, 60)])
    if (b.method === 'agent.claudeOptions') return ok({ managed: true, model: '', fallback: null })
    if (b.method === 'poll.ifChanged' && args[0] === 'agent.view') {
      const v = chat.view()
      await (wait ? wait(route, b.method) : sleep(chat.scenario === 'devbox' ? 500 + jitter() : jitter()))
      const hash = `v${JSON.stringify(v).length}:${hashOf(JSON.stringify(v))}`
      if (process.env.SC_TRACE) TRACE.push([Date.now(), 'view', v.items?.length, v.status?.running, args[2] === hash ? 'same' : 'new'])
      return ok(args[2] === hash ? { hash } : { hash, value: v })
    }
    if (b.method === 'agent.view') return ok(chat.view())
    if (b.method === 'agent.liveWait') {
      await (wait ? wait(route, b.method) : sleep(80))
      const lv = chat.live()
      if (process.env.SC_TRACE) TRACE.push([Date.now(), 'live', lv ? lv.text.length : null])
      return ok({ hash: `l${Date.now()}`, value: lv })
    }
    if (b.method === 'agent.live') return ok(chat.live())
    if (b.method === 'poll.ifChanged' && args[0] === 'agent.outbox' && chat.scenario === 'second') return ok({ hash: 'ob1', value: [{ nonce: 'n0', text: EARLIER, at: iso(Date.now() - 3000), state: 'sending', why: '' }] })
    if (b.method === 'poll.ifChanged') return ok({ hash: 'none', value: null })
    return ok(null)
  }
}

export const SAMPLER = () => {
  window.__sendCheck = (token) => {
    const frames = (window.__frames = [])
    window.__enter = null
    if (window.__traceScroll && window.__scroller) {
      const sc = window.__scroller
      const d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
      const log = (window.__scrolls = [])
      Object.defineProperty(sc, 'scrollTop', { configurable: true, get: () => d.get.call(sc), set: (v) => { log.push([Math.round(performance.now()), Math.round(d.get.call(sc)), Math.round(v), new Error().stack.split('\n').slice(2, 6).map((l) => l.trim().replace(/\?[^:]*/, '')).join(' < ')]); d.set.call(sc, v) } })
      for (const m of ['scrollTo', 'scrollBy']) { const o = sc[m].bind(sc); sc[m] = (...a) => { log.push([Math.round(performance.now()), Math.round(d.get.call(sc)), JSON.stringify(a), m + ' ' + new Error().stack.split('\n').slice(2, 5).map((l) => l.trim().replace(/\?[^:]*/, '')).join(' < ')]); return o(...a) } }
      sc.addEventListener('scroll', () => log.push([Math.round(performance.now()), 'scroll', Math.round(d.get.call(sc)), sc.scrollHeight - sc.clientHeight]))
    }
    document.addEventListener('keydown', (e) => e.key === 'Enter' && !e.shiftKey && window.__enter === null && (window.__enter = { perf: performance.now(), wall: Date.now() }), true)
    document.addEventListener('mousedown', (e) => e.target instanceof Element && e.target.closest('.hxl-send') && window.__enter === null && (window.__enter = { perf: performance.now(), wall: Date.now() }), true)
    const probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;left:-10px;top:0;height:1px;width:1px;pointer-events:none'
    document.body.appendChild(probe)
    let odd = false
    const flip = () => {
      odd = !odd
      probe.style.width = odd ? '2px' : '1px'
      requestAnimationFrame(flip)
    }
    requestAnimationFrame(flip)
    new ResizeObserver(() => {
      const sc = window.__scroller
      if (sc?.isConnected) {
        const box = sc.getBoundingClientRect()
        const bubbles = [...sc.querySelectorAll('.t-msg')].filter((m) => m.textContent.includes(token) && m.getBoundingClientRect().height > 0)
        frames.push({
          perf: performance.now(),
          wall: Date.now(),
          box: [Math.round(box.top), Math.round(box.height)],
          st: [Math.round(sc.scrollTop), sc.scrollHeight],
          kids: [...[...sc.children].slice(0, 2), ...[...sc.children].slice(-6)].map((c) => `${c.className.split(' ').slice(0, 2).join('.')}:${Math.round(c.getBoundingClientRect().height)}`).join(' '),
          bubbles: bubbles.map((m) => {
            const r = m.getBoundingClientRect()
            const row = m.closest('.hxl-row, .hxl-live') ?? m
            let below = false
            for (let x = row.nextElementSibling; x && !below; x = x.nextElementSibling) below = x.classList.contains('hxl-row') || x.classList.contains('hxl-live')
            return { top: r.top - box.top, h: r.height, cls: m.className, below, img: !!m.querySelector('img'), label: m.querySelector('.msg-sent')?.textContent?.trim() ?? '' }
          }),
          away: sc.scrollHeight - sc.scrollTop - sc.clientHeight
        })
      }
    }).observe(probe)
  }
}

export function judge(frames, enter, replyAt, echoAt = null) {
  const faults = []
  const add = (t, what) => faults.length < 8 && faults.push(`${Math.round(t)} ms: ${what}`)
  const all = frames.filter((f) => f.perf >= enter.perf && (!replyAt || f.wall < replyAt))
  const first = all.findIndex((f) => f.bubbles.length)
  if (first < 0) return ['the message never showed']
  const shownAt = all[first].perf - enter.perf
  if (shownAt > FIRST_MS) add(shownAt, `first drawn ${Math.round(shownAt)} ms after Enter (at most ${FIRST_MS})`)
  const ref = all[first].bubbles[0]
  let still = true
  for (const f of all.slice(first)) {
    const t = f.perf - enter.perf
    if (f.bubbles.some((b) => b.below)) still = false
    if (!f.bubbles.length) add(t, 'the message vanished')
    else if (f.bubbles.length > 1) add(t, `the message showed ${f.bubbles.length} times`)
    else if (still) {
      const b = f.bubbles[0]
      if (Math.abs(b.h - ref.h) > 1) add(t, `its height went from ${Math.round(ref.h)} to ${Math.round(b.h)} px`)
      if (Math.abs(b.top - ref.top) > 1) add(t, `it moved ${Math.round(b.top - ref.top)} px`)
    }
    if (f.away > 1) add(t, `the chat was ${Math.round(f.away)} px off its bottom`)
    if (t > LABEL_MS && f.bubbles.some((b) => b.label.startsWith('Sending'))) add(t, `“Sending…” still showed ${Math.round(t)} ms after Enter (at most ${LABEL_MS}): label it from the window's own queue at once, and only show a problem state when the backend reports one`)
    if (echoAt && f.wall > echoAt + ECHO_MS && f.bubbles.some((b) => b.label)) add(t, `still labelled “${f.bubbles.find((b) => b.label).label}” ${Math.round(f.wall - echoAt)} ms after the transcript had the message: the pane isn't picking up the backend's new view`)
  }
  return faults
}

export function judgeHandOff(frames, endAt) {
  const faults = []
  const all = frames.filter((f) => f.wall <= endAt)
  const first = all.findIndex((f) => f.bubbles.length)
  if (first < 0) return ['the streamed reply never showed']
  const t0 = all[first].perf
  let gap = null
  for (const f of all.slice(first)) {
    const t = Math.round(f.perf - t0)
    if (!f.bubbles.length) gap ??= t
    else if (gap !== null) {
      faults.push(`${gap}–${t} ms: the reply vanished between its stream ending and the transcript having it (stream→final hand-off): keep the live row (data/live-reply.ts, useLiveHandOff/settleLive) until the transcript's last reply matches it`)
      gap = null
    }
    if (f.bubbles.length > 1 && faults.length < 4) faults.push(`${t} ms: the reply showed ${f.bubbles.length} times`)
  }
  if (gap !== null) faults.push(`${gap} ms on: the reply vanished at the end of its stream and never came back`)
  return faults.slice(0, 6)
}

const TRACE = []
const HOLD_PX = 10

async function settled(page, cap, quiet = 150) {
  await page
    .waitForFunction(
      (quiet) => {
        const el = window.__scroller
        if (!el) return true
        const now = `${Math.round(el.scrollTop)}:${el.scrollHeight}`
        const s = (window.__settle ??= { key: '', since: 0 })
        if (s.key !== now) Object.assign(s, { key: now, since: performance.now() })
        return performance.now() - s.since >= quiet
      },
      quiet,
      { polling: 50, timeout: cap }
    )
    .catch(() => undefined)
  await page.evaluate(() => delete window.__settle)
}
const FINISH_MS = 8000
const OBSERVE_MS = 10_000

async function scrolledUp(page, chat, layout, px) {
  await page.evaluate((trace) => ((window.__traceScroll = trace), window.__sendCheck('~none~')), !!process.env.SC_TRACE)
  if (chat.begin) {
    chat.begin()
    await page.waitForTimeout(3000)
  }
  const sc = await page.evaluateHandle(() => window.__scroller)
  const r = await sc.evaluate((el) => {
    const b = el.getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
  })
  await page.mouse.move(r.x, r.y)
  for (let i = 0; i < Math.ceil(px / 250); i++) {
    await page.mouse.wheel(0, -Math.min(250, px))
    await page.waitForTimeout(60)
  }
  const wheeled = await sc.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
  if (wheeled < px * 0.8)
    await sc.evaluate((el, px) => {
      const at = (y) => [new Touch({ identifier: 1, target: el, clientX: 100, clientY: y })]
      el.dispatchEvent(new TouchEvent('touchstart', { touches: at(200), bubbles: true }))
      el.dispatchEvent(new TouchEvent('touchmove', { touches: at(500), bubbles: true }))
      el.scrollTop -= px
      el.dispatchEvent(new TouchEvent('touchend', { touches: [], bubbles: true }))
    }, px)
  await settled(page, 800)
  const start = await sc.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const row = [...el.querySelectorAll('.hxl-row[data-index], .hxl-live')].find((x) => x.getBoundingClientRect().bottom - box.top > 40)
    const line = row && [...row.querySelectorAll('p, li')].find((x) => { const r = x.getBoundingClientRect(); return r.top - box.top > 0 && r.bottom < box.bottom })
    return row ? { index: row.dataset.index ?? 'live', text: line ? line.textContent.replace(/\s+/g, ' ').trim() : '', away: el.scrollHeight - el.scrollTop - el.clientHeight } : null
  })
  if (!start) return [`no transcript row to hold in view after scrolling up (${await sc.evaluate((el) => `${el.querySelectorAll('.hxl-row').length} rows, ${el.clientHeight} px tall, ${Math.round(el.scrollHeight - el.scrollTop - el.clientHeight)} px from its bottom`)})`]
  if (start.away < px * 0.8) return [`scrolling up left the chat only ${Math.round(start.away)} px from its bottom`]
  chat.arrive()
  const seen = await sc.evaluate(
    (el, [index, text, ms]) =>
      new Promise((done) => {
        const out = []
        const t0 = performance.now()
        const probe = document.createElement('div')
        probe.style.cssText = 'position:fixed;left:-10px;top:0;height:1px;width:1px;pointer-events:none'
        document.body.appendChild(probe)
        let odd = false
        const flip = () => {
          odd = !odd
          probe.style.width = odd ? '2px' : '1px'
          if (performance.now() - t0 < ms) requestAnimationFrame(flip)
        }
        const ro = new ResizeObserver(() => {
          const box = el.getBoundingClientRect()
          const row = text ? [...el.querySelectorAll('p, li')].find((x) => x.textContent.replace(/\s+/g, ' ').trim() === text) : el.querySelector(`[data-index="${index}"]`)
          out.push([Math.round(performance.now() - t0), row ? row.getBoundingClientRect().top - box.top : null, el.scrollHeight - el.scrollTop - el.clientHeight])
          if (window.__traceScroll) { const snap = [el.scrollTop, el.scrollHeight, ...[...el.children].map((r) => `${r.dataset.index ?? r.className.split(' ')[0]}@${Math.round(r.getBoundingClientRect().top - box.top)}+${Math.round(r.getBoundingClientRect().height)}:${(r.textContent ?? '').replace(/\s+/g, ' ').slice(0, 30)}`).slice(-8)]; if (out.length > 1 && Math.abs((out.at(-1)[1] ?? 0) - (out.at(-2)[1] ?? 0)) > 1) (window.__moved ??= []).push([out.at(-1)[0], Date.now(), snap, window.__snap]); window.__snap = snap }
          if (performance.now() - t0 < ms) return
          ro.disconnect()
          probe.remove()
          done({ out, t0, pill: [...document.querySelectorAll('.hxl-jump')].some((p) => p.getClientRects().length > 0 && el.parentElement?.contains(p)) })
        })
        ro.observe(probe)
        requestAnimationFrame(flip)
      }),
    [start.index, start.text, OBSERVE_MS]
  )
  if (process.env.SC_TRACE) writeFileSync(`/tmp/sj/scrolled-${layout}.json`, JSON.stringify({ seen, scrolls: await page.evaluate(() => window.__scrolls), moved: await page.evaluate(() => window.__moved), trace: TRACE.splice(0) }))
  const faults = []
  const said = new Set()
  const ref = seen.out[0][1]
  const still = STILL_PX[chat.scenario] ?? HOLD_PX
  const drift = Math.max(0, ...seen.out.filter(([t, top]) => t <= FINISH_MS && top !== null).map(([, top]) => Math.abs(top - ref)))
  console.error(`  send ${layout}:${chat.scenario} scrolled ${Math.round(start.away)} px up; the row he was reading drifted at most ${Math.round(drift)} px over ${FINISH_MS / 1000} s (${seen.out.length} frames)`)
  for (const [t, top, away] of seen.out) {
    if (t > FINISH_MS) break
    const kind = top === null ? "lost" : Math.abs(top - ref) > still ? "moved" : null
    if (!kind || said.has(kind)) continue
    said.add(kind)
    if (kind === "lost") faults.push(`${t} ms: the row he was reading left the page (drawn window moved)`)
    else if (kind === "bottom") faults.push(`${t} ms: the chat pulled him down to its bottom`)
    else faults.push(`${t} ms: the row he was reading moved ${Math.round(top - ref)} px (at most ${still})`)
  }
  const end = seen.out.at(-1)
  if (end[2] < 4) faults.push(`${end[0]} ms: the chat pulled him down to its bottom while new messages and the reply came in`)
  if (!seen.pill) faults.push('no “New activity below” / “Jump to latest” pill showed while he was scrolled up')
  return faults
}

async function readingDrag(page, marks) {
  if (process.env.SC_TRACE) await page.evaluate(() => ((window.__traceScroll = true), window.__sendCheck('~none~')))
  const sc = await page.evaluateHandle(() => window.__scroller)
  await sc.evaluate((el) => {
    el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'PageUp' }))
    el.scrollTop -= 1000
  })
  await settled(page, 800)
  const away = await sc.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
  if (process.env.SC_TRACE) writeFileSync(`/tmp/sj/reading-up-${await page.evaluate(() => innerWidth)}.json`, JSON.stringify({ marks, scrolls: await page.evaluate(() => window.__scrolls) }))
  if (away < 800) return [`scrolling up left the chat only ${Math.round(away)} px from its bottom`]
  await sc.evaluate(
    (el) =>
      new Promise((done) => {
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, buttons: 1 }))
        let n = 0
        const step = () => {
          el.scrollTop -= 12
          if (++n < 120) requestAnimationFrame(step)
          else done()
        }
        requestAnimationFrame(step)
      })
  )
  await settled(page, 2500, 300)
  await sc.evaluate((el) => {
    el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End' }))
    el.scrollTop = el.scrollHeight
  })
  for (let i = 0; i < 6 && !marks.some((m) => m.k === "sh"); i++) await page.waitForTimeout(100)
  if (process.env.SC_TRACE) writeFileSync(`/tmp/sj/reading-${await page.evaluate(() => innerWidth)}.json`, JSON.stringify({ marks, scrolls: await page.evaluate(() => window.__scrolls) }))
  const sh = marks.filter((m) => m.k === 'sh')
  return sh.filter((m) => m.mx > HOLD_PX).map((m) => `the scroll-hold probe (k:'sh') logged a ${m.mx} px move ${JSON.stringify(m.ms)} while only his own scrolling moved the page: it must count only frames where the content above the row shifted`)
}

async function removeUnsent(page, phone) {
  const row = page.locator(`${phone ? '.ph-chat ' : ''}.hxl-queued >> visible=true`).last()
  await row.waitFor({ timeout: 5000 }).catch(() => undefined)
  if (!(await row.count())) return ['the queued row never showed for a message sent while the chat was busy']
  await row.hover().catch(() => undefined)
  const remove = row.locator('button[aria-label="Remove queued message"]')
  if (!(await remove.count())) return [`the queued row has no Remove button (row: ${(await row.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120)})`]
  const answered = page.waitForResponse((r) => r.url().includes('/__bridge/call') && (r.request().postData() ?? '').includes('"agent.remove"'), { timeout: 30_000 }).then((r) => r.text()).catch((e) => `no answer: ${e.message.split('\n')[0]}`)
  await remove.click({ force: true })
  const error = page.locator('.hxl-queued-error >> visible=true').first()
  await error.waitFor({ timeout: 20_000 }).catch(() => undefined)
  const said = (await error.textContent().catch(() => null))?.trim() ?? ''
  if (!said) return [`Remove on a message still on its way showed nothing within 20 s (agent.remove answered ${(await answered).slice(0, 200)})`]
  return /already been sent/i.test(said) ? [`Remove on a message still on its way (its row is the “sending-…” stand-in) said “${said}”: the message wasn't sent yet; resolve the stand-in to its queue entry by nonce, or say it is still on its way`] : []
}

async function twice(page, box, marks, sent) {
  const t0 = Date.now()
  await sent
  await settled(page, Math.max(0, 1500 - (Date.now() - t0)))
  await box.fill(`Also sc${Math.random().toString(36).slice(2, 8)}`)
  await box.press('Enter')
  let first = null
  for (let i = 0; i < 350 && !first; i++) {
    await page.waitForTimeout(100)
    first = marks.filter((m) => m.k === 'sm').sort((a, b) => a.t - b.t)[0] ?? null
  }
  if (!first) return ['the first message’s send probe (k:\'sm\') never wrote its journal line']
  const faults = []
  if (first.end !== 'n') faults.push(`the first message’s send probe ended “${first.end}”, not “n”: a newer send in the same chat must end it, or his own second message landing below counts as the first one jumping`)
  if (first.mx > HOLD_PX) faults.push(`the first message’s send probe logged a ${first.mx} px move ${JSON.stringify(first.ms)}`)
  return faults
}

async function scenarioRun(browser, url, layout, scenario, keep) {
  const phone = layout === 'phone'
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1400, height: 900 }, reducedMotion: 'no-preference', ...(phone ? { hasTouch: true, deviceScaleFactor: 2 } : {}) })
  try {
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const marks = []
    page.on('console', (m) => m.text().startsWith('journal {') && marks.push(JSON.parse(m.text().slice(8))))
    let chat = stubChat(scenario)
    const shown = { send: (t) => chat.send(t), view: () => chat.view(), live: () => chat.live(), status: () => chat.status(), scenario, opened: phone, image: null }
    await stubRoutes(page, shown, !phone)
    await page.addInitScript(SAMPLER)
    await page.goto(`${url.replace(/#.*$/, '')}${JOURNAL.has(scenario) ? '&journal' : ''}#/jarvis/${STUB}`, { waitUntil: 'load' })
    if (process.env.SC_CSS) await page.addStyleTag({ content: process.env.SC_CSS })
    if (process.env.SC_TRACE) {
      page.on('console', (m) => console.error('console', m.type(), m.text().slice(0, 200)))
      page.on('response', (r) => r.status() >= 400 && console.error('http', r.status(), r.request().postData()?.slice(0, 160)))
      page.on('framenavigated', (f) => f === page.mainFrame() && console.error('navigated', f.url().replace(/bridge=[^&#]+/, 'bridge=…')))
    }
    const box = page.locator(`${phone ? '.ph-chat ' : ''}.hxl-composer textarea >> visible=true`).first()
    await box.waitFor({ timeout: 90_000 })
    for (let i = 0; i < 300 && (await box.getAttribute('placeholder'))?.startsWith('Loading'); i++) await page.waitForTimeout(100)
    for (let i = 0; i < 600 && !shown.opened; i++) await page.waitForTimeout(100)
    if (!shown.opened) return ['the stub chat never opened in the New chat screen’s middle pane']
    if (IMAGE.has(scenario)) {
      const data = await page.evaluate(() => {
        const c = document.createElement('canvas')
        c.width = 1200
        c.height = 800
        const g = c.getContext('2d')
        const grad = g.createLinearGradient(0, 0, 1200, 800)
        grad.addColorStop(0, '#3a6ea5')
        grad.addColorStop(1, '#e8a33d')
        g.fillStyle = grad
        g.fillRect(0, 0, 1200, 800)
        return c.toDataURL('image/png').split(',')[1]
      })
      const buf = Buffer.from(data, 'base64')
      shown.image = { data, buf, att: { id: createHash('sha256').update(buf).digest('hex'), name: 'Screenshot.png', kind: 'image', mediaType: 'image/png', size: buf.length, width: 1200, height: 800 } }
    }
    chat.stop()
    chat = stubChat(scenario, shown.image)
    await box.evaluate((b) => (window.__scroller = b.closest('.hxl-chat')?.querySelector('.hxl-transcript')))
    const t1 = Date.now()
    await page.waitForResponse((r) => r.url().includes('/__bridge/call') && /"agent\.view"/.test(r.request().postData() ?? ''), { timeout: 2500 }).catch(() => undefined)
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    await settled(page, Math.max(0, 2500 - (Date.now() - t1)), 300)
    const token = `sc${Math.random().toString(36).slice(2, 8)}`
    for (let i = 0; i < 600 && (await box.isDisabled()); i++) await page.waitForTimeout(100)
    await box.click()
    await box.evaluate((b) => (window.__scroller = b.closest('.hxl-chat')?.querySelector('.hxl-transcript')))
    if (scenario === 'handoff') {
      await page.evaluate((t) => window.__sendCheck(t), token)
      chat.handOff(token)
      for (let i = 0; i < 120 && !(chat.s.replyAt && Date.now() > chat.s.replyAt + 1500); i++) await page.waitForTimeout(100)
      const frames = await page.evaluate(() => window.__frames)
      chat.stop()
      if (keep) writeFileSync(`/tmp/send-check-${layout}-${scenario}.json`, JSON.stringify({ frames, replyAt: chat.s.replyAt }))
      return [...errors.map((e) => `page error: ${e}`), ...judgeHandOff(frames, Date.now())]
    }
    if (scenario === 'reading') {
      chat.arrive()
      return [...errors.map((e) => `page error: ${e}`), ...(await readingDrag(page, marks))]
    }
    if (SCROLL_UP[scenario]) return [...errors.map((e) => `page error: ${e}`), ...(await scrolledUp(page, chat, layout, SCROLL_UP[scenario]))]
    if (shown.image) {
      const input = (await box.evaluateHandle((b) => b.closest('.hxl-chat')?.querySelector('input[type=file]') ?? null)).asElement()
      if (!input) return ['the composer has no file input to attach the image with']
      await input.setInputFiles({ name: shown.image.att.name, mimeType: shown.image.att.mediaType, buffer: shown.image.buf })
      const staged = await box.evaluate(async (b) => {
        const chat = b.closest('.hxl-chat')
        for (let i = 0; i < 600; i++) {
          if ([...(chat?.querySelectorAll('img') ?? [])].some((img) => !img.closest('.hxl-transcript') && img.complete && img.naturalWidth)) return true
          await new Promise((r) => setTimeout(r, 100))
        }
        return false
      })
      if (!staged) {
        if (process.env.SC_TRACE) console.error('composer', await box.evaluate((b) => b.closest('.hxl-composer')?.outerHTML.slice(0, 1500)))
        return ['the image never showed as attached in the composer']
      }
    }
    await box.fill(`${scenario === 'quote' ? QUOTE : ''}Then check the pane once more, please. ${token}`)
    const sent = page.waitForResponse((r) => r.url().includes('/__bridge/call') && /"agent\.send"/.test(r.request().postData() ?? ''), { timeout: 1500 }).catch(() => undefined)
    await page.evaluate(([t, trace]) => ((window.__traceScroll = trace), window.__sendCheck(t)), [token, !!process.env.SC_TRACE])
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    if (scenario === 'race') await page.locator(`${phone ? '.ph-chat ' : ''}.hxl-send >> visible=true`).first().click()
    else await box.press('Enter')
    const focused = await box.evaluate((b) => document.activeElement === b)
    await page.evaluate(() => {
      const t0 = performance.now()
      const lost = (window.__keyboard = [])
      let was = document.activeElement
      const look = () => {
        const now = document.activeElement
        if (was instanceof HTMLTextAreaElement && now !== was) lost.push({ ms: Math.round(performance.now() - t0), gone: !was.isConnected, disabled: was.disabled, to: now ? `${now.tagName.toLowerCase()}.${[...now.classList].join('.')}` : 'none' })
        was = now
        if (lost.length < 5) requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    })
    if (scenario === 'unsent') {
      const faults = await removeUnsent(page, phone)
      chat.stop()
      return [...errors.map((e) => `page error: ${e}`), ...faults]
    }
    if (scenario === 'blur') {
      await page.waitForTimeout(1000)
      const back = await box.evaluate(async (b) => {
        b.blur()
        await new Promise((r) => setTimeout(r, 300))
        return document.activeElement === b
      })
      chat.stop()
      return [...errors.map((e) => `page error: ${e}`), ...(phone && !back ? ['after an unprompted blur 1 s after sending, the phone message box stayed unfocused (on the phone that closes the keyboard and moves the chat)'] : [])]
    }
    if (scenario === 'twice') {
      const faults = await twice(page, box, marks, sent)
      chat.stop()
      return [...errors.map((e) => `page error: ${e}`), ...faults]
    }
    const until = Date.now() + 15_000 + (scenario === 'old' ? OLD_MS : 0)
    while (Date.now() < until && !(chat.s.replyAt && Date.now() > chat.s.replyAt + 300)) await page.waitForTimeout(100)
    const { frames, enter, scrolls, keyboard } = await page.evaluate(() => ({ frames: window.__frames, enter: window.__enter, scrolls: window.__scrolls, keyboard: window.__keyboard }))
    chat.stop()
    const closed = (keyboard ?? []).map((k) => `the message box lost focus ${k.ms} ms after sending (${k.gone ? 'it was replaced' : k.disabled ? 'it was disabled' : `focus went to ${k.to}`}); on the phone that closes the keyboard and moves the chat`)
    if (keep) writeFileSync(`/tmp/send-check-${layout}-${scenario}.json`, JSON.stringify({ frames, enter, scrolls, replyAt: chat.s.replyAt }))
    if (!enter) return ['Enter never reached the message box']
    if (!chat.s.sentAt) return [`the message was never sent${errors.length ? ` (${errors[0]})` : ''}`]
    const noImage = shown.image && !frames.some((f) => f.bubbles.some((b) => b.img)) ? ['the sent message never showed its image'] : []
    return [...errors.map((e) => `page error: ${e}`), ...noImage, ...(focused ? [] : ['sending took focus out of the message box (on the phone that closes the keyboard and drops the chat)']), ...closed, ...judge(frames, enter, chat.s.replyAt, PICKED_UP.has(scenario) ? chat.s.echoAt : null)]
  } finally {
    for (const p of ctx.pages()) await p.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => undefined)
    await ctx.close().catch(() => undefined)
  }
}

const JOBS = Number(process.env.SEND_CHECK_JOBS) || 1

export async function sendCheck(browser, url, keep = false, only = null, pick = null, jobs = JOBS, progress = null) {
  const runs = []
  for (const layout of ['desktop', 'phone'])
    for (const scenario of (only ? [only] : ['idle', 'devbox', 'image', 'homed', 'quote', 'busy', 'standin', 'second', 'race', 'queued', 'old', 'scrolled', 'twice', 'reading', 'unsent', 'handoff', 'nudgedend', 'streaming', 'streamnudge', 'blur'])) if (!pick || pick.includes(`${layout}:${scenario}`)) runs.push({ layout, scenario })
  const results = new Array(runs.length)
  let next = 0
  const worker = async () => {
    while (next < runs.length && !(progress && Date.now() > progress.deadline)) {
      const i = next++
      const { layout, scenario } = runs[i]
      const t = Date.now()
      const attempt = () => scenarioRun(browser, url, layout, scenario, keep).catch((e) => ({ error: String(e.message ?? e).split('\n')[0] }))
      let faults = await attempt()
      if (faults.error) faults = await attempt()
      if (faults.error) faults = [`the scenario couldn't run twice in a row: ${faults.error}`]
      console.error(`  send ${layout}:${scenario} ${faults.length ? '✗' : 'ok'} ${((Date.now() - t) / 1000).toFixed(1)} s (${results.filter(Boolean).length + 1}/${runs.length})`)
      progress?.done.push(`send:${layout}:${scenario}`)
      results[i] = faults.length ? { screen: `send:${layout}:${scenario}`, kind: 'send', text: `A sent message didn't hold still (scripts/send-check.mjs):\n  ${faults.join('\n  ')}` } : { ok: true }
    }
  }
  if (progress) progress.planned.push(...runs.map((r) => `send:${r.layout}:${r.scenario}`))
  await Promise.all(Array.from({ length: Math.min(jobs, runs.length) }, worker))
  return results.filter((r) => !r.ok)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null
  const target = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--only')
  const url = target && /^https?:/.test(target) ? target : execFileSync('node', [join(import.meta.dirname, 'browser.mjs'), ...(target ? [target] : []), '--headless'], { encoding: 'utf8' }).match(/https?:\/\/\S+bridge=\S+/)?.[0]
  if (!url) throw new Error('npm run browser printed no address')
  const findings = await withBrowser((browser) => sendCheck(browser, url, args.includes('--keep'), only))
  for (const f of findings) console.log(`✗ ${f.screen}: ${f.text}\n`)
  console.log(findings.length ? `${findings.length} send scenario(s) failed` : 'Sent messages held still in every scenario')
  process.exit(findings.length ? 1 : 0)
}
