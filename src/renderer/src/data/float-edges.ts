export type ResizeEdge = 'x' | 'y' | 'xy' | 'n' | 'w' | 'nw' | 'ne'

export const EDGE_X: Record<ResizeEdge, number> = { x: 1, y: 0, xy: 1, n: 0, w: -1, nw: -1, ne: 1 }
export const EDGE_Y: Record<ResizeEdge, number> = { x: 0, y: 1, xy: 1, n: -1, w: 0, nw: -1, ne: -1 }
