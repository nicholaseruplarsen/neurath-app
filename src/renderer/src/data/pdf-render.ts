export interface Rendered {
  src: unknown
  zoom: number
  dpr: number
}

export const needsRender = (done: Rendered | null, near: boolean, want: Rendered): boolean =>
  near && !(done && done.src === want.src && done.zoom === want.zoom && done.dpr === want.dpr)

export const yieldEach = (schedule: (fn: () => void) => void) => (cont: () => void) => schedule(cont)

export type Slice = 'run' | 'wait'

export const SLICE_ROOM_MS = 8
export const sliceAt = (inputPending: boolean, idleLeftMs: number | null): Slice => (inputPending ? 'wait' : idleLeftMs === null || idleLeftMs >= SLICE_ROOM_MS ? 'run' : 'wait')

export const NEAR = '150% 0px'
export const SEEN = '25% 0px'

export const pageBox = (w: number, h: number) => ({ width: w, height: h, containIntrinsicSize: `${w}px ${h}px` })

export interface PdfPlace {
  page: number
  frac: number
  left: number
}

export function placeAt(tops: number[], heights: number[], scrollTop: number, scrollLeft: number): PdfPlace | null {
  if (tops.length === 0 || heights.length < tops.length) return null
  let i = tops.findIndex((t) => t > scrollTop) - 1
  if (i < 0) i = tops[tops.length - 1] <= scrollTop ? tops.length - 1 : 0
  return { page: i + 1, frac: (scrollTop - tops[i]) / heights[i], left: scrollLeft }
}
