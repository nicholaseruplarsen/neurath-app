import { settingOf } from '../../../shared/window-settings'

let outside = 0

export async function asAgentAction<T>(run: () => T | Promise<T>): Promise<T> {
  outside++
  try {
    return await run()
  } finally {
    setTimeout(() => outside--, 2000)
  }
}

const pending = new Map<string, { prev: unknown; next: unknown; timer: ReturnType<typeof setTimeout> }>()

const show = (v: unknown): string => {
  if (v === null || v === undefined) return 'default'
  if (typeof v === 'boolean') return v ? 'on' : 'off'
  if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? '' : 's'}`
  if (typeof v === 'object') return `${Object.keys(v as object).length} entries`
  return String(v).slice(0, 40)
}

export function noteSettingChange(key: string, prev: unknown, next: unknown, t0?: number): void {
  if (outside > 0 || !window.neurath?.call) return
  const s = settingOf(key)
  if (!s || s.kind.type === 'number') return
  const was = pending.get(key)
  if (was) clearTimeout(was.timer)
  const first = was ? was.prev : prev
  let durationMs: number | undefined
  if (t0 !== undefined) requestAnimationFrame(() => setTimeout(() => (durationMs = performance.now() - t0), 0))
  const timer = setTimeout(() => {
    pending.delete(key)
    if (JSON.stringify(first) === JSON.stringify(next)) return
    const back = JSON.stringify(first) === JSON.stringify(s.initial) ? null : first
    void window.neurath
      .call('history.add', {
        what: `${key} → ${show(next)}`,
        kind: 'setting',
        method: 'ui.set',
        preview: s.about,
        ...(durationMs !== undefined ? { durationMs } : {}),
        undo: { method: 'ui.run', args: ['ui.set', [key, back]], label: `Back to ${show(first)}` }
      })
      .catch(() => undefined)
  }, 1500)
  pending.set(key, { prev: first, next, timer })
}

export function inAgentAction(): boolean {
  return outside > 0
}
