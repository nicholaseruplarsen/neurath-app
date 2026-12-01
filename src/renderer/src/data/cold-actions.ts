export const COLD_REASON = 'This chat’s full log is still loading; try again in a second'

export function coldBlocked(d: { cold?: string }): string | undefined {
  return d.cold === 'true' ? COLD_REASON : undefined
}
