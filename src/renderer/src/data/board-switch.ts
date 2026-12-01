export const SIDEBAR_VIEW_KEY = 'sidebar.view'
export const BOARD_CHANNEL_KEY = 'board.channel'
export const BOARD_KEEP_WARM_MS = 20_000
export const BOARD_SWITCH_WAIT_MS = 1_500

export function boardChannel(list: readonly { id: string; name?: string | null }[], picked: string): string {
  return list.find((c) => c.id === picked)?.id ?? list.find((c) => c.name === 'Harness')?.id ?? list[0]?.id ?? ''
}

export function switchesToBoard(key: string, value: unknown, picked: string): string | null {
  if (key === SIDEBAR_VIEW_KEY) return value === 'board' ? picked : null
  if (key === BOARD_CHANNEL_KEY) return typeof value === 'string' ? value : null
  return null
}

export const boardNeedsWarm = (channel: string, ageMs: number, everyMs = BOARD_KEEP_WARM_MS): boolean => !!channel && !(ageMs < everyMs)
