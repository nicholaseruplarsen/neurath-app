import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchChromium } from './chromium.mjs'

const pdf = resolve(process.argv[2] ?? '')
const pages = Number(process.argv[3]) || 12
const dist = join(import.meta.dirname, '..', 'node_modules', 'pdfjs-dist', 'build')
const page = (mode) => `<!doctype html><input id=i autofocus><div id=host></div><script type=module>
import * as P from '/b/pdf.min.mjs'
P.GlobalWorkerOptions.workerSrc = '/b/pdf.worker.min.mjs'
if ('${mode}' === 'after') P.GlobalWorkerOptions.rendererSrc = '/b/pdf.renderer.min.mjs'
const SLICE = 8
const pending = () => Boolean(navigator.scheduling?.isInputPending?.())
const whenIdle = (c) => requestIdleCallback((d) => (pending() ? false : d.didTimeout || d.timeRemaining() >= SLICE) ? c() : whenIdle(c), { timeout: 200 })
const sched = '${mode}' === 'after' ? whenIdle : (f) => requestAnimationFrame(() => f())
const keys = [], gaps = []
let last = performance.now(), on = true
const tick = (t) => { gaps.push(t - last); last = t; if (on) requestAnimationFrame(tick) }
requestAnimationFrame(tick)
document.getElementById('i').addEventListener('keydown', (e) => { const t0 = e.timeStamp; requestAnimationFrame(() => setTimeout(() => keys.push(performance.now() - t0), 0)) })
window.run = async () => {
  const doc = await P.getDocument({ data: new Uint8Array(await (await fetch('/doc.pdf')).arrayBuffer()) }).promise
  const t = performance.now()
  let inWorker = 0
  for (let n = 1; n <= Math.min(${pages}, doc.numPages); n++) {
    const p = await doc.getPage(n)
    const vp = p.getViewport({ scale: 3 })
    const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height)
    c.style.width = '400px'
    const task = p.render({ canvas: c, viewport: vp }); task.onContinue = (f) => sched(f)
    await task.promise
    if (task.isWorkerRendering) inWorker++
    document.getElementById('host').replaceChildren(c)
  }
  on = false
  const q = (a, f) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * f))] ?? 0) }
  return { inWorker, renderMs: Math.round(performance.now() - t), keys: keys.length, keyP50: q(keys, .5), keyP90: q(keys, .9), keyMax: q(keys, 1), frameMax: Math.round(Math.max(...gaps.slice(1))), framesOver50: gaps.filter((g) => g > 50).length }
}
</script>`
const server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x')
  if (u.pathname === '/doc.pdf') return res.end(readFileSync(pdf))
  if (u.pathname.startsWith('/b/')) return (res.setHeader('content-type', 'text/javascript'), res.end(readFileSync(join(dist, u.pathname.slice(3)))))
  res.setHeader('content-type', 'text/html')
  res.end(page(u.searchParams.get('m')))
}).listen(0)
const port = server.address().port
const browser = await launchChromium()
const out = {}
for (const mode of ['before', 'after', 'before', 'after']) {
  const tab = await browser.newPage({ deviceScaleFactor: 2 })
  await tab.goto(`http://127.0.0.1:${port}/?m=${mode}`)
  await tab.waitForFunction(() => typeof window.run === 'function')
  const run = tab.evaluate(() => window.run())
  let done = false
  void run.finally(() => (done = true))
  while (!done) await tab.keyboard.press('a', { delay: 0 }).then(() => new Promise((r) => setTimeout(r, 40)))
  ;(out[mode] ??= []).push(await run)
  await tab.close()
}
await browser.close()
server.close()
console.log(JSON.stringify(out, null, 1))
