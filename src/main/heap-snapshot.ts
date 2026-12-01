import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, watch, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { HEAP_DIR, HEAP_LAST, HEAP_REQUEST } from '../shared/heap-snapshot'

const KEEP_FILES = 4

export function heapSnapshotsOnRequest(win: BrowserWindow): void {
  const dir = join(homedir(), HEAP_DIR)
  mkdirSync(dir, { recursive: true })
  let busy = false
  const take = async (): Promise<void> => {
    if (busy || win.isDestroyed()) return
    busy = true
    const at = new Date().toISOString()
    const path = join(dir, `window-${at.replace(/[:.]/g, '-')}.heapsnapshot`)
    const started = Date.now()
    try {
      await win.webContents.takeHeapSnapshot(path)
      writeFileSync(join(dir, HEAP_LAST), JSON.stringify({ ok: true, path, at, ms: Date.now() - started, bytes: statSync(path).size }))
      const kept = readdirSync(dir)
        .filter((f) => f.endsWith('.heapsnapshot'))
        .map((f) => ({ path: join(dir, f), at: statSync(join(dir, f)).mtimeMs }))
        .sort((a, b) => b.at - a.at)
      for (const f of kept.slice(KEEP_FILES)) unlinkSync(f.path)
    } catch (e) {
      writeFileSync(join(dir, HEAP_LAST), JSON.stringify({ ok: false, at, error: e instanceof Error ? e.message : String(e) }))
    } finally {
      busy = false
    }
  }
  const watcher = watch(dir, (_kind, name) => {
    if (name !== HEAP_REQUEST || !existsSync(join(dir, HEAP_REQUEST))) return
    try {
      unlinkSync(join(dir, HEAP_REQUEST))
    } catch {}
    void take()
  })
  win.on('closed', () => watcher.close())
}
