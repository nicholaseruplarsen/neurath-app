interface ReloadApi {
  pending: () => string | null
  since: () => number
  now: () => void
}

const api = (): ReloadApi | undefined => (window as unknown as { __neurathReload?: ReloadApi }).__neurathReload

export function heldReload(): { why: string; since: number } | null {
  const why = api()?.pending() ?? null
  return why ? { why, since: api()?.since() || Date.now() } : null
}

export function reloadNow(): { reloading: boolean; why: string | null } {
  const why = api()?.pending() ?? null
  if (why) api()?.now()
  return { reloading: !!why, why }
}
