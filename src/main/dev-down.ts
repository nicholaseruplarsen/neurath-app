import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function devCheckout(root: string): string | null {
  try {
    const list = execFileSync('git', ['-C', root, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', timeout: 10_000 })
    const block = list.split('\n\n').find((b) => /\nbranch refs\/heads\/dev(\n|$)/.test(b))
    return block?.match(/^worktree (.+)$/m)?.[1] ?? null
  } catch {
    return null
  }
}

const readJson = <T>(f: string): T | null => {
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as T
  } catch {
    return null
  }
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export function devDownReason(dir = join(homedir(), '.neurath')): string {
  const start = readJson<{ error: string | null; at: string }>(join(dir, 'preview-start.json'))
  const s = readJson<{ state: string; reason: string; since: string | null }>(join(dir, 'window-state.json'))
  if (start?.error && (!s?.since || start.at > s.since)) return start.error
  if (s?.state === 'stopped') return `It stopped: ${s.reason}`
  return 'It is starting.'
}

export function devDownPage(backend: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Neurath</title><style>
html{background:#141414;color:#e8e8e6;font:14px/1.5 -apple-system,system-ui,sans-serif}body{margin:0;display:grid;place-items:center;min-height:100vh}
main{max-width:520px;padding:32px}h1{font-size:17px;font-weight:600;margin:0 0 8px}p{margin:0 0 12px;white-space:pre-wrap;word-break:break-word}.dim{color:#9a9a96}
button{margin-top:8px;padding:8px 16px;font:inherit;color:#141414;background:#e8e8e6;border:0;border-radius:6px;transition:opacity var(--dur,.15s)}button:hover{opacity:.85}button:disabled{opacity:.5}
</style></head><body><main role="alert"><h1>Dev isn’t running</h1><p>${esc(devDownReason())}</p>
<p class="dim">The window shows only dev, never the release. It comes back here by itself once the dev preview starts (the keeper tries every 15 s). Backend: ${esc(backend)}.</p>
<button id="retry" autofocus>Retry</button><p id="out" class="dim"></p></main><script>
const b = document.getElementById('retry'), out = document.getElementById('out')
b.onclick = async () => {
  b.disabled = true; out.textContent = 'Starting dev…'
  try { await window.neurath.call('preview.restart', 'Retry on the window’s “Dev isn’t running” screen'); out.textContent = 'Started; the window switches to it in a moment.' }
  catch (e) { out.textContent = String(e && e.message || e); b.disabled = false }
}
addEventListener('keydown', (e) => { if (e.key === 'Enter' && !b.disabled) b.click() })
setTimeout(() => location.reload(), 20000)
</script></body></html>`
}
