export type FollowMove = 'stay' | 'jump' | 'glide'

export interface FollowMeasure {
  scrollHeight: number
  clientHeight: number
  scrollTop: number
  gliding: boolean
  quick: boolean
}

export function followMove(m: FollowMeasure): FollowMove {
  if (m.clientHeight <= 0) return 'stay'
  const gap = m.scrollHeight - m.clientHeight - m.scrollTop
  if (gap <= 0.5 || m.gliding) return 'stay'
  return m.quick || gap > m.clientHeight ? 'jump' : 'glide'
}
