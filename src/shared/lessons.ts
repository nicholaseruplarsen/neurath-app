export type LessonsStatus = { reachable: true; url: string } | { reachable: false; url: string; error: string }

export const LESSONS_URL = 'http://127.0.0.1:3010'

export const LESSONS_MAC_URL = 'http://127.0.0.1:47310'

export const LESSONS_PARTITION = 'persist:lessons'

export const SOCRATIC_PLUGIN = 'socratic-tutor'

export type SocraticStatus = { installed: true; on: boolean; error: string | null } | { installed: false; on: false; error: string }

type PluginRow = { id: string; enabled?: boolean; status?: string; error?: string | null }

export function socraticOf(catalog: { plugins?: PluginRow[] } | null | undefined): SocraticStatus {
  const p = catalog?.plugins?.find((x) => x.id === SOCRATIC_PLUGIN)
  if (!p) return { installed: false, on: false, error: 'the socratic-tutor plugin is not installed in Lessons (on devbox: node scripts/lessons-socratic.mjs)' }
  return { installed: true, on: !!p.enabled, error: p.status === 'error' ? (p.error ?? 'the plugin failed to load') : null }
}
