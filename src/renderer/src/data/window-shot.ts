type Box = { x: number; y: number; width: number; height: number }

const toBase64 = (bytes: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function boundsOf(target: string): Box {
  let el: Element | null
  try {
    el = document.querySelector(target)
  } catch {
    throw new Error(`${target} isn’t a CSS selector`)
  }
  if (!el) throw new Error(`Nothing in the window matches ${target} now (ui.state says what it shows)`)
  const r = el.getBoundingClientRect()
  const x = Math.max(0, r.left)
  const y = Math.max(0, r.top)
  const width = Math.min(window.innerWidth, r.right) - x
  const height = Math.min(window.innerHeight, r.bottom) - y
  if (width < 1 || height < 1) throw new Error(`${target} isn’t visible in the window now (hidden, empty or scrolled out of view)`)
  return { x, y, width, height }
}

export async function windowShot(target?: unknown): Promise<{ png: string; width: number; height: number; bounds: Box | null; target: string; screen: string; at: string; overlay: string | null }> {
  if (typeof window.neurath?.capture !== 'function')
    throw new Error('This window’s main process can’t capture yet: ui.screenshot works once Owner runs a release with it (the first after 1.6.1). Until then, write "not checked on screen".')
  const t = typeof target === 'string' && target.trim() && target.trim() !== 'window' ? target.trim() : ''
  const bounds = t ? boundsOf(t) : null
  const whole = await window.neurath.capture().catch((e: Error) => {
    if (/UnknownVizError/.test(String(e?.message ?? e)))
      throw new Error('The window isn’t being drawn right now (covered, minimized, on another Space, or the Mac’s display is asleep or locked), so there is nothing to capture. Write "not checked on screen", or try again when Owner is at the Mac.')
    throw e
  })
  const bitmap = await createImageBitmap(new Blob([whole as BlobPart], { type: 'image/png' }))
  const scale = bitmap.width / window.innerWidth
  let png = whole
  let width = bitmap.width
  let height = bitmap.height
  if (bounds) {
    const sx = Math.round(bounds.x * scale)
    const sy = Math.round(bounds.y * scale)
    width = Math.max(1, Math.min(bitmap.width - sx, Math.round(bounds.width * scale)))
    height = Math.max(1, Math.min(bitmap.height - sy, Math.round(bounds.height * scale)))
    const canvas = new OffscreenCanvas(width, height)
    canvas.getContext('2d')?.drawImage(bitmap, sx, sy, width, height, 0, 0, width, height)
    png = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
  }
  bitmap.close()
  const round = (b: Box): Box => ({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) })
  return {
    png: toBase64(png),
    width,
    height,
    bounds: bounds && round(bounds),
    target: t || 'window',
    screen: window.location.hash.replace(/^#\/?/, '') || 'harness',
    at: new Date().toISOString(),
    overlay: viteOverlay()
  }
}

function viteOverlay(): string | null {
  const el = document.querySelector('vite-error-overlay')
  if (!el) return null
  return (el.shadowRoot?.querySelector('.message')?.textContent ?? 'Vite error overlay').trim().slice(0, 300)
}
