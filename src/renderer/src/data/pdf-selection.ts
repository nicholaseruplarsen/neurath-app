const layers = new Map<HTMLElement, HTMLElement>()
let listening = false
let pointerDown = false
let prevRange: Range | null = null

export const resetDue = (selecting: boolean, endIsLast: boolean, sized: boolean): boolean => selecting || !endIsLast || sized

function reset(end: HTMLElement, layer: HTMLElement) {
  if (!resetDue(layer.classList.contains('selecting'), layer.lastChild === end, !!(end.style.width || end.style.height))) return
  layer.append(end)
  end.style.width = ''
  end.style.height = ''
  layer.classList.remove('selecting')
}

function listen() {
  if (listening) return
  listening = true
  document.addEventListener('pointerdown', () => {
    pointerDown = true
    prevRange = null
  })
  document.addEventListener('pointerup', () => {
    pointerDown = false
    layers.forEach(reset)
  })
  window.addEventListener('blur', () => {
    pointerDown = false
    layers.forEach(reset)
  })
  document.addEventListener('keyup', () => {
    if (!pointerDown) layers.forEach(reset)
  })
  document.addEventListener('selectionchange', () => {
    const sel = document.getSelection()
    if (!sel || sel.rangeCount === 0) {
      layers.forEach(reset)
      return
    }
    const range = sel.getRangeAt(0)
    if (sel.isCollapsed && !prevRange) return layers.forEach(reset)
    const active = new Set<HTMLElement>()
    for (const layer of layers.keys()) if (range.intersectsNode(layer)) active.add(layer)
    for (const [layer, end] of layers) {
      if (active.has(layer)) layer.classList.add('selecting')
      else reset(end, layer)
    }
    const startMoved = prevRange !== null && (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 || range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0)
    let anchor: Node | null = startMoved ? range.startContainer : range.endContainer
    if (anchor?.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode
    const parent = (anchor as HTMLElement | null)?.parentElement?.closest<HTMLElement>('.textLayer')
    const end = parent ? layers.get(parent) : undefined
    if (end && parent && anchor && anchor.parentElement) {
      end.style.width = parent.style.width
      end.style.height = parent.style.height
      anchor.parentElement.insertBefore(end, startMoved ? anchor : anchor.nextSibling)
    }
    prevRange = range.cloneRange()
  })
}

export function trackTextLayer(layer: HTMLElement): () => void {
  listen()
  const end = document.createElement('div')
  end.className = 'endOfContent'
  layer.append(end)
  layers.set(layer, end)
  layer.addEventListener('mousedown', () => layer.classList.add('selecting'))
  return () => {
    layers.delete(layer)
  }
}
