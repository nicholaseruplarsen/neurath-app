import { SAFE_MODE_BACKUP, safeModeKeys } from '../../shared/window-health'

const PREFIX = 'neurath.'

export interface SafeBackup {
  at: number
  keys: Record<string, string>
}

export function safeBackup(): SafeBackup | null {
  try {
    const raw = localStorage.getItem(PREFIX + SAFE_MODE_BACKUP)
    return raw ? (JSON.parse(raw) as SafeBackup) : null
  } catch {
    return null
  }
}

function enterSafeMode(): void {
  const all: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k?.startsWith(PREFIX)) all.push(k.slice(PREFIX.length))
  }
  const keys: Record<string, string> = { ...(safeBackup()?.keys ?? {}) }
  for (const k of safeModeKeys(all)) {
    const v = localStorage.getItem(PREFIX + k)
    if (v !== null) keys[k] = v
    localStorage.removeItem(PREFIX + k)
  }
  localStorage.setItem(PREFIX + SAFE_MODE_BACKUP, JSON.stringify({ at: Date.now(), keys } satisfies SafeBackup))
}

export function restoreLayout(): void {
  const b = safeBackup()
  if (b) for (const [k, v] of Object.entries(b.keys)) localStorage.setItem(PREFIX + k, v)
  localStorage.removeItem(PREFIX + SAFE_MODE_BACKUP)
  location.reload()
}

export function keepSafeLayout(): void {
  localStorage.removeItem(PREFIX + SAFE_MODE_BACKUP)
}

const url = new URL(location.href)
if (url.searchParams.get('safe') === '1') {
  try {
    enterSafeMode()
  } catch (e) {
    console.error('[neurath] safe mode could not set the layout aside', e)
  }
  url.searchParams.delete('safe')
  history.replaceState(history.state, '', url.pathname + url.search + url.hash)
}
