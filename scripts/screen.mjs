import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { readBridge } from './bridge-proxy.mjs'
import { recordShot } from './proof.mjs'
import { MAX_WIDTH, shotPath, shrink } from './shrink.mjs'
import { skipIfIterating } from './iteration.mjs'

skipIfIterating('screen')

const fullSize = process.argv.includes('--full-size')
const [out, target] = process.argv.slice(2).filter((a) => a !== '--full-size')
if (!out || out.startsWith('-')) {
  console.error(`npm run screen -- <out.png> [css-selector] [--full-size]\nWrites a JPEG at most ${MAX_WIDTH} px wide (out.png becomes out.jpg); --full-size keeps the full PNG.`)
  process.exit(2)
}
const bridge = readBridge()
if (!bridge) {
  console.error('No running Neurath backend with the browser bridge here (on devbox: the Mac isn’t connected, ~/.neurath/mac-bridge.json is missing). Not checked on screen.')
  process.exit(2)
}
const origin = `http://127.0.0.1:${bridge.port}`

async function call(method, ...args) {
  const r = await fetch(`${origin}/__bridge/call`, {
    method: 'POST',
    headers: { authorization: `Bearer ${bridge.token}`, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ method, args })
  })
  const o = await r.json()
  if (!o.ok) throw new Error(o.error)
  return o.value
}

try {
  const shot = await call('ui.run', 'ui.screenshot', target ? [target] : [])
  const want = resolve(shotPath(out, fullSize))
  const raw = fullSize ? want : `${want}.raw.png`
  mkdirSync(dirname(want), { recursive: true })
  if (!bridge.remote && existsSync(shot.path)) copyFileSync(shot.path, raw)
  else writeFileSync(raw, Buffer.from((await call('files.image', shot.path)).data, 'base64'))
  const dest = shrink(raw, want)
  const overlay = typeof shot.overlay === 'string' ? shot.overlay : shot.overlay === null ? false : undefined
  recordShot(dest, 'screen', target ?? 'window', { overlay: overlay === undefined ? 'unknown' : Boolean(overlay) })
  const box = shot.bounds ? `, ${shot.target} at ${shot.bounds.x},${shot.bounds.y} ${shot.bounds.width}×${shot.bounds.height} CSS px` : ''
  console.log(`${dest}  ${Math.round(statSync(dest).size / 1000)} KB, captured ${shot.width}×${shot.height} px${dest === raw ? '' : `, saved at most ${MAX_WIDTH} px wide`}, screen ${shot.screen}${box}. Read it once.`)
  if (overlay) {
    console.error(`A Vite error overlay is showing in his window: ${overlay}`)
    process.exit(3)
  }
  if (overlay === undefined) console.log('Not checked: whether a Vite error overlay shows (the window runs a renderer from before ui.screenshot reported it).')
} catch (e) {
  console.error(`ui.screenshot: ${e.message}`)
  process.exit(1)
}
